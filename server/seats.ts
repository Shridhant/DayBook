import "server-only";
import { sql } from "@/lib/db";
import type { BookingStatus } from "@/lib/booking-status";
import type { SeatStatus, Span } from "@/lib/seats";
import { addDays, istToday, type DateKey } from "@/lib/time";
import type { AdminUser } from "./admin/auth";
import type { DaySchedule } from "./admin/bookings";
import { notFound } from "./admin/http";

/**
 * Seats page data (rules in lib/seats.ts): hand-set statuses for a day, and how full a studio's
 * seats are over the coming days. The day itself comes from getDaySchedule, like the calendar.
 */

export type SeatMark = { staffId: string; status: SeatStatus; setBy: string | null; setAt: string };

/** One seat on the page: the artist's day here, as plain data for the client. */
export type SeatRow = {
  staffId: string;
  name: string;
  /** Other studios they work at that day. */
  elsewhere: string | null;
  shifts: Span[];
  leave: Span[];
  /** Bookings that fill the chair (pending holds, confirmed, done), IST minutes. */
  bookings: (Span & { id: string; customer: string; services: string; status: BookingStatus })[];
  mark: SeatMark | null;
};

/** Bookings that take up the chair; a no-show or a cancellation leaves it empty. */
const FILLS_SEAT: ReadonlySet<BookingStatus> = new Set(["pending", "confirmed", "completed"]);

/** Everyone with hours or a booking at this studio that day is a seat; the rest are named apart. */
export function buildSeats(schedule: DaySchedule, marks: SeatMark[]): { seats: SeatRow[]; notWorking: string[] } {
  const seats: SeatRow[] = [];
  const notWorking: string[] = [];
  for (const s of schedule.staff) {
    const bookings = schedule.bookings
      .filter((b) => b.staffId === s.id && FILLS_SEAT.has(b.status))
      .map((b) => ({ id: b.id, start: b.startMin, end: b.endMin, customer: b.customer.name, services: b.items.map((i) => i.name).join(", "), status: b.status }));
    if (s.shifts.length === 0 && bookings.length === 0) {
      if (s.active) notWorking.push(s.name);
      continue;
    }
    seats.push({ staffId: s.id, name: s.name, elsewhere: s.elsewhere, shifts: s.shifts, leave: s.leave, bookings, mark: marks.find((m) => m.staffId === s.id) ?? null });
  }
  return { seats, notWorking };
}

export async function getSeatMarks(date: DateKey, locationId: string): Promise<SeatMark[]> {
  const rows = await sql<{ staff_id: string; status: SeatStatus; set_by: string | null; updated_at: Date }[]>`
    select s.staff_id, s.status, u.name as set_by, s.updated_at
    from seat_statuses s left join users u on u.id = s.set_by
    where s.date = ${date} and s.location_id = ${locationId}`;
  return rows.map((r) => ({ staffId: r.staff_id, status: r.status, setBy: r.set_by, setAt: r.updated_at.toISOString() }));
}

/**
 * Sets an artist's seat at a studio for today (IST), or clears it back to automatic (`status` null).
 * Only today: a status says what's happening now, and it lapses at midnight by itself.
 */
export async function setSeatStatus(user: AdminUser, input: { staffId: string; locationId: string; status: SeatStatus | null }, now = new Date()): Promise<void> {
  const date = istToday(now);
  const [artist] = await sql`
    select 1 from staff st where st.id = ${input.staffId}
      and (st.active and staff_works_at(st.id, ${input.locationId})
           or exists (select 1 from staff_shifts_on(${date}::date) sh where sh.staff_id = st.id and sh.location_id = ${input.locationId})
           or exists (select 1 from bookings b where b.staff_id = st.id and b.location_id = ${input.locationId}
                        and (b.starts_at at time zone 'Asia/Kolkata')::date = ${date} and b.status in ('pending', 'confirmed', 'completed')))`;
  if (!artist) throw notFound("Artist");

  if (input.status === null) {
    await sql`delete from seat_statuses where staff_id = ${input.staffId} and location_id = ${input.locationId} and date = ${date}`;
    return;
  }
  await sql`
    insert into seat_statuses (staff_id, location_id, date, status, set_by)
    values (${input.staffId}, ${input.locationId}, ${date}, ${input.status}, ${user.id})
    on conflict (staff_id, location_id, date) do update set status = excluded.status, set_by = excluded.set_by`;
}

export type SeatWeekDay = { date: DateKey; capacityMin: number; bookedMin: number };

/**
 * For each day from `from`: the studio's open seat minutes (shifts there, minus approved leave,
 * none on a closed day) and the booked minutes inside the shifts, as lib/seats.ts seatDay counts them.
 */
export async function getSeatWeek(locationId: string, from: DateKey, days = 7): Promise<SeatWeekDay[]> {
  const rows = await sql<{ date: DateKey; capacity: number; booked: number }[]>`
    with days as (
      select d::date as day from generate_series(${from}::date, ${addDays(from, days - 1)}::date, interval '1 day') d
    ),
    shifts as (
      select days.day, sh.staff_id,
        (days.day + sh.starts_at) at time zone 'Asia/Kolkata' as s_at,
        (days.day + sh.ends_at) at time zone 'Asia/Kolkata' as e_at
      from days
      cross join lateral staff_shifts_on(days.day) sh
      join staff st on st.id = sh.staff_id and st.active
      where sh.location_id = ${locationId}
        and not exists (select 1 from salon_closures c
                        where c.date = days.day and (c.location_id is null or c.location_id = ${locationId}))
    )
    select to_char(days.day, 'YYYY-MM-DD') as date,
      coalesce((
        select sum(extract(epoch from e_at - s_at) / 60 - coalesce((
          select sum(extract(epoch from least(l.ends_at, e_at) - greatest(l.starts_at, s_at)) / 60)
          from staff_leave l
          where l.staff_id = shifts.staff_id and l.status = 'approved' and l.starts_at < e_at and l.ends_at > s_at
        ), 0))
        from shifts where shifts.day = days.day
      ), 0)::float8 as capacity,
      coalesce((
        select sum(extract(epoch from least(b.ends_at, shifts.e_at) - greatest(b.starts_at, shifts.s_at)) / 60)
        from shifts
        join bookings b on b.staff_id = shifts.staff_id and b.location_id = ${locationId}
          and b.starts_at < shifts.e_at and b.ends_at > shifts.s_at
          and b.status in ('pending', 'confirmed', 'completed') and not (b.status = 'pending' and b.hold_expires_at <= now())
        where shifts.day = days.day
      ), 0)::float8 as booked
    from days order by days.day`;
  return rows.map((r) => ({ date: r.date, capacityMin: Math.max(0, Math.round(r.capacity)), bookedMin: Math.round(r.booked) }));
}
