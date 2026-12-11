import "server-only";
import { sql } from "@/lib/db";
import { customerStats, type CustomerStats } from "@/lib/customer-stats";
import { toIst, type DateKey } from "@/lib/time";
import { listCustomerBookings, type AdminBooking } from "./bookings";
import { notFound } from "./http";

/**
 * Customer profiles for the front desk (/admin/customers/[id]). Customers never log in; the
 * phone number is their identity (AGENTS.md §7). Notes are the studio's own and never shown to
 * customers or (for now) to artists.
 */

export const CUSTOMER_NOTES_MAX = 1000;

export type CustomerProfile = {
  id: string;
  name: string;
  phone: string;
  /** The first email given for this phone (AGENTS.md §7); bookings keep their own. */
  email: string | null;
  notes: string | null;
  since: DateKey;
  stats: CustomerStats;
  bookings: AdminBooking[];
};

export async function getCustomerProfile(id: string, now = new Date()): Promise<CustomerProfile | null> {
  const [[row], bookings] = await Promise.all([
    sql<{ id: string; name: string; phone: string; email: string | null; notes: string | null; created_at: Date }[]>`
      select id, name, phone, email, notes, created_at from customers where id = ${id}`,
    listCustomerBookings(id),
  ]);
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    notes: row.notes,
    since: toIst(row.created_at).date,
    stats: customerStats(bookings, now),
    bookings,
  };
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
