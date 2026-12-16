import "server-only";
import { sql } from "@/lib/db";
import { istDayRange, istToday, toIst, type DateKey } from "@/lib/time";
import type { BookingStatus } from "@/lib/booking-status";

/**
 * The admin's ⌘K search (components/admin/command-palette.tsx): bookings by code, customer name
 * or phone, and the matching customers. Front desk only; always fresh.
 */

export type SearchBooking = {
  id: string;
  code: string;
  status: BookingStatus;
  date: DateKey;
  startMin: number;
  customerName: string;
  customerPhone: string;
  staffName: string;
  locationName: string;
  services: string;
};

export type SearchCustomer = {
  id: string;
  name: string;
  phone: string;
  /** Bookings that happened or are coming (not cancelled, no-show or expired). */
  visits: number;
  /** Their next upcoming booking, if any. */
  nextDate: DateKey | null;
};

export type SearchResults = { bookings: SearchBooking[]; customers: SearchCustomer[] };

const BOOKING_LIMIT = 6;
const CUSTOMER_LIMIT = 4;

/** Needs 2+ characters. 4+ digits search phone numbers; anything else names and booking codes. */
/** `locationId`: bookings at one studio only (a front desk login kept to it); customers are shared. */
export async function searchAdmin(query: string, locationId: string | null = null, now = new Date()): Promise<SearchResults> {
  const q = query.trim();
  if (q.length < 2) return { bookings: [], customers: [] };

  const digits = q.replace(/\D/g, "");
  const byPhone = digits.length >= 4;
  const like = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
  const phoneLike = `%${digits.slice(-10)}%`;
  const todayStart = istDayRange(istToday(now)).start;

  const [bookings, customers] = await Promise.all([
    sql<{ id: string; code: string; status: BookingStatus; starts_at: Date; customer_name: string; customer_phone: string; staff_name: string; location_name: string; services: string | null }[]>`
      select b.id, b.code, b.status, b.starts_at, c.name as customer_name, c.phone as customer_phone, st.name as staff_name, lo.name as location_name,
             (select string_agg(i.name_snapshot, ', ' order by i.position) from booking_items i where i.booking_id = b.id) as services
      from bookings b join customers c on c.id = b.customer_id join staff st on st.id = b.staff_id join locations lo on lo.id = b.location_id
      where ${locationId ? sql`b.location_id = ${locationId} and` : sql``} b.status <> 'expired' and not (b.status = 'pending' and b.hold_expires_at <= now())
        and ${byPhone ? sql`(c.phone like ${phoneLike} or b.code ilike ${like})` : sql`(c.name ilike ${like} or b.code ilike ${like})`}
      -- An exact code first; then what's coming up (soonest first); then the past (latest first).
      order by upper(b.code) = upper(${q}) desc,
               b.starts_at >= ${todayStart} desc,
               case when b.starts_at >= ${todayStart} then b.starts_at end asc,
               b.starts_at desc
      limit ${BOOKING_LIMIT}`,
    sql<{ id: string; name: string; phone: string; visits: number; next_at: Date | null }[]>`
      select c.id, c.name, c.phone,
             count(b.id) filter (where b.status in ('confirmed', 'completed'))::int as visits,
             min(b.starts_at) filter (where b.status = 'confirmed' and b.starts_at >= ${todayStart}) as next_at
      from customers c left join bookings b on b.customer_id = c.id
      where ${byPhone ? sql`c.phone like ${phoneLike}` : sql`c.name ilike ${like}`}
      group by c.id
      order by max(b.starts_at) desc nulls last, c.name
      limit ${CUSTOMER_LIMIT}`,
  ]);

  return {
    bookings: bookings.map((b) => {
      const at = toIst(b.starts_at);
      return {
        id: b.id,
        code: b.code,
        status: b.status,
        date: at.date,
        startMin: at.minutes,
        customerName: b.customer_name,
        customerPhone: b.customer_phone,
        staffName: b.staff_name,
        locationName: b.location_name,
        services: b.services ?? "",
      };
    }),
    customers: customers.map((c) => ({
      id: c.id,
      name: c.name,
      phone: c.phone,
      visits: c.visits,
      nextDate: c.next_at ? toIst(c.next_at).date : null,
    })),
  };
}
