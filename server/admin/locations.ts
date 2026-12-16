import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import { sql } from "@/lib/db";
import { ADMIN_LOCATION_COOKIE } from "@/lib/locations";
import { toPause, type OnlinePause } from "@/lib/pause";
import { istToday, type DateKey } from "@/lib/time";
import type { AdminUser } from "./auth";
import { isAtLocation } from "./bookings";
import { AdminError, notFound, refreshPublic } from "./http";
import { uniqueSlug } from "./staff-admin";

/**
 * Studios in the admin: which one is being looked at, who may see which, and editing them (owner).
 * Pages follow the studio picked in the sidebar (a cookie); anything that writes is told its
 * studio explicitly, so a second tab on another studio can't send a booking to the wrong one.
 */

export type AdminLocation = {
  id: string;
  name: string;
  address: string | null;
  phone: string | null;
  whatsapp: string | null;
  mapsUrl: string | null;
  gstin: string | null;
  billingAddress: string | null;
  invoicePrefix: string | null;
  cashFloatPaise: number | null;
  active: boolean;
  /** In the studio's own booking link, /book?studio=<slug>. */
  slug: string;
  /** Online booking is paused (a finished pause counts as none). */
  pause: OnlinePause | null;
};

export const listLocations = cache(async (): Promise<AdminLocation[]> => {
  const rows = await sql<(Omit<AdminLocation, "pause"> & { online_paused: boolean; online_paused_until: DateKey | null })[]>`
    select id, name, address, phone, whatsapp, maps_url as "mapsUrl", gstin, billing_address as "billingAddress",
           invoice_prefix as "invoicePrefix", cash_float_paise as "cashFloatPaise", active, slug,
           online_paused, to_char(online_paused_until, 'YYYY-MM-DD') as online_paused_until
    from locations order by active desc, sort_order, created_at, id`;
  const today = istToday();
  return rows.map(({ online_paused, online_paused_until, ...l }) => ({
    ...l,
    pause: toPause(online_paused && (online_paused_until === null || online_paused_until >= today), online_paused_until),
  }));
});

export type LocationOption = { id: string; name: string; active: boolean };
/** A studio on screen also says whether its online booking is paused. */
export type ScopeLocation = LocationOption & { pause: OnlinePause | null };

export type AdminScope = {
  /** The studio on screen. */
  current: ScopeLocation;
  /** Studios this person may see, open ones first. */
  options: ScopeLocation[];
  /** The salon has several studios, so screens say which one things are at. */
  several: boolean;
};

const toOption = ({ id, name, active, pause }: AdminLocation): ScopeLocation => ({ id, name, active, pause });

/** The studio this person is looking at: their own if they're kept to one, else the one picked in the sidebar. */
export async function getAdminScope(user: AdminUser): Promise<AdminScope> {
  const all = await listLocations();
  const mine = user.locationId ? all.filter((l) => l.id === user.locationId) : all;
  const picked = (await cookies()).get(ADMIN_LOCATION_COOKIE)?.value;
  const current = mine.find((l) => l.id === picked) ?? mine[0];
  if (!current) throw new Error("This login has no studio.");
  return { current: toOption(current), options: mine.map(toOption), several: all.length > 1 };
}

/** A studio filter from the address bar: null = every studio this person may see. */
export function pickLocation(scope: AdminScope, requested: string | undefined): string | null {
  return scope.options.find((l) => l.id === requested)?.id ?? (scope.options.length === 1 ? scope.options[0].id : null);
}

/** For route handlers: the studio a request names, if this person may act there. */
export async function requireLocation(user: AdminUser, locationId: string): Promise<string> {
  if (user.locationId && user.locationId !== locationId) throw new AdminError(403, "forbidden", "You can only work with your own studio.");
  const [row] = await sql`select 1 from locations where id = ${locationId}`;
  if (!row) throw notFound("Studio");
  return locationId;
}

/** A front desk login kept to one studio can't act on another studio's booking; it looks like a missing one. */
export async function assertBookingAccess(user: AdminUser, bookingId: string): Promise<void> {
  if (!user.locationId) return;
  if (!(await isAtLocation(bookingId, user.locationId))) throw notFound("Booking");
}

/** A front desk login kept to one studio manages leave only for artists who work there. */
export async function assertArtistAccess(user: AdminUser, staffId: string): Promise<void> {
  if (!user.locationId) return;
  const [row] = await sql`select 1 where staff_works_at(${staffId}, ${user.locationId})`;
  if (!row) throw notFound("Artist");
}

export async function assertLeaveAccess(user: AdminUser, leaveId: string): Promise<void> {
  if (!user.locationId) return;
  const [row] = await sql<{ staff_id: string }[]>`select staff_id from staff_leave where id = ${leaveId}`;
  if (!row) throw notFound("Leave");
  await assertArtistAccess(user, row.staff_id);
}

/* ---------- Pausing online bookings (owner and front desk) ---------- */

/** "today" and "until" end by themselves after that day; "open" lasts until someone turns it off. */
export type PauseInput = { mode: "today" | "open" | "off" } | { mode: "until"; date: DateKey };

/**
 * Stops customers booking online at one studio, or every studio (`locationId` null). Bookings
 * already made stay, a customer who is paying can finish, and the front desk can still book.
 */
export async function setOnlinePause(locationId: string | null, input: PauseInput, now = new Date()): Promise<void> {
  const today = istToday(now);
  if (input.mode === "until" && input.date < today) throw new AdminError(400, "invalid_date", "Pick today or a later date.", "date");
  const until = input.mode === "today" ? today : input.mode === "until" ? input.date : null;
  await sql`
    update locations set online_paused = ${input.mode !== "off"}, online_paused_until = ${until}
    ${locationId ? sql`where id = ${locationId}` : sql``}`;
  refreshPublic("catalog");
}

/** Minutes an artist needs between bookings at two studios. */
export async function getStudioTravelMin(): Promise<number> {
  const [row] = await sql<{ minutes: number }[]>`select studio_travel_min as minutes from settings`;
  return row.minutes;
}

export async function setStudioTravelMin(minutes: number): Promise<void> {
  await sql`update settings set studio_travel_min = ${minutes}`;
}

/* ---------- Setting up a new studio ---------- */

/** Artists customers could book there: on the roster, with a shift and a service. */
const bookableArtists = (locationId: string) => sql`
  select count(*)::int from staff st
  where st.active
    and staff_works_at(st.id, ${locationId})
    and exists (select 1 from staff_services ss join services sv on sv.id = ss.service_id and sv.active where ss.staff_id = st.id)`;

export type StudioSetup = { address: string | null; openDays: number; artists: number };

/** What a studio that isn't open still needs, for the checklist on its calendar. */
export async function getStudioSetup(locationId: string): Promise<StudioSetup> {
  const [row] = await sql<StudioSetup[]>`
    select address, (select count(*)::int from opening_hours oh where oh.location_id = l.id) as "openDays",
           (${bookableArtists(locationId)}) as artists
    from locations l where id = ${locationId}`;
  if (!row) throw notFound("Studio");
  return row;
}

export type StudioHours = { weekday: number; opens: string; closes: string }[];

export async function getStudioHours(locationId: string): Promise<StudioHours> {
  return sql<StudioHours>`
    select weekday, to_char(opens_at, 'HH24:MI') as opens, to_char(closes_at, 'HH24:MI') as closes
    from opening_hours where location_id = ${locationId} order by weekday`;
}

/* ---------- Editing (owner) ---------- */

export type LocationInput = Omit<AdminLocation, "id" | "active" | "slug" | "pause">;

/** A bill number already given out by one studio can't start again at another: numbers are unique salon-wide. */
async function assertFreePrefix(prefix: string | null, exceptId: string | null) {
  const [{ other_studios, salon_prefix }] = await sql<{ other_studios: number; salon_prefix: string }[]>`
    select (select count(*) from locations where ${exceptId ? sql`id <> ${exceptId}` : sql`true`})::int as other_studios,
           (select invoice_prefix from settings) as salon_prefix`;
  if (other_studios === 0) return;
  // A studio without its own prefix uses the salon's, which only one studio can do.
  const effective = prefix ?? salon_prefix;
  const [taken] = await sql<{ name: string }[]>`
    select l.name from locations l
    where ${exceptId ? sql`l.id <> ${exceptId}` : sql`true`}
      and (coalesce(l.invoice_prefix, ${salon_prefix}) = ${effective}
           or exists (select 1 from bills bl where bl.location_id = l.id and bl.number like ${`${effective}/%`}))
    limit 1`;
  if (taken) {
    throw new AdminError(409, "prefix_taken", `${taken.name} already numbers its bills ${effective}/…. Give this studio its own letters.`, "invoicePrefix");
  }
}

const toRow = (input: LocationInput) => ({
  name: input.name,
  address: input.address,
  phone: input.phone,
  whatsapp: input.whatsapp,
  maps_url: input.mapsUrl,
  gstin: input.gstin,
  billing_address: input.billingAddress,
  invoice_prefix: input.invoicePrefix,
  cash_float_paise: input.cashFloatPaise,
});

/**
 * Starts closed, so its artists and hours can be set before customers are offered it, with the same
 * hours as the salon's first studio.
 */
export async function createLocation(input: LocationInput): Promise<{ id: string }> {
  await assertFreePrefix(input.invoicePrefix, null);
  const slug = await uniqueSlug("locations", input.name);
  const id = await sql.begin(async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      insert into locations ${tx({ ...toRow(input), slug, active: false })} returning id`;
    await tx`update locations set sort_order = (select coalesce(max(sort_order), 0) + 1 from locations) where id = ${row.id}`;
    await tx`
      insert into opening_hours (location_id, weekday, opens_at, closes_at)
      select ${row.id}, weekday, opens_at, closes_at from opening_hours where location_id = default_location_id()`;
    return row.id;
  });
  refreshPublic("catalog");
  return { id };
}

export async function updateLocation(id: string, input: LocationInput): Promise<void> {
  await assertFreePrefix(input.invoicePrefix, id);
  const [current] = await sql<{ name: string }[]>`select name from locations where id = ${id}`;
  if (!current) throw notFound("Studio");
  // The slug is in links people have shared (/book?studio=…), so it only follows a new name.
  const slug = input.name !== current.name ? await uniqueSlug("locations", input.name, id) : null;
  await sql`update locations set ${sql({ ...toRow(input), ...(slug && { slug }) })} where id = ${id}`;
  refreshPublic("catalog");
}

/** Takes a studio off the website and booking page, or puts it on (once someone works there). Its history always stays. */
export async function setLocationActive(id: string, active: boolean): Promise<void> {
  await sql.begin(async (tx) => {
    // Locks every studio, so two changes at once can't close the last one.
    const rows = await tx<{ id: string; active: boolean }[]>`select id, active from locations order by id for update`;
    if (!rows.some((r) => r.id === id)) throw notFound("Studio");
    if (!active) {
      if (!rows.some((r) => r.active && r.id !== id)) throw new AdminError(409, "not_allowed", "The salon needs at least one open studio.");
      const [{ upcoming }] = await tx<{ upcoming: number }[]>`
        select count(*)::int as upcoming from bookings
        where location_id = ${id} and starts_at > now()
          and (status = 'confirmed' or (status = 'pending' and hold_expires_at > now()))`;
      if (upcoming) {
        throw new AdminError(409, "has_bookings", `${upcoming} upcoming ${upcoming === 1 ? "booking is" : "bookings are"} at this studio. Cancel or finish them first.`);
      }
    }
    if (active) {
      // Customers would pick it and find nothing to book.
      const [{ artists }] = await tx<{ artists: number }[]>`select (${bookableArtists(id)}) as artists`;
      if (!artists) throw new AdminError(409, "no_artists", "Choose who works at this studio first, on the Artists page.");
    }
    await tx`update locations set active = ${active} where id = ${id}`;
  });
  refreshPublic("catalog");
}
