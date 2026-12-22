import "server-only";
import { sql } from "@/lib/db";
import { MAX_GROUP_SEATS, nextSeatNames, seatNow, studioOpenNow, type OpeningHours, type SeatStatus, type StudioOpen } from "@/lib/seats";
import { site } from "@/lib/site";
import { istToday, timeToMinutes, type Weekday } from "@/lib/time";
import type { AdminUser } from "./admin/auth";
import { AdminError, notFound } from "./admin/http";

/**
 * Seats (AGENTS.md §7 "Seats", rules in lib/seats.ts): the studio's chairs in named groups, with a
 * status the front desk taps. The admin board and the website's live view both read from here.
 * A status is only shown: it never changes bookings or availability.
 */

export const SEATS_ON = site.features.seats;

/** For pages and route handlers: with the feature off, its routes don't exist. */
export function assertSeatsOn() {
  if (!SEATS_ON) throw notFound("Page");
}

/* ---------- Reading ---------- */

/** A seat as it is now (lib/seats.ts seatNow), as plain data for the client. */
export type SeatView = { id: string; name: string; status: SeatStatus; freeAt: string | null };

export type AdminSeat = SeatView & { showOnWebsite: boolean; statusAt: string; statusBy: string | null };
export type AdminSeatGroup = { id: string; name: string; seats: AdminSeat[] };
export type SeatBoard = { isPublic: boolean; groups: AdminSeatGroup[] };

type SeatRow = { id: string; name: string; status: SeatStatus; free_at: Date | null; status_at: Date };

const view = (row: SeatRow, now: Date): SeatView => {
  const live = seatNow({ status: row.status, freeAt: row.free_at, statusAt: row.status_at }, now);
  return { id: row.id, name: row.name, status: live.status, freeAt: live.freeAt?.toISOString() ?? null };
};

/** Every group and seat at a studio, hidden ones included (owner and front desk). */
export async function getSeatBoard(locationId: string, now = new Date()): Promise<SeatBoard> {
  const [[location], groups, seats] = await Promise.all([
    sql<{ seats_public: boolean }[]>`select seats_public from locations where id = ${locationId}`,
    sql<{ id: string; name: string }[]>`
      select id, name from seat_groups where location_id = ${locationId} order by sort_order, created_at, id`,
    sql<(SeatRow & { group_id: string; show_on_website: boolean; status_by: string | null })[]>`
      select s.id, s.group_id, s.name, s.status, s.free_at, s.status_at, s.show_on_website, u.name as status_by
      from seats s join seat_groups g on g.id = s.group_id left join users u on u.id = s.status_by
      where g.location_id = ${locationId}
      order by s.sort_order, s.created_at, s.id`,
  ]);
  if (!location) throw notFound("Studio");
  return {
    isPublic: location.seats_public,
    groups: groups.map((g) => ({
      id: g.id,
      name: g.name,
      seats: seats
        .filter((s) => s.group_id === g.id)
        .map((s) => {
          const seat = view(s, now);
          // A status that lapsed overnight wasn't set by anyone today.
          return { ...seat, showOnWebsite: s.show_on_website, statusAt: s.status_at.toISOString(), statusBy: seat.status === s.status ? s.status_by : null };
        }),
    })),
  };
}

/**
 * Changes whenever the board would: a seat or group added, renamed, removed, shown or hidden, a
 * status tapped, the website switch, or a new day (yesterday's Occupied lapses). Polled by every
 * open board, so it stays cheap.
 */
export async function getSeatsVersion(locationId: string, now = new Date()): Promise<string> {
  const [row] = await sql<{ version: string }[]>`
    select concat_ws('|',
      (select concat_ws(':', count(*), max(updated_at)) from seat_groups where location_id = ${locationId}),
      (select concat_ws(':', count(*), max(s.updated_at)) from seats s join seat_groups g on g.id = s.group_id where g.location_id = ${locationId}),
      (select seats_public from locations where id = ${locationId}),
      ${istToday(now)}::text
    ) as version`;
  return row.version;
}

export type PublicSeatGroup = { id: string; name: string; seats: SeatView[] };
export type PublicSeatStudio = { id: string; slug: string; name: string; now: StudioOpen; groups: PublicSeatGroup[] };
/** `several`: the salon has several open studios, so the booking link names one (AGENTS.md §7 "Locations"). */
export type PublicSeats = { studios: PublicSeatStudio[]; several: boolean };

/**
 * What customers see: open studios that show their seats, with only the seats shown on the
 * website. Never cached: it's live. Who set a status, and hidden seats, never leave the server.
 */
export async function getPublicSeats(now = new Date()): Promise<PublicSeats> {
  if (!SEATS_ON) return { studios: [], several: false };
  const today = istToday(now);
  const [rows, hours, closures, [{ open_studios }]] = await Promise.all([
    sql<(SeatRow & { location_id: string; slug: string; location_name: string; group_id: string; group_name: string })[]>`
      select l.id as location_id, l.slug, l.name as location_name, g.id as group_id, g.name as group_name,
             s.id, s.name, s.status, s.free_at, s.status_at
      from locations l
      join seat_groups g on g.location_id = l.id
      join seats s on s.group_id = g.id
      where l.active and l.seats_public and s.show_on_website
      order by l.sort_order, l.created_at, l.id, g.sort_order, g.created_at, g.id, s.sort_order, s.created_at, s.id`,
    sql<{ location_id: string; weekday: Weekday; opens_at: string; closes_at: string }[]>`
      select location_id, weekday, opens_at::text, closes_at::text from opening_hours`,
    sql<{ location_id: string | null }[]>`select location_id from salon_closures where date = ${today}`,
    sql<{ open_studios: number }[]>`select count(*)::int as open_studios from locations where active`,
  ]);

  const studios: PublicSeatStudio[] = [];
  for (const row of rows) {
    let studio = studios.at(-1);
    if (studio?.id !== row.location_id) {
      const own: OpeningHours = Object.fromEntries(
        hours.filter((h) => h.location_id === row.location_id).map((h) => [h.weekday, { opens: timeToMinutes(h.opens_at), closes: timeToMinutes(h.closes_at) }]),
      );
      const closed = closures.some((c) => c.location_id === null || c.location_id === row.location_id);
      studio = { id: row.location_id, slug: row.slug, name: row.location_name, now: studioOpenNow(own, closed, now), groups: [] };
      studios.push(studio);
    }
    let group = studio.groups.at(-1);
    if (group?.id !== row.group_id) {
      group = { id: row.group_id, name: row.group_name, seats: [] };
      studio.groups.push(group);
    }
    group.seats.push(view(row, now));
  }
  return { studios, several: open_studios > 1 };
}

/* ---------- Access ---------- */

/** The studio a group is at, if this person may act there; another studio's group looks missing. */
export async function seatGroupLocation(user: AdminUser, groupId: string): Promise<string> {
  const [row] = await sql<{ location_id: string }[]>`select location_id from seat_groups where id = ${groupId}`;
  if (!row || (user.locationId && user.locationId !== row.location_id)) throw notFound("Group");
  return row.location_id;
}

export async function assertSeatAccess(user: AdminUser, seatId: string): Promise<void> {
  const [row] = await sql<{ location_id: string }[]>`
    select g.location_id from seats s join seat_groups g on g.id = s.group_id where s.id = ${seatId}`;
  if (!row || (user.locationId && user.locationId !== row.location_id)) throw notFound("Seat");
}

/* ---------- Changing (owner and front desk) ---------- */

const tooMany = () => new AdminError(422, "too_many_seats", `A group can have up to ${MAX_GROUP_SEATS} seats.`, "count");

/** A new group with `count` seats named after it ("Nails 1", "Nails 2"…), last on the board. */
export async function createSeatGroup(locationId: string, input: { name: string; count: number }): Promise<{ id: string }> {
  if (input.count > MAX_GROUP_SEATS) throw tooMany();
  return sql.begin(async (tx) => {
    const [group] = await tx<{ id: string }[]>`
      insert into seat_groups (location_id, name, sort_order)
      values (${locationId}, ${input.name}, (select coalesce(max(sort_order), 0) + 1 from seat_groups where location_id = ${locationId}))
      returning id`;
    const names = nextSeatNames(input.name, [], input.count);
    await tx`insert into seats ${tx(names.map((name, i) => ({ group_id: group.id, name, sort_order: i + 1 })))}`;
    return { id: group.id };
  });
}

/** Seats still named after the group ("Nails 2") take the new name ("Manicure 2"); ones renamed by hand keep theirs. */
export async function renameSeatGroup(groupId: string, name: string): Promise<void> {
  await sql.begin(async (tx) => {
    const [group] = await tx<{ name: string }[]>`select name from seat_groups where id = ${groupId} for update`;
    if (!group) throw notFound("Group");
    await tx`update seat_groups set name = ${name} where id = ${groupId}`;
    const prefix = `${group.name.trim().toLowerCase()} `;
    const seats = await tx<{ id: string; name: string }[]>`select id, name from seats where group_id = ${groupId}`;
    for (const seat of seats) {
      const lower = seat.name.trim().toLowerCase();
      const number = lower.startsWith(prefix) ? lower.slice(prefix.length) : "";
      if (/^\d+$/.test(number)) await tx`update seats set name = ${`${name.trim()} ${number}`.slice(0, 40)} where id = ${seat.id}`;
    }
  });
}

/** Removes the group and its seats. */
export async function deleteSeatGroup(groupId: string): Promise<void> {
  await sql`delete from seat_groups where id = ${groupId}`;
}

/** `count` more seats at the end of a group, numbered on from the last. */
export async function addSeats(groupId: string, count: number): Promise<void> {
  await sql.begin(async (tx) => {
    // Locked, so two people adding at once can't both pick the same numbers or pass the limit.
    const [group] = await tx<{ name: string }[]>`select name from seat_groups where id = ${groupId} for update`;
    if (!group) throw notFound("Group");
    const existing = await tx<{ name: string; sort_order: number }[]>`select name, sort_order from seats where group_id = ${groupId}`;
    if (existing.length + count > MAX_GROUP_SEATS) throw tooMany();
    const last = Math.max(0, ...existing.map((s) => s.sort_order));
    const names = nextSeatNames(group.name, existing.map((s) => s.name), count);
    await tx`insert into seats ${tx(names.map((name, i) => ({ group_id: groupId, name, sort_order: last + i + 1 })))}`;
  });
}

export async function updateSeat(seatId: string, input: { name?: string; showOnWebsite?: boolean }): Promise<void> {
  await sql`
    update seats set
      name = coalesce(${input.name ?? null}, name),
      show_on_website = coalesce(${input.showOnWebsite ?? null}, show_on_website)
    where id = ${seatId}`;
}

export async function deleteSeat(seatId: string): Promise<void> {
  await sql`delete from seats where id = ${seatId}`;
}

/** A tap on the board. `freeInMin` (occupied only) is when the front desk expects it free again. */
export async function setSeatStatus(user: AdminUser, seatId: string, input: { status: SeatStatus; freeInMin: number | null }): Promise<void> {
  const freeIn = input.status === "occupied" ? input.freeInMin : null;
  await sql`
    update seats set
      status = ${input.status},
      free_at = case when ${freeIn}::int is null then null else now() + make_interval(mins => ${freeIn}::int) end,
      status_at = now(),
      status_by = ${user.id}
    where id = ${seatId}`;
}

/** Shows or hides the studio's live seats on the website (home page and /live). */
export async function setSeatsPublic(locationId: string, isPublic: boolean): Promise<void> {
  await sql`update locations set seats_public = ${isPublic} where id = ${locationId}`;
}
