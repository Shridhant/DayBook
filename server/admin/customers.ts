import "server-only";
import { sql } from "@/lib/db";
import type { BookingStatus } from "@/lib/booking-status";
import { customerStats, type CustomerBookingFacts, type CustomerStats } from "@/lib/customer-stats";
import { toIst, type DateKey } from "@/lib/time";
import { getCustomerBookings, type AdminBooking } from "./bookings";
import { notFound } from "./http";

/**
 * Customers for the front desk: the list (/admin/customers), profiles (/admin/customers/[id]) and
 * their booking history (…/history). Customers never log in; the phone number is their identity
 * (AGENTS.md §7). Notes are the studio's own and never shown to customers or (for now) to artists.
 */

export const CUSTOMER_NOTES_MAX = 1000;

/** How many past bookings the profile shows before "All bookings". */
export const RECENT_BOOKINGS = 5;

export type CustomerProfile = {
  id: string;
  name: string;
  phone: string;
  /** The first email given for this phone (AGENTS.md §7); bookings keep their own. */
  email: string | null;
  notes: string | null;
  since: DateKey;
  stats: CustomerStats;
  /** Every booking that isn't a lapsed hold, coming up or past. */
  totalBookings: number;
  upcoming: AdminBooking[];
  /** Their latest past (or cancelled) bookings, latest first; the rest are on the history page. */
  recent: AdminBooking[];
  /** Money was taken but is owed back (cancelled, or a payment flagged for review). */
  refundDue: AdminBooking[];
};

/** Not a lapsed hold: those never held a slot for long and aren't part of anyone's history. */
const liveBookings = sql`b.status <> 'expired' and not (b.status = 'pending' and b.hold_expires_at <= now())`;

export async function getCustomerProfile(id: string, now = new Date()): Promise<CustomerProfile | null> {
  const [[row], facts, bookings] = await Promise.all([
    sql<{ id: string; name: string; phone: string; email: string | null; notes: string | null; created_at: Date }[]>`
      select id, name, phone, email, notes, created_at from customers where id = ${id}`,
    listBookingFacts(id),
    getCustomerBookings(id, now, RECENT_BOOKINGS),
  ]);
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    notes: row.notes,
    since: toIst(row.created_at).date,
    stats: customerStats(facts, now),
    totalBookings: facts.length,
    ...bookings,
  };
}

/** Just what the stats need, for every booking: cheap enough to load a regular's whole history. */
async function listBookingFacts(customerId: string): Promise<CustomerBookingFacts[]> {
  const rows = await sql<
    { id: string; status: BookingStatus; starts_at: Date; staff_id: string; staff_name: string; total_paise: number; items: { name: string }[] }[]
  >`
    select b.id, b.status, b.starts_at, b.staff_id, st.name as staff_name, b.total_paise,
           coalesce((select json_agg(json_build_object('name', i.name_snapshot) order by i.position)
                     from booking_items i where i.booking_id = b.id), '[]') as items
    from bookings b join staff st on st.id = b.staff_id
    where b.customer_id = ${customerId} and ${liveBookings}`;
  return rows.map((r) => {
    const start = toIst(r.starts_at);
    return {
      id: r.id,
      status: r.status,
      startsAt: r.starts_at.toISOString(),
      date: start.date,
      startMin: start.minutes,
      staffId: r.staff_id,
      staffName: r.staff_name,
      totalPaise: r.total_paise,
      items: r.items,
    };
  });
}

/** Artists this customer has booked with (any status), for the history filter. */
export async function listCustomerArtists(customerId: string): Promise<{ id: string; name: string }[]> {
  return sql<{ id: string; name: string }[]>`
    select st.id, st.name from staff st
    where exists (select 1 from bookings b where b.staff_id = st.id and b.customer_id = ${customerId} and ${liveBookings})
    order by st.sort_order, st.name`;
}

/** Name and phone only, to start a new booking for them. */
export async function getCustomerContact(id: string): Promise<{ name: string; phone: string } | null> {
  const [row] = await sql<{ name: string; phone: string }[]>`select name, phone from customers where id = ${id}`;
  return row ?? null;
}

export async function updateCustomerNotes(id: string, notes: string): Promise<{ notes: string | null }> {
  const value = notes.trim() || null;
  const [row] = await sql<{ notes: string | null }[]>`update customers set notes = ${value} where id = ${id} returning notes`;
  if (!row) throw notFound("Customer");
  return { notes: row.notes };
}

/* ---------- List ---------- */

export const CUSTOMER_SORTS = ["recent", "visits", "spent", "name"] as const;
export type CustomerSort = (typeof CUSTOMER_SORTS)[number];

export const CUSTOMERS_PAGE_SIZE = 25;

export type CustomerListRow = {
  id: string;
  name: string;
  phone: string;
  /** Bookings marked done, and their service value (same rule as Reports and the profile). */
  visits: number;
  spentPaise: number;
  noShows: number;
  lastVisit: DateKey | null;
  /** Soonest booking that hasn't started yet (confirmed, or a live hold). */
  next: DateKey | null;
};

/**
 * Everyone with at least one booking that isn't a lapsed hold (an abandoned checkout leaves a
 * customer row behind, but nobody to look after). `q`: 4+ digits search phone numbers, anything
 * else names. "recent" puts whoever booked (online or at the desk) most recently first.
 */
export async function listCustomers(
  filters: { q?: string; sort?: CustomerSort; page?: number },
  now = new Date(),
): Promise<{ rows: CustomerListRow[]; total: number }> {
  const page = Math.max(1, filters.page ?? 1);
  const q = filters.q?.trim();
  const digits = q?.replace(/\D/g, "") ?? "";
  const search = !q
    ? sql`true`
    : digits.length >= 4
      ? sql`c.phone like ${`%${digits.slice(-10)}%`}`
      : sql`c.name ilike ${`%${q.replace(/[%_\\]/g, "\\$&")}%`}`;
  const order = {
    recent: sql`last_booked desc`,
    visits: sql`visits desc, last_visit desc nulls last`,
    spent: sql`spent_paise desc, last_visit desc nulls last`,
    name: sql`lower(name)`,
  }[filters.sort ?? "recent"];

  const rows = await sql<
    {
      id: string;
      name: string;
      phone: string;
      visits: number;
      spent_paise: number;
      no_shows: number;
      last_visit: Date | null;
      next_at: Date | null;
      total: number;
    }[]
  >`
    with agg as (
      select c.id, c.name, c.phone,
             count(*) filter (where b.status = 'completed')::int as visits,
             coalesce(sum(b.total_paise) filter (where b.status = 'completed'), 0)::float8 as spent_paise,
             count(*) filter (where b.status = 'no_show')::int as no_shows,
             max(b.starts_at) filter (where b.status = 'completed') as last_visit,
             min(b.starts_at) filter (where b.status in ('pending', 'confirmed') and b.starts_at > ${now}) as next_at,
             max(b.created_at) as last_booked
      from customers c join bookings b on b.customer_id = c.id and ${liveBookings}
      where ${search}
      group by c.id
    )
    select *, count(*) over ()::int as total from agg
    order by ${order}, id
    limit ${CUSTOMERS_PAGE_SIZE} offset ${(page - 1) * CUSTOMERS_PAGE_SIZE}`;

  // A page past the end has no rows to carry the count; that's rare enough to ask again.
  const total = rows[0]?.total ?? (page > 1 ? (await listCustomers({ ...filters, page: 1 }, now)).total : 0);
  return {
    rows: rows.map((r) => ({
      id: r.id,
      name: r.name,
      phone: r.phone,
      visits: r.visits,
      spentPaise: r.spent_paise,
      noShows: r.no_shows,
      lastVisit: r.last_visit ? toIst(r.last_visit).date : null,
      next: r.next_at ? toIst(r.next_at).date : null,
    })),
    total,
  };
}
