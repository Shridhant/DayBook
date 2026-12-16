import "server-only";
import { sql } from "@/lib/db";
import { isPausedOn, toPause } from "@/lib/pause";
import { istDayRange, timeToMinutes, weekdayOf, type DateKey } from "@/lib/time";
import {
  computeSlots,
  type BookingStatus,
  type CandidateStaff,
  type ClosedReason,
  type Slot,
} from "./availability";

/**
 * Loads everything availability needs for one date and runs the pure `computeSlots`.
 * Always fresh: never cache (AGENTS.md §5).
 */

/** How far ahead the front desk can book. */
const ADMIN_WINDOW_DAYS = 365;

export class AvailabilityError extends Error {
  constructor(
    public readonly code: "unknown_service" | "unknown_staff" | "staff_not_qualified" | "unknown_location",
    message: string,
  ) {
    super(message);
  }
}

export type AvailabilityResult = {
  date: DateKey;
  durationMin: number;
  closedReason: ClosedReason;
  slots: Slot[];
};

export async function getAvailability(params: {
  /** The studio: its hours, closed days and the artists on shift there. */
  locationId: string;
  date: DateKey;
  serviceIds: string[];
  /** Restrict to one technician; omit for "Any available". */
  staffId?: string;
  /**
   * Ignore this customer's own pending hold. Used when they change their time: the hold step
   * releases their old hold in the same transaction, so it mustn't block their new choice.
   */
  ignoreHoldsOfPhone?: string;
  /** A booking being moved: its current time mustn't block the new one (customer reschedule). */
  ignoreBookingId?: string;
  /**
   * Admin bookings (walk-ins, phone): no lead time, a long window, and pauses and "bookable
   * online" don't apply, because those are only about customers. Everything else does.
   */
  forAdmin?: boolean;
  now?: Date;
}): Promise<AvailabilityResult> {
  const { locationId, date, serviceIds, staffId, ignoreHoldsOfPhone, ignoreBookingId, forAdmin } = params;
  const now = params.now ?? new Date();
  const weekday = weekdayOf(date);
  const day = istDayRange(date);

  const [[settings], services, hours, [closure], [studio]] = await Promise.all([
    sql<{ slot_interval_min: number; lead_time_min: number; booking_window_days: number; studio_travel_min: number }[]>`
      select slot_interval_min, lead_time_min, booking_window_days, studio_travel_min from settings`,
    sql<{ id: string; duration_min: number }[]>`
      select id, duration_min from services where active and id in ${sql(serviceIds)}`,
    sql<{ opens_at: string; closes_at: string }[]>`
      select opens_at, closes_at from opening_hours where location_id = ${locationId} and weekday = ${weekday}`,
    sql<{ id: string }[]>`select id from salon_closures
      where date = ${date} and (location_id is null or location_id = ${locationId})`,
    sql<{ online_paused: boolean; online_paused_until: DateKey | null }[]>`
      select online_paused, to_char(online_paused_until, 'YYYY-MM-DD') as online_paused_until from locations where id = ${locationId}`,
  ]);

  if (services.length !== serviceIds.length) {
    throw new AvailabilityError("unknown_service", "One or more services are unavailable.");
  }
  const durationMin = services.reduce((sum, s) => sum + s.duration_min, 0);

  // Customers can't pick artists switched off online at this studio.
  const pickable = forAdmin ? sql`` : sql`and not exists (select 1 from staff_online_off o where o.staff_id = st.id and o.location_id = ${locationId})`;

  // Active technicians qualified for every selected service.
  const qualified = await sql<{ id: string; sort_order: number }[]>`
    select st.id, st.sort_order
    from staff st
    join staff_services ss on ss.staff_id = st.id
    where st.active and ss.service_id in ${sql(serviceIds)} ${pickable}
      ${staffId ? sql`and st.id = ${staffId}` : sql``}
    group by st.id, st.sort_order
    having count(distinct ss.service_id) = ${serviceIds.length}`;

  if (staffId && qualified.length === 0) {
    const [exists] = await sql`select 1 from staff st where st.id = ${staffId} and st.active ${pickable}`;
    throw exists
      ? new AvailabilityError("staff_not_qualified", "This artist doesn't offer all the selected services.")
      : new AvailabilityError("unknown_staff", "This artist isn't available.");
  }

  const staffIds = qualified.map((s) => s.id);
  const [shifts, bookings, leave] =
    staffIds.length === 0
      ? [[], [], []]
      : await Promise.all([
          sql<{ staff_id: string; starts_at: string; ends_at: string }[]>`
            select staff_id, starts_at, ends_at from staff_shifts_on(${date})
            where location_id = ${locationId} and staff_id in ${sql(staffIds)}`,
          // At any studio: an artist can only be in one place at a time.
          sql<{ staff_id: string; location_id: string; starts_at: Date; ends_at: Date; status: BookingStatus; hold_expires_at: Date | null }[]>`
            select staff_id, location_id, starts_at, ends_at, status, hold_expires_at from bookings
            where staff_id in ${sql(staffIds)}
              and status in ('pending', 'confirmed', 'completed')
              and starts_at < ${day.end} and ends_at > ${day.start}
              ${
                ignoreHoldsOfPhone
                  ? sql`and not (status = 'pending' and customer_id in (select id from customers where phone = ${ignoreHoldsOfPhone}))`
                  : sql``
              }
              ${ignoreBookingId ? sql`and id <> ${ignoreBookingId}` : sql``}`,
          sql<{ staff_id: string; starts_at: Date; ends_at: Date }[]>`
            select staff_id, starts_at, ends_at from staff_leave
            where status = 'approved' and staff_id in ${sql(staffIds)}
              and starts_at < ${day.end} and ends_at > ${day.start}`,
        ]);

  const staff: CandidateStaff[] = qualified.map((s) => ({
    id: s.id,
    sortOrder: s.sort_order,
    shifts: shifts
      .filter((sh) => sh.staff_id === s.id)
      .map((sh) => ({ start: timeToMinutes(sh.starts_at), end: timeToMinutes(sh.ends_at) })),
    bookings: bookings
      .filter((b) => b.staff_id === s.id)
      .map((b) => ({
        start: b.starts_at,
        end: b.ends_at,
        status: b.status,
        holdExpiresAt: b.hold_expires_at,
        gapMin: b.location_id === locationId ? 0 : settings.studio_travel_min,
      })),
    leave: leave.filter((l) => l.staff_id === s.id).map((l) => ({ start: l.starts_at, end: l.ends_at })),
  }));

  const opening = hours[0]
    ? { start: timeToMinutes(hours[0].opens_at), end: timeToMinutes(hours[0].closes_at) }
    : null;

  const { slots, closedReason } = computeSlots({
    date,
    now,
    durationMin,
    rules: {
      slotIntervalMin: settings.slot_interval_min,
      leadTimeMin: forAdmin ? 0 : settings.lead_time_min,
      bookingWindowDays: forAdmin ? ADMIN_WINDOW_DAYS : settings.booking_window_days,
    },
    openingHours: opening,
    closed: Boolean(closure),
    paused: !forAdmin && isPausedOn(toPause(studio?.online_paused ?? false, studio?.online_paused_until ?? null), date),
    staff,
  });

  return { date, durationMin, closedReason, slots };
}
