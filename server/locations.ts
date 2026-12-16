import "server-only";
import type { Sql, TransactionSql } from "postgres";
import { sql } from "@/lib/db";
import { locationContact, type LocationContact, type LocationContactRow } from "@/lib/locations";
import { site } from "@/lib/site";
import { AvailabilityError } from "./availability-query";

/** The salon's studios (AGENTS.md §7 "Locations"). Always fresh; the public site reads them through the catalog. */

type Db = Sql | TransactionSql;

/**
 * Which studio an online request is for. Optional only while the salon has one: with several, the
 * customer must have picked, so a booking never lands at the wrong studio.
 */
export async function resolveBookingLocation(id?: string | null): Promise<string> {
  const rows = await sql<{ id: string }[]>`select id from locations where active`;
  if (id) {
    if (rows.some((r) => r.id === id)) return id;
    throw new AvailabilityError("unknown_location", "That studio isn't taking bookings. Please pick another.");
  }
  if (rows.length === 1) return rows[0].id;
  throw new AvailabilityError("unknown_location", "Please choose a studio first.");
}

export type BookingPlace = LocationContact & {
  id: string;
  name: string;
  /** What to call it in an email or receipt: "The Nail Studio, Safdarjung", or just the salon's name if it has one studio. */
  title: string;
  /** The salon has other open studios, so messages must say which one. */
  several: boolean;
};

/** Where a studio is and how to reach it, for emails, receipts and the customer's booking page. */
export async function getBookingPlace(db: Db, locationId: string): Promise<BookingPlace> {
  const [row] = await db<(LocationContactRow & { id: string; name: string; others: number })[]>`
    select id, name, address, phone, whatsapp, maps_url, (select count(*) from locations o where o.active and o.id <> locations.id)::int as others
    from locations where id = ${locationId}`;
  if (!row) throw new Error(`Unknown location ${locationId}`);
  const several = row.others > 0;
  return {
    id: row.id,
    name: row.name,
    title: several ? `${site.name}, ${row.name}` : site.name,
    several,
    ...locationContact(row, !several),
  };
}
