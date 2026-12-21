import "server-only";
import { sql } from "@/lib/db";
import { fromIst, istDayRange, istToday, timeToMinutes, toIst, weekdayOf, type DateKey } from "@/lib/time";
import type { BookingStatus } from "../availability";
import { AvailabilityError, getAvailability } from "../availability-query";
import { insertBooking, isPgError, loadServicesInOrder } from "../booking-insert";
import { canMove, nextStatus, tooEarly, type AdminAction } from "@/lib/booking-status";
import { totalPrice } from "@/lib/pricing";
import { isBilled, receiptPath } from "../billing";
import { onBookingCancelled, onBookingRescheduled } from "../notifications";
import { lacksTravelTime } from "../travel";

/**
 * Admin booking operations: day schedule, bookings list, status actions, walk-in/phone bookings.
 * Always fresh, never cached (AGENTS.md §5). Callers must have checked the user's role.
 */

export type AdminRefund = {
  id: string;
  amountPaise: number;
  status: "creating" | "pending" | "processed" | "failed";
  source: "admin" | "auto" | "dashboard";
  reason: string | null;
  failureReason: string | null;
  createdAt: string;
};

/** Serializable booking for admin UIs (server → client props, JSON). */
export type AdminBooking = {
  id: string;
  code: string;
  status: BookingStatus;
  source: "online" | "walk_in" | "phone";
  startsAt: string;
  endsAt: string;
  date: DateKey;
  /** IST minutes since midnight, for positioning on the calendar. */
  startMin: number;
  endMin: number;
  staffId: string;
  staffName: string;
  /** The studio it's at; screens name it only when the salon has several. */
  location: { id: string; name: string };
  /** `email` is the one typed for this booking (online only); its emails go there. */
  customer: { id: string; name: string; phone: string; email: string | null };
  /** `serviceId` is null only if the service has since been deleted. */
  items: { serviceId: string | null; name: string; pricePaise: number; durationMin: number }[];
  /** Category of the first service, for colour-coding; `tone` is its position among categories. */
  category: { name: string; tone: number } | null;
  totalPaise: number;
  amountDueNowPaise: number;
  /** Captured online, net of refunds. */
  paidPaise: number;
  /** Money was taken but the booking is cancelled or flagged: the owner must refund or resolve. */
  refundDue: boolean;
  refunds: AdminRefund[];
  notes: string | null;
  cancelReason: string | null;
  holdExpiresAt: string | null;
  /** The visit's bill, once checked out (voided bills don't count). */
  bill: AdminBill | null;
  /** Done but not billed yet (visits since billing started): the front desk should check it out. */
  toBill: boolean;
};

export type AdminBill = { id: string; number: string; totalPaise: number; tipPaise: number; receiptPath: string };

type BookingRow = {
  id: string;
  code: string;
  status: BookingStatus;
  source: AdminBooking["source"];
  starts_at: Date;
  ends_at: Date;
  staff_id: string;
  staff_name: string;
  location: AdminBooking["location"];
  customer_id: string;
  customer_name: string;
  customer_phone: string;
  customer_email: string | null;
  total_paise: number;
  amount_due_now_paise: number;
  paid_paise: number;
  needs_review: boolean;
  notes: string | null;
  cancel_reason: string | null;
  hold_expires_at: Date | null;
  items: AdminBooking["items"] | null;
  category: AdminBooking["category"];
  refunds: AdminRefund[] | null;
  bill: Omit<AdminBill, "receiptPath"> | null;
  to_bill: boolean;
};

const bookingColumns = sql`
  b.id, b.code, b.status, b.source, b.starts_at, b.ends_at, b.staff_id, st.name as staff_name,
  (select json_build_object('id', lo.id, 'name', lo.name) from locations lo where lo.id = b.location_id) as location,
  b.customer_id, c.name as customer_name, c.phone as customer_phone, b.customer_email, b.total_paise, b.amount_due_now_paise,
  b.notes, b.cancel_reason, b.hold_expires_at,
  coalesce((select sum(p.amount_paise - p.refunded_paise) from payments p
            where p.booking_id = b.id and p.status = 'captured'), 0)::int as paid_paise,
  coalesce((select bool_or(p.needs_review) from payments p where p.booking_id = b.id), false) as needs_review,
  (select json_agg(json_build_object('serviceId', i.service_id, 'name', i.name_snapshot, 'pricePaise', i.price_snapshot_paise,
                                     'durationMin', i.duration_snapshot_min) order by i.position)
   from booking_items i where i.booking_id = b.id) as items,
  (select json_build_object('name', sc.name,
                            'tone', (select count(*) from service_categories x
                                     where (x.sort_order, x.id) < (sc.sort_order, sc.id))::int)
   from booking_items i join services sv on sv.id = i.service_id join service_categories sc on sc.id = sv.category_id
   where i.booking_id = b.id order by i.position limit 1) as category,
  (select json_agg(json_build_object('id', r.id, 'amountPaise', r.amount_paise, 'status', r.status, 'source', r.source,
                                     'reason', r.reason, 'failureReason', r.failure_reason, 'createdAt', r.created_at)
                   order by r.created_at)
   from refunds r where r.booking_id = b.id) as refunds,
  (select json_build_object('id', bl.id, 'number', bl.number, 'totalPaise', bl.total_paise, 'tipPaise', bl.tip_paise)
   from bills bl where bl.booking_id = b.id and bl.status = 'closed') as bill,
  (b.status = 'completed'
   and not exists (select 1 from bills bl where bl.booking_id = b.id and bl.status = 'closed')
   and (b.starts_at at time zone 'Asia/Kolkata')::date >= (select billing_since from settings)) as to_bill`;

/** Hide lapsed holds and expired rows: they no longer hold a slot. */
const liveBookings = sql`b.status <> 'expired' and not (b.status = 'pending' and b.hold_expires_at <= now())`;

function toAdminBooking(r: BookingRow): AdminBooking {
  const start = toIst(r.starts_at);
  const end = toIst(r.ends_at);
  return {
    id: r.id,
    code: r.code,
    status: r.status,
    source: r.source,
    startsAt: r.starts_at.toISOString(),
    endsAt: r.ends_at.toISOString(),
    date: start.date,
    startMin: start.minutes,
    endMin: end.date === start.date ? end.minutes : 1440,
    staffId: r.staff_id,
    staffName: r.staff_name,
    location: r.location,
    customer: { id: r.customer_id, name: r.customer_name, phone: r.customer_phone, email: r.customer_email },
    items: r.items ?? [],
    category: r.category,
    totalPaise: r.total_paise,
    amountDueNowPaise: r.amount_due_now_paise,
    paidPaise: r.paid_paise,
    refundDue: r.needs_review || (r.status === "cancelled" && r.paid_paise > 0),
    refunds: r.refunds ?? [],
    notes: r.notes,
    cancelReason: r.cancel_reason,
    holdExpiresAt: r.hold_expires_at?.toISOString() ?? null,
    bill: r.bill ? { ...r.bill, receiptPath: receiptPath(r.bill.id) } : null,
    toBill: r.to_bill,
  };
}

/* ---------- Day schedule ---------- */

export type ScheduleStaff = {
  id: string;
  name: string;
  /** False for a former artist shown only because they still have a booking that day. */
  active: boolean;
  shifts: { start: number; end: number }[];
  /** Other studios they work at that day, e.g. "Majnu ka Tilla"; null when they're only here or off. */
  elsewhere: string | null;
  /** Approved leave clipped to the day, IST minutes. */
  leave: { start: number; end: number }[];
  /** Services this artist can do (for dragging bookings between artists). */
  serviceIds: string[];
};

export type DaySchedule = {
  date: DateKey;
  /** The studio this day is for. */
  locationId: string;
  opening: { start: number; end: number } | null;
  closureReason: string | null;
  /** Bookings start on this grid (settings.slot_interval_min). */
  slotIntervalMin: number;
  staff: ScheduleStaff[];
  bookings: AdminBooking[];
  /** Online payments captured that day (by payment time), net of refunds. */
  collectedTodayPaise: number;
  /** Cash, UPI and card on bills closed that day (not void). */
  counterTodayPaise: number;
  /** Fingerprint of what's on this day; the calendar polls it to update live (`getScheduleVersion`). */
  version: string;
};

/**
 * Changes whenever the day's calendar would: a booking added, moved, paid, marked or lapsed, a
 * payment or refund anywhere (the "collected today" figure), a bill closed or voided, leave
 * approved or withdrawn, an artist's hours changed for one date, online booking paused, someone
 * clocking in or becoming late, or a seat's status set by hand (the Seats page polls this too).
 * Cheap enough to poll every few seconds from each open calendar.
 */
export async function getScheduleVersion(date: DateKey, locationId: string): Promise<string> {
  const day = istDayRange(date);
  const [{ version }] = await sql<{ version: string }[]>`
    select md5(concat_ws('|',
      (select string_agg(concat_ws(':', b.id, b.status, b.updated_at, b.status = 'pending' and b.hold_expires_at <= now()), ',' order by b.id)
       from bookings b where b.location_id = ${locationId} and b.starts_at < ${day.end} and b.ends_at > ${day.start} and b.status <> 'expired'),
      (select concat_ws(':', count(*), max(updated_at)) from payments),
      (select concat_ws(':', count(*), max(updated_at)) from refunds),
      (select concat_ws(':', count(*), max(updated_at)) from bills),
      (select concat_ws(':', count(*), max(updated_at)) from staff_leave),
      (select concat_ws(':', count(*), max(updated_at)) from staff_day_hours),
      (select string_agg(concat_ws(':', id, online_paused, online_paused_until), ',' order by id) from locations),
      (select concat_ws(':', count(*), max(updated_at)) from attendance where date = ${date}),
      (select concat_ws(':', count(*), max(updated_at)) from seat_statuses where date = ${date} and location_id = ${locationId}),
      -- Shifts past their allowed minutes: someone becomes late without anything being saved.
      (select count(*) from staff_shifts_on(${date}::date) sh, settings s
       where (${date}::date + sh.starts_at) at time zone 'Asia/Kolkata' + make_interval(mins => s.attendance_late_min) < now())
    )) as version`;
  return version;
}

export async function getDaySchedule(date: DateKey, locationId: string): Promise<DaySchedule> {
  const day = istDayRange(date);
  const weekday = weekdayOf(date);

  const [hours, [closure], staff, shifts, leave, bookings, [collected], [counter], [settings], skills, version] = await Promise.all([
    sql<{ opens_at: string; closes_at: string }[]>`select opens_at, closes_at from opening_hours
      where location_id = ${locationId} and weekday = ${weekday}`,
    sql<{ reason: string | null }[]>`select coalesce(reason, 'Closed') as reason from salon_closures
      where date = ${date} and (location_id is null or location_id = ${locationId}) order by location_id nulls first limit 1`,
    // Active artists who work at this studio usually or that day (or have no shifts anywhere yet),
    // plus anyone who still has a booking here that day.
    sql<{ id: string; name: string; active: boolean }[]>`
      select id, name, active from staff st
      where (st.active and (exists (select 1 from staff_shifts sh where sh.staff_id = st.id and sh.location_id = ${locationId})
                            or exists (select 1 from staff_shifts_on(${date}) sh where sh.staff_id = st.id and sh.location_id = ${locationId})
                            or not exists (select 1 from staff_shifts sh where sh.staff_id = st.id)))
         or exists (select 1 from bookings b where b.staff_id = st.id and b.location_id = ${locationId}
                                 and b.starts_at < ${day.end} and b.ends_at > ${day.start} and b.status <> 'expired')
      order by sort_order, name`,
    sql<{ staff_id: string; location_id: string; location_name: string; starts_at: string; ends_at: string }[]>`
      select sh.staff_id, sh.location_id, lo.name as location_name, sh.starts_at, sh.ends_at
      from staff_shifts_on(${date}) sh join locations lo on lo.id = sh.location_id
      order by sh.starts_at`,
    sql<{ staff_id: string; starts_at: Date; ends_at: Date }[]>`
      select staff_id, starts_at, ends_at from staff_leave
      where status = 'approved' and starts_at < ${day.end} and ends_at > ${day.start}`,
    sql<BookingRow[]>`
      select ${bookingColumns}
      from bookings b join staff st on st.id = b.staff_id join customers c on c.id = b.customer_id
      where b.location_id = ${locationId} and b.starts_at < ${day.end} and b.ends_at > ${day.start} and ${liveBookings}
      order by b.starts_at`,
    sql<{ total: number }[]>`
      select coalesce(sum(p.amount_paise - p.refunded_paise), 0)::int as total from payments p join bookings b on b.id = p.booking_id
      where b.location_id = ${locationId} and p.status = 'captured' and p.updated_at >= ${day.start} and p.updated_at < ${day.end}`,
    sql<{ total: number }[]>`
      select coalesce(sum(p.amount_paise), 0)::float8 as total from bill_payments p join bills bl on bl.id = p.bill_id
      where bl.location_id = ${locationId} and bl.status = 'closed' and p.method <> 'online' and bl.closed_at >= ${day.start} and bl.closed_at < ${day.end}`,
    sql<{ slot_interval_min: number }[]>`select slot_interval_min from settings`,
    sql<{ staff_id: string; service_id: string }[]>`select staff_id, service_id from staff_services`,
    getScheduleVersion(date, locationId),
  ]);

  const clip = (at: Date, edge: "start" | "end") => {
    if (at <= day.start) return 0;
    if (at >= day.end) return 1440;
    return toIst(at).minutes || (edge === "end" ? 1440 : 0);
  };

  return {
    date,
    locationId,
    opening: hours[0] ? { start: timeToMinutes(hours[0].opens_at), end: timeToMinutes(hours[0].closes_at) } : null,
    closureReason: closure?.reason ?? null,
    slotIntervalMin: settings.slot_interval_min,
    staff: staff.map((s) => ({
      id: s.id,
      name: s.name,
      active: s.active,
      shifts: shifts.filter((sh) => sh.staff_id === s.id && sh.location_id === locationId).map((sh) => ({ start: timeToMinutes(sh.starts_at), end: timeToMinutes(sh.ends_at) })),
      elsewhere: [...new Set(shifts.filter((sh) => sh.staff_id === s.id && sh.location_id !== locationId).map((sh) => sh.location_name))].join(", ") || null,
      leave: leave.filter((l) => l.staff_id === s.id).map((l) => ({ start: clip(l.starts_at, "start"), end: clip(l.ends_at, "end") })),
      serviceIds: skills.filter((k) => k.staff_id === s.id).map((k) => k.service_id),
    })),
    bookings: bookings.map(toAdminBooking),
    collectedTodayPaise: collected.total,
    counterTodayPaise: counter.total,
    version,
  };
}

/* ---------- Bookings list ---------- */

/** upcoming: from today, soonest first · newest: most recently made first · latest: by date, latest first. */
export const BOOKING_SORTS = ["upcoming", "newest", "latest", "oldest"] as const;
export type BookingSort = (typeof BOOKING_SORTS)[number];

export type BookingFilters = {
  q?: string;
  sort?: BookingSort;
  status?: BookingStatus | "active";
  from?: DateKey;
  to?: DateKey;
  /** One customer's bookings (their history page). */
  customerId?: string;
  staffId?: string;
  /** Only this studio's bookings. */
  locationId?: string;
  page?: number;
};

export const PAGE_SIZE = 25;

/** `donePaise`: service value of the matching bookings marked done (same rule as Reports). */
export async function listBookings(filters: BookingFilters): Promise<{ rows: AdminBooking[]; total: number; donePaise: number }> {
  const page = Math.max(1, filters.page ?? 1);
  const q = filters.q?.trim();
  const digits = q?.replace(/\D/g, "");
  const conditions = [liveBookings];

  const sort = filters.sort ?? "upcoming";
  if (filters.from) conditions.push(sql`b.starts_at >= ${istDayRange(filters.from).start}`);
  else if (sort === "upcoming") conditions.push(sql`b.starts_at >= ${istDayRange(istToday()).start}`);
  if (filters.to) conditions.push(sql`b.starts_at < ${istDayRange(filters.to).end}`);
  if (filters.customerId) conditions.push(sql`b.customer_id = ${filters.customerId}`);
  if (filters.locationId) conditions.push(sql`b.location_id = ${filters.locationId}`);
  if (filters.staffId) conditions.push(sql`b.staff_id = ${filters.staffId}`);
  if (filters.status === "active") conditions.push(sql`b.status in ('pending', 'confirmed')`);
  else if (filters.status) conditions.push(sql`b.status = ${filters.status}`);
  if (q) {
    // Search by booking code, customer name or phone (any 4+ digits).
    const like = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
    conditions.push(
      digits && digits.length >= 4
        ? sql`(c.phone like ${`%${digits.slice(-10)}%`} or b.code ilike ${like})`
        : sql`(c.name ilike ${like} or b.code ilike ${like})`,
    );
  }
  const where = conditions.reduce((acc, c) => sql`${acc} and ${c}`);

  const [rows, [{ total, done_paise }]] = await Promise.all([
    sql<BookingRow[]>`
      select ${bookingColumns}
      from bookings b join staff st on st.id = b.staff_id join customers c on c.id = b.customer_id
      where ${where}
      order by ${
        sort === "upcoming" || sort === "oldest" ? sql`b.starts_at asc` : sort === "newest" ? sql`b.created_at desc` : sql`b.starts_at desc`
      }, b.id
      limit ${PAGE_SIZE} offset ${(page - 1) * PAGE_SIZE}`,
    sql<{ total: number; done_paise: number }[]>`
      select count(*)::int as total, coalesce(sum(b.total_paise) filter (where b.status = 'completed'), 0)::float8 as done_paise
      from bookings b join customers c on c.id = b.customer_id
      where ${where}`,
  ]);
  return { rows: rows.map(toAdminBooking), total, donePaise: done_paise };
}

/** Confirmed or awaiting payment, and not started yet. */
const upcomingBookings = (now: Date) => sql`b.status in ('pending', 'confirmed') and b.starts_at > ${now}`;

/**
 * What a customer's profile shows in full: everything coming up (soonest first), their latest
 * `recentLimit` past or cancelled bookings, and any booking that still owes them a refund.
 * The rest of their history is paged through `listBookings({ customerId })`.
 */
export async function getCustomerBookings(
  customerId: string,
  now: Date,
  recentLimit: number,
): Promise<{ upcoming: AdminBooking[]; recent: AdminBooking[]; refundDue: AdminBooking[] }> {
  const from = sql`from bookings b join staff st on st.id = b.staff_id join customers c on c.id = b.customer_id`;
  const mine = sql`b.customer_id = ${customerId} and ${liveBookings}`;
  const [upcoming, recent, refundDue] = await Promise.all([
    sql<BookingRow[]>`select ${bookingColumns} ${from} where ${mine} and ${upcomingBookings(now)} order by b.starts_at, b.id`,
    sql<BookingRow[]>`
      select ${bookingColumns} ${from} where ${mine} and not (${upcomingBookings(now)})
      order by b.starts_at desc, b.id limit ${recentLimit}`,
    // Same rule as `refundDue` in toAdminBooking.
    sql<BookingRow[]>`
      select * from (select ${bookingColumns} ${from} where ${mine}) b
      where b.needs_review or (b.status = 'cancelled' and b.paid_paise > 0)
      order by b.starts_at desc, b.id`,
  ]);
  return { upcoming: upcoming.map(toAdminBooking), recent: recent.map(toAdminBooking), refundDue: refundDue.map(toAdminBooking) };
}

export async function getAdminBooking(id: string): Promise<AdminBooking | null> {
  const [row] = await sql<BookingRow[]>`
    select ${bookingColumns}
    from bookings b join staff st on st.id = b.staff_id join customers c on c.id = b.customer_id
    where b.id = ${id}`;
  return row ? toAdminBooking(row) : null;
}

/** Whether a booking is at this studio (front desk logins kept to one). */
export async function isAtLocation(bookingId: string, locationId: string): Promise<boolean> {
  const [row] = await sql`select 1 from bookings where id = ${bookingId} and location_id = ${locationId}`;
  return Boolean(row);
}

/** The studio a booking is at, for links that open it; null if there's no such booking. */
export async function bookingLocation(bookingId: string): Promise<string | null> {
  const [row] = await sql<{ location_id: string }[]>`select location_id from bookings where id = ${bookingId}`;
  return row?.location_id ?? null;
}

/* ---------- Status actions ---------- */

export class AdminBookingError extends Error {
  constructor(
    public readonly code: "not_found" | "not_allowed" | "conflict" | "slot_unavailable" | "slot_taken",
    message: string,
  ) {
    super(message);
  }
}

export async function applyBookingAction(params: {
  bookingId: string;
  action: AdminAction;
  reason?: string;
  /** Who did it, for the in-app notification. */
  actorName?: string;
}, now = new Date()): Promise<AdminBooking> {
  const [current] = await sql<{ status: BookingStatus; starts_at: Date }[]>`select status, starts_at from bookings where id = ${params.bookingId}`;
  if (!current) throw new AdminBookingError("not_found", "Booking not found.");

  const next = nextStatus(current.status, params.action);
  if (!next) throw new AdminBookingError("not_allowed", `A ${current.status.replace("_", "-")} booking can't be changed that way.`);
  const early = tooEarly(params.action, current.starts_at, now);
  if (early) throw new AdminBookingError("not_allowed", early);
  if (params.action === "reopen" && (await isBilled(params.bookingId))) {
    throw new AdminBookingError("not_allowed", "This visit has been billed. The owner can void the bill first.");
  }

  // Conditional on the status we read, so two people acting at once can't both win.
  await sql.begin(async (tx) => {
    const [updated] = await tx<{ id: string }[]>`
      update bookings set
        status = ${next},
        hold_expires_at = null,
        cancelled_at = ${next === "cancelled" ? tx`now()` : null},
        cancel_reason = ${next === "cancelled" ? params.reason?.trim() || null : null}
      where id = ${params.bookingId} and status = ${current.status}
      returning id`;
    if (!updated) throw new AdminBookingError("conflict", "This booking just changed. Refresh and try again.");
    if (next === "cancelled") await onBookingCancelled(tx, params.bookingId, params.actorName ?? "the front desk");
  });

  const booking = await getAdminBooking(params.bookingId);
  if (!booking) throw new AdminBookingError("not_found", "Booking not found.");
  return booking;
}

/* ---------- Moving a booking ---------- */

export type MoveTarget = { date: DateKey; startMinutes: number; staffId: string };

/**
 * The front desk moves a confirmed booking to another time, day or artist (dragging it on the
 * calendar, or "Move" in the booking panel). Same rules as a new front-desk booking: a real slot,
 * an artist who is on shift, can do every service and is free. The booking keeps its services,
 * prices, durations and studio. Doesn't count towards the customer's own reschedules; does send them the
 * new time with an updated calendar invite.
 */
export async function moveBookingByAdmin(bookingId: string, target: MoveTarget, now = new Date()): Promise<AdminBooking> {
  const [current] = await sql<
    { status: BookingStatus; location_id: string; starts_at: Date; staff_id: string; staff_name: string; service_ids: string[]; duration_min: number }[]
  >`
    select b.status, b.location_id, b.starts_at, b.staff_id, st.name as staff_name,
           array(select distinct i.service_id from booking_items i where i.booking_id = b.id) as service_ids,
           (select coalesce(sum(i.duration_snapshot_min), 0) from booking_items i where i.booking_id = b.id)::int as duration_min
    from bookings b join staff st on st.id = b.staff_id
    where b.id = ${bookingId}`;
  if (!current) throw new AdminBookingError("not_found", "Booking not found.");
  if (!canMove(current.status)) throw new AdminBookingError("not_allowed", "Only confirmed bookings can be moved.");

  const startsAt = fromIst(target.date, target.startMinutes);
  if (startsAt.getTime() === current.starts_at.getTime() && target.staffId === current.staff_id) {
    return requireAdminBooking(bookingId);
  }

  let availability;
  try {
    availability = await getAvailability({
      locationId: current.location_id,
      date: target.date,
      serviceIds: current.service_ids,
      staffId: target.staffId,
      ignoreBookingId: bookingId,
      forAdmin: true,
      now,
    });
  } catch (error) {
    if (error instanceof AvailabilityError && error.code === "unknown_service") {
      throw new AdminBookingError("not_allowed", "A service on this booking is no longer offered, so it can't be moved.");
    }
    throw error;
  }
  const slot = availability.slots.find((s) => s.minutes === target.startMinutes && s.staffIds.includes(target.staffId));
  if (!slot) {
    throw new AdminBookingError(
      "slot_unavailable",
      availability.closedReason ? "The studio is closed that day." : "That time isn't free for this artist. Pick another.",
    );
  }

  // The booking keeps its own durations (snapshots), whatever the service takes today.
  const endsAt = new Date(slot.startsAt.getTime() + current.duration_min * 60_000);
  try {
    await sql.begin(async (tx) => {
      // Lapsed holds still count for the no-overlap constraint until they're flipped.
      await tx`update bookings set status = 'expired' where status = 'pending' and hold_expires_at <= now()`;
      if (await lacksTravelTime(tx, { staffId: target.staffId, locationId: current.location_id, startsAt: slot.startsAt, endsAt, bookingId })) {
        throw new AdminBookingError("slot_taken", "This artist was just booked at another studio around then. Pick another time.");
      }
      const [updated] = await tx<{ calendar_sequence: number }[]>`
        update bookings set starts_at = ${slot.startsAt}, ends_at = ${endsAt}, staff_id = ${target.staffId},
                            calendar_sequence = calendar_sequence + 1
        where id = ${bookingId} and status = 'confirmed'
          and starts_at = ${current.starts_at} and staff_id = ${current.staff_id}
        returning calendar_sequence`;
      if (!updated) throw new AdminBookingError("conflict", "This booking just changed. Refresh and try again.");
      await onBookingRescheduled(
        tx,
        bookingId,
        { startsAt: current.starts_at, staffName: current.staff_name },
        updated.calendar_sequence,
        "front_desk",
      );
    });
  } catch (error) {
    // The database's no-overlap constraint: someone took that time a moment ago.
    if (isPgError(error, "23P01")) throw new AdminBookingError("slot_taken", "Someone just booked that time. Pick another.");
    throw error;
  }

  return requireAdminBooking(bookingId);
}

async function requireAdminBooking(id: string): Promise<AdminBooking> {
  const booking = await getAdminBooking(id);
  if (!booking) throw new AdminBookingError("not_found", "Booking not found.");
  return booking;
}

/* ---------- Walk-in / phone bookings ---------- */

export type AdminBookingRequest = {
  locationId: string;
  serviceIds: string[];
  staffId?: string;
  date: DateKey;
  startMinutes: number;
  customer: { name: string; phone: string };
  source: "walk_in" | "phone";
  notes?: string;
  createdByUserId: string;
};

/** Creates a confirmed booking with nothing paid online (it's settled at the studio). */
export async function createAdminBooking(request: AdminBookingRequest): Promise<AdminBooking> {
  const availability = await getAvailability({
    locationId: request.locationId,
    date: request.date,
    serviceIds: request.serviceIds,
    staffId: request.staffId,
    forAdmin: true,
  });
  const slot = availability.slots.find((s) => s.minutes === request.startMinutes);
  if (!slot) throw new AdminBookingError("slot_unavailable", "That time isn't available any more. Pick another slot.");

  const items = await loadServicesInOrder(request.serviceIds, request.locationId);
  const total = totalPrice(items.map((s) => ({ pricePaise: s.price_paise, bookingAmountOverridePaise: null })));

  const bookingId = await sql.begin(async (tx) => {
    await tx`update bookings set status = 'expired' where status = 'pending' and hold_expires_at <= now()`;
    // The front desk is trusted to correct a customer's name.
    const [customer] = await tx<{ id: string }[]>`
      insert into customers (name, phone) values (${request.customer.name}, ${request.customer.phone})
      on conflict (phone) do update set name = excluded.name
      returning id`;
    const inserted = await insertBooking(tx, {
      locationId: request.locationId,
      customerId: customer.id,
      customerEmail: null,
      candidateStaffIds: slot.staffIds,
      startsAt: slot.startsAt,
      endsAt: slot.endsAt,
      status: "confirmed",
      source: request.source,
      totalPaise: total,
      amountDueNowPaise: 0,
      holdMinutes: null,
      notes: request.notes?.trim() || null,
      createdByUserId: request.createdByUserId,
      items,
    });
    if (!inserted) throw new AdminBookingError("slot_taken", "Someone just booked that time. Pick another slot.");
    return inserted.id;
  });

  const booking = await getAdminBooking(bookingId);
  if (!booking) throw new AdminBookingError("not_found", "Booking not found.");
  return booking;
}
