import "server-only";
import type { Sql, TransactionSql } from "postgres";
import {
  clockDay, dayState, judgePlace, monthRange, personKey, summarise,
  type DayState, type Fix, type LatLng, type MonthKey, type MonthSummary, type PersonKind, type PersonRef, type Place,
} from "@/lib/attendance";
import { sql } from "@/lib/db";
import { site } from "@/lib/site";
import { addDays, fromIst, istDayRange, timeToMinutes, type DateKey } from "@/lib/time";
import type { AdminUser } from "./admin/auth";
import { AdminError, notFound } from "./admin/http";
import { assertArtistAccess } from "./admin/locations";

/**
 * Attendance (AGENTS.md §7 "Attendance"): artists and the front desk clock in and out, the front
 * desk sees who's in today, the owner gets the month for salaries. A salon switches it on with
 * `features.attendance`. Never affects bookings or availability.
 */

export const ATTENDANCE_ON = site.features.attendance;

/** For route handlers: with the feature off, its routes don't exist. */
export function assertAttendanceOn() {
  if (!ATTENDANCE_ON) throw notFound("Page");
}

type Db = Sql | TransactionSql;

/* ---------- Settings ---------- */

export type AttendanceSettings = {
  radiusM: number;
  lateMin: number;
  studios: { id: string; name: string; pin: LatLng | null }[];
};

export async function getAttendanceSettings(): Promise<AttendanceSettings> {
  const [[s], studios] = await Promise.all([
    sql<{ radiusM: number; lateMin: number }[]>`select attendance_radius_m as "radiusM", attendance_late_min as "lateMin" from settings`,
    sql<{ id: string; name: string; lat: number | null; lng: number | null }[]>`
      select id, name, latitude::float8 as lat, longitude::float8 as lng from locations order by active desc, sort_order, created_at, id`,
  ]);
  return { ...s, studios: studios.map(({ lat, lng, ...l }) => ({ ...l, pin: lat === null || lng === null ? null : { lat, lng } })) };
}

export async function updateAttendanceSettings(input: { radiusM: number; lateMin: number }): Promise<void> {
  await sql`update settings set attendance_radius_m = ${input.radiusM}, attendance_late_min = ${input.lateMin}`;
}

export async function setStudioPin(locationId: string, pin: LatLng | null): Promise<void> {
  const [row] = await sql`update locations set latitude = ${pin?.lat ?? null}, longitude = ${pin?.lng ?? null} where id = ${locationId} returning id`;
  if (!row) throw notFound("Studio");
}

/* ---------- Planned hours ---------- */

/** Each artist's first start and last end on a date, leaving out closed studios. */
const rotaOn = (db: Db, day: DateKey) => db`
  select sh.staff_id, ${day}::date as date, min(sh.starts_at) as starts_at, max(sh.ends_at) as ends_at
  from staff_shifts_on(${day}::date) sh join staff st on st.id = sh.staff_id and st.active
  where not exists (select 1 from salon_closures c where c.date = ${day}::date and (c.location_id is null or c.location_id = sh.location_id))
  group by sh.staff_id`;

/**
 * Saves the planned hours of every finished day not saved yet, starting from the day attendance was
 * first used (earlier days would all look absent). Run by the every-minute job just after the day
 * ends, and again before a month is shown in case that job wasn't running. Safe to repeat.
 */
export async function recordRota(now = new Date()): Promise<void> {
  const until = addDays(clockDay(now).date, -1);
  const pending = async (db: Db, lock: boolean) => {
    const [s] = await db<{ done: DateKey | null }[]>`
      select to_char(attendance_recorded_to, 'YYYY-MM-DD') as done from settings ${lock ? db`for update` : db``}`;
    if (s.done) return addDays(s.done, 1);
    const [{ first }] = await db<{ first: Date | null }[]>`select min(created_at) as first from attendance`;
    return first && clockDay(first).date;
  };
  const next = await pending(sql, false);
  if (!next || next > until) return;
  await sql.begin(async (tx) => {
    const from = await pending(tx, true);
    if (!from || from > until) return;
    for (let day = from; day <= until; day = addDays(day, 1)) {
      await tx`insert into attendance_rota (staff_id, date, starts_at, ends_at) select * from (${rotaOn(tx, day)}) r on conflict do nothing`;
    }
    await tx`update settings set attendance_recorded_to = ${until}`;
  });
}

/* ---------- Clocking in and out ---------- */

export type ClockAction = "in" | "out";

/** Two taps, or the front desk and the artist at once, are handled one after the other. */
const lockPerson = (tx: TransactionSql, personId: string) => tx`select pg_advisory_xact_lock(hashtextextended(${personId}, 0))`;

type OpenStretch = { id: string; location_id: string };

async function openStretch(db: Db, personId: string, date: DateKey): Promise<OpenStretch | null> {
  const [row] = await db<OpenStretch[]>`
    select id, location_id from attendance where coalesce(staff_id, user_id) = ${personId} and date = ${date} and out_at is null`;
  return row ?? null;
}

const alreadyDone = (action: ClockAction) => new AdminError(409, "already_done", action === "in" ? "Already clocked in." : "Not clocked in, so there's nothing to clock out of.");

/** The studio an artist is due at now or next today, else the last one today, else one they usually work at. */
async function dueStudio(staffId: string, date: DateKey, minutes: number): Promise<string | null> {
  const today = await sql<{ location_id: string; ends_at: string }[]>`
    select location_id, ends_at::text from staff_shifts_on(${date}::date) where staff_id = ${staffId} order by starts_at`;
  const shift = today.find((s) => timeToMinutes(s.ends_at) > minutes) ?? today.at(-1);
  if (shift) return shift.location_id;
  const [usual] = await sql<{ location_id: string }[]>`select location_id from staff_shifts where staff_id = ${staffId} order by weekday, starts_at limit 1`;
  return usual?.location_id ?? null;
}

/** Who a signed-in person is for attendance. The owner isn't tracked. */
export function ownPerson(user: AdminUser): PersonRef {
  if (user.role === "staff" && user.staffId) return { kind: "artist", id: user.staffId };
  if (user.role === "receptionist") return { kind: "desk", id: user.id };
  throw new AdminError(403, "forbidden", "Your login isn't part of attendance.");
}

/**
 * Someone's own tap. The location is compared with the studios and forgotten: only the verdict and
 * the distance are saved. `fallbackStudio` is the one on screen, for a front desk login.
 */
export async function clockSelf(user: AdminUser, action: ClockAction, fix: Fix | null, fallbackStudio: string | null, now = new Date()): Promise<{ place: Place }> {
  const person = ownPerson(user);
  const { date, minutes } = clockDay(now);
  const { radiusM, studios } = await getAttendanceSettings();
  const allowed = user.locationId ? studios.filter((s) => s.id === user.locationId) : studios;
  const due = (person.kind === "artist" ? await dueStudio(person.id, date, minutes) : null) ?? fallbackStudio;

  return sql.begin(async (tx) => {
    await lockPerson(tx, person.id);
    const open = await openStretch(tx, person.id, date);
    if (Boolean(open) === (action === "in")) throw alreadyDone(action);
    const expected = allowed.find((s) => s.id === (open?.location_id ?? due)) ?? allowed[0];
    if (!expected) throw notFound("Studio");
    // Being at any of the salon's studios counts: an artist may be filling in at another one.
    const here = [expected, ...allowed].find((s) => judgePlace(s.pin, fix, radiusM).place === "near");
    const { place, distanceM } = judgePlace((here ?? expected).pin, fix, radiusM);

    if (open) {
      await tx`update attendance set out_at = ${now}, out_via = 'self', out_by = ${user.id}, out_place = ${place}, out_distance_m = ${distanceM} where id = ${open.id}`;
    } else {
      await tx`
        insert into attendance (staff_id, user_id, date, location_id, in_at, in_via, in_by, in_place, in_distance_m)
        values (${person.kind === "artist" ? person.id : null}, ${person.kind === "desk" ? person.id : null}, ${date}, ${(here ?? expected).id},
                ${now}, 'self', ${user.id}, ${place}, ${distanceM})`;
    }
    return { place };
  });
}

/** The person exists and this user may mark them: at their own studio only, if they're kept to one. */
async function assertPerson(user: AdminUser, person: PersonRef): Promise<void> {
  if (person.kind === "artist") {
    const [row] = await sql`select 1 from staff where id = ${person.id}`;
    if (!row) throw notFound("Artist");
    return assertArtistAccess(user, person.id);
  }
  const [row] = await sql<{ location_id: string | null }[]>`select location_id from users where id = ${person.id} and role = 'receptionist'`;
  if (!row || (user.locationId && row.location_id && row.location_id !== user.locationId)) throw notFound("Person");
}

/** The front desk (or owner) marks someone in or out right now: no phone, or they forgot. */
export async function clockFor(user: AdminUser, person: PersonRef, action: ClockAction, locationId: string, now = new Date()): Promise<void> {
  if (person.kind === "desk" && person.id === user.id) throw new AdminError(409, "not_allowed", "Use your own Clock in button, so your location is checked too.");
  await assertPerson(user, person);
  const { date } = clockDay(now);
  const via = user.role === "owner" ? "owner" : "desk";
  await sql.begin(async (tx) => {
    await lockPerson(tx, person.id);
    const open = await openStretch(tx, person.id, date);
    if (Boolean(open) === (action === "in")) throw alreadyDone(action);
    if (open) {
      await tx`update attendance set out_at = ${now}, out_via = ${via}, out_by = ${user.id} where id = ${open.id}`;
    } else {
      await tx`
        insert into attendance (staff_id, user_id, date, location_id, in_at, in_via, in_by)
        values (${person.kind === "artist" ? person.id : null}, ${person.kind === "desk" ? person.id : null}, ${date}, ${locationId}, ${now}, ${via}, ${user.id})`;
    }
  });
}

/* ---------- Corrections (owner) ---------- */

/** Minutes since the day's midnight; `out` null = still working (today only). */
export type StretchInput = { in: number; out: number | null };

async function assertFits(tx: TransactionSql, personId: string, date: DateKey, input: StretchInput, exceptId: string | null, now: Date) {
  const today = clockDay(now);
  if (date > today.date) throw new AdminError(400, "invalid_time", "That day hasn't come yet.", "date");
  if (input.out !== null && input.out <= input.in) throw new AdminError(400, "invalid_time", "Clock out must be after clock in.", "out");
  if (input.out === null && date !== today.date) throw new AdminError(400, "invalid_time", "Add when they left.", "out");
  if (date === today.date && Math.max(input.in, input.out ?? 0) > today.minutes) throw new AdminError(400, "invalid_time", "That time hasn't come yet.", input.in > today.minutes ? "in" : "out");
  const [clash] = await tx`
    select 1 from attendance
    where coalesce(staff_id, user_id) = ${personId} and date = ${date} ${exceptId ? tx`and id <> ${exceptId}` : tx``}
      and in_at < ${input.out === null ? tx`'infinity'::timestamptz` : fromIst(date, input.out)} and coalesce(out_at, 'infinity') > ${fromIst(date, input.in)}
    limit 1`;
  if (clash) throw new AdminError(409, "overlap", "They're already marked as working for part of that time.");
}

export async function addStretch(user: AdminUser, person: PersonRef, date: DateKey, locationId: string, input: StretchInput, now = new Date()): Promise<void> {
  await assertPerson(user, person);
  await sql.begin(async (tx) => {
    await lockPerson(tx, person.id);
    await assertFits(tx, person.id, date, input, null, now);
    const out = input.out === null ? null : fromIst(date, input.out);
    await tx`
      insert into attendance (staff_id, user_id, date, location_id, in_at, in_via, in_by, out_at, out_via, out_by)
      values (${person.kind === "artist" ? person.id : null}, ${person.kind === "desk" ? person.id : null}, ${date}, ${locationId},
              ${fromIst(date, input.in)}, 'owner', ${user.id}, ${out}, ${out && "owner"}, ${out && user.id})`;
  });
}

const minutesOn = (date: DateKey, at: Date) => Math.floor((at.getTime() - fromIst(date, 0).getTime()) / 60_000);

/** Only a time that really changed is marked as the owner's; the other keeps its tap and location. */
export async function editStretch(user: AdminUser, id: string, input: StretchInput, now = new Date()): Promise<void> {
  await sql.begin(async (tx) => {
    const [found] = await tx<{ person: string }[]>`select coalesce(staff_id, user_id) as person from attendance where id = ${id}`;
    if (!found) throw notFound("Entry");
    await lockPerson(tx, found.person);
    const [row] = await tx<{ date: DateKey; in_at: Date; out_at: Date | null }[]>`
      select to_char(date, 'YYYY-MM-DD') as date, in_at, out_at from attendance where id = ${id}`;
    if (!row) throw notFound("Entry");
    await assertFits(tx, found.person, row.date, input, id, now);
    const inChanged = minutesOn(row.date, row.in_at) !== input.in;
    const outChanged = (row.out_at && minutesOn(row.date, row.out_at)) !== input.out;
    const left = input.out !== null;
    const change = {
      ...(inChanged && { in_at: fromIst(row.date, input.in), in_via: "owner", in_by: user.id, in_place: null, in_distance_m: null }),
      ...(outChanged && {
        out_at: input.out === null ? null : fromIst(row.date, input.out),
        out_via: left ? "owner" : null,
        out_by: left ? user.id : null,
        out_place: null,
        out_distance_m: null,
      }),
    };
    if (inChanged || outChanged) await tx`update attendance set ${tx(change)} where id = ${id}`;
  });
}

export async function deleteStretch(id: string): Promise<void> {
  const [row] = await sql`delete from attendance where id = ${id} returning id`;
  if (!row) throw notFound("Entry");
}

/* ---------- Reading ---------- */

/** One tap: when, who made it, and what the location check said (own taps only). */
export type Mark = { at: string; minutes: number; via: "self" | "desk" | "owner"; by: string | null; place: Place | null; distanceM: number | null };
export type Stretch = { id: string; locationId: string; studio: string; in: Mark; out: Mark | null };
export type AttendanceDay = { date: DateKey; shift: { start: number; end: number } | null; stretches: Stretch[]; state: DayState };

type StretchRow = {
  id: string; person: string; date: DateKey; location_id: string; studio: string;
  in_at: Date; in_via: Mark["via"]; in_name: string | null; in_place: Place | null; in_distance_m: number | null;
  out_at: Date | null; out_via: Mark["via"] | null; out_name: string | null; out_place: Place | null; out_distance_m: number | null;
};

/**
 * Every day with something on it (planned hours or work), newest last, by person id. Finished days
 * use the saved planned hours, today uses the live ones. `person` limits it to one.
 */
async function loadDays(from: DateKey, to: DateKey, now: Date, person?: string): Promise<Map<string, AttendanceDay[]>> {
  const today = clockDay(now);
  const only = (column: Parameters<typeof sql.unsafe>[0]) => (person ? sql`and ${sql.unsafe(column)} = ${person}` : sql``);
  const range = { start: istDayRange(from).start, end: istDayRange(to).end };
  const [[settings], saved, live, rows, leave] = await Promise.all([
    sql<{ late: number }[]>`select attendance_late_min as late from settings`,
    sql<{ staff_id: string; date: DateKey; starts_at: string; ends_at: string }[]>`
      select staff_id, to_char(date, 'YYYY-MM-DD') as date, starts_at::text, ends_at::text from attendance_rota
      where date between ${from} and ${to} and date < ${today.date} ${only("staff_id")}`,
    from <= today.date && today.date <= to
      ? sql<{ staff_id: string; date: DateKey; starts_at: string; ends_at: string }[]>`
          select staff_id, to_char(date, 'YYYY-MM-DD') as date, starts_at::text, ends_at::text from (${rotaOn(sql, today.date)}) r where true ${only("staff_id")}`
      : [],
    sql<StretchRow[]>`
      select a.id, coalesce(a.staff_id, a.user_id) as person, to_char(a.date, 'YYYY-MM-DD') as date, a.location_id, lo.name as studio,
             a.in_at, a.in_via, ui.name as in_name, a.in_place, a.in_distance_m, a.out_at, a.out_via, uo.name as out_name, a.out_place, a.out_distance_m
      from attendance a join locations lo on lo.id = a.location_id left join users ui on ui.id = a.in_by left join users uo on uo.id = a.out_by
      where a.date between ${from} and ${to} ${only("coalesce(a.staff_id, a.user_id)")}
      order by a.in_at`,
    sql<{ staff_id: string; starts_at: Date; ends_at: Date }[]>`
      select staff_id, starts_at, ends_at from staff_leave
      where status = 'approved' and starts_at < ${range.end} and ends_at > ${range.start} ${only("staff_id")}`,
  ]);

  const days = new Map<string, Map<DateKey, Omit<AttendanceDay, "state">>>();
  const dayOf = (id: string, date: DateKey) => {
    const mine = days.get(id) ?? new Map<DateKey, Omit<AttendanceDay, "state">>();
    days.set(id, mine);
    const day = mine.get(date) ?? { date, shift: null, stretches: [] };
    mine.set(date, day);
    return day;
  };
  for (const r of [...saved, ...live]) dayOf(r.staff_id, r.date).shift = { start: timeToMinutes(r.starts_at), end: timeToMinutes(r.ends_at) };
  for (const r of rows) {
    const mark = (at: Date, via: Mark["via"], by: string | null, place: Place | null, distanceM: number | null): Mark => ({ at: at.toISOString(), minutes: minutesOn(r.date, at), via, by, place, distanceM });
    dayOf(r.person, r.date).stretches.push({
      id: r.id,
      locationId: r.location_id,
      studio: r.studio,
      in: mark(r.in_at, r.in_via, r.in_name, r.in_place, r.in_distance_m),
      out: r.out_at && r.out_via ? mark(r.out_at, r.out_via, r.out_name, r.out_place, r.out_distance_m) : null,
    });
  }

  const result = new Map<string, AttendanceDay[]>();
  for (const [id, mine] of days) {
    const away = leave.filter((l) => l.staff_id === id);
    result.set(
      id,
      [...mine.values()]
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((day) => ({
          ...day,
          state: dayState({
            shift: day.shift,
            leave: away
              .map((l) => ({ start: Math.max(0, minutesOn(day.date, l.starts_at)), end: Math.min(1440, minutesOn(day.date, l.ends_at)) }))
              .filter((l) => l.end > l.start),
            stretches: day.stretches.map((s) => ({ in: s.in.minutes, out: s.out?.minutes ?? null })),
            lateMin: settings.late,
            now: day.date === today.date ? today.minutes : null,
          }),
        })),
    );
  }
  return result;
}

export type OwnAttendance = {
  /** Clocked in now: since when, and where if the salon has several studios. */
  open: { since: string; studio: string | null } | null;
  /** Was in earlier today, and has clocked out. */
  finished: boolean;
  workedMin: number;
  /** At least one studio has a map pin, so the phone's location is worth asking for. */
  checksLocation: boolean;
};

export async function getOwnAttendance(user: AdminUser, now = new Date()): Promise<OwnAttendance> {
  const person = ownPerson(user);
  const { date } = clockDay(now);
  const [days, { studios }] = await Promise.all([loadDays(date, date, now, person.id), getAttendanceSettings()]);
  const day = days.get(person.id)?.[0];
  const open = day?.stretches.find((s) => !s.out);
  return {
    open: open ? { since: open.in.at, studio: studios.length > 1 ? open.studio : null } : null,
    finished: day?.state.status === "done",
    workedMin: day?.state.workedMin ?? 0,
    checksLocation: studios.some((s) => s.pin !== null),
  };
}

/* ---------- Who's in today (front desk) ---------- */

export type TeamMemberToday = {
  person: PersonRef;
  name: string;
  day: Pick<AttendanceDay, "shift" | "stretches" | "state">;
  /** Their next visit still to come today, at any studio. */
  nextBookingAt: string | null;
};

const ORDER: DayState["status"][] = ["missing", "expected", "in", "done", "absent", "leave", "off", "no_out"];
const OFF_DAY: TeamMemberToday["day"] = { shift: null, stretches: [], state: { status: "off", dueAt: null, lateBy: 0, workedMin: 0 } };

const withoutPlace = (m: Mark): Mark => ({ ...m, place: null, distanceM: null });

/**
 * Everyone who belongs to a studio today: its artists, anyone filling in there, and the front desk.
 * Where people were when they tapped is for the owner (`showPlaces`), not for their colleagues.
 */
export async function getTeamToday(locationId: string, options: { showPlaces: boolean }, now = new Date()): Promise<TeamMemberToday[]> {
  const { date } = clockDay(now);
  const day = istDayRange(date);
  const [people, days] = await Promise.all([
    sql<{ kind: PersonKind; id: string; name: string; next: Date | null }[]>`
      select 'artist' as kind, st.id, st.name, st.sort_order,
             (select min(b.starts_at) from bookings b where b.staff_id = st.id and b.status = 'confirmed' and b.starts_at >= ${now} and b.starts_at < ${day.end}) as next
      from staff st
      where (st.active and staff_works_at(st.id, ${locationId}))
         or exists (select 1 from attendance a where a.staff_id = st.id and a.date = ${date} and a.location_id = ${locationId})
      union all
      select 'desk', u.id, u.name, 100000, null from users u
      where (u.role = 'receptionist' and u.active and (u.location_id is null or u.location_id = ${locationId}))
         or exists (select 1 from attendance a where a.user_id = u.id and a.date = ${date} and a.location_id = ${locationId})
      order by sort_order, name`,
    loadDays(date, date, now),
  ]);
  return people
    .map((p) => {
      const day = days.get(p.id)?.[0] ?? OFF_DAY;
      const stretches = options.showPlaces ? day.stretches : day.stretches.map((s) => ({ ...s, in: withoutPlace(s.in), out: s.out && withoutPlace(s.out) }));
      return { person: { kind: p.kind, id: p.id }, name: p.name, day: { ...day, stretches }, nextBookingAt: p.next?.toISOString() ?? null };
    })
    .sort((a, b) => ORDER.indexOf(a.day.state.status) - ORDER.indexOf(b.day.state.status));
}

/* ---------- The month (owner, and each artist's own) ---------- */

const awayTaps = (day: AttendanceDay) => day.stretches.flatMap((s) => [s.in, s.out]).filter((m) => m?.place === "away").length;
const summaryOf = (days: AttendanceDay[]): MonthSummary => summarise(days.map((d) => ({ shift: d.shift, state: d.state, away: awayTaps(d) })));

export type PersonMonth = { person: PersonRef; key: string; name: string; summary: MonthSummary };

/** One line per person, for salaries: everyone on the team now, and anyone else who worked or was due. */
export async function getMonth(month: MonthKey, now = new Date()): Promise<PersonMonth[]> {
  await recordRota(now);
  const { from, to } = monthRange(month);
  const days = await loadDays(from, to, now);
  const seen = [...days.keys()];
  const people = await sql<{ kind: PersonKind; id: string; name: string }[]>`
    select 'artist' as kind, id, name, sort_order from staff where active or id = any(${seen}::uuid[])
    union all
    select 'desk', id, name, 100000 from users where (role = 'receptionist' and active) or id = any(${seen}::uuid[])
    order by sort_order, name`;
  return people.map(({ kind, id, name }) => ({ person: { kind, id }, key: personKey({ kind, id }), name, summary: summaryOf(days.get(id) ?? []) }));
}

/** One person's month, day by day. */
export async function getPersonMonth(person: PersonRef, month: MonthKey, now = new Date()): Promise<{ name: string; summary: MonthSummary; days: AttendanceDay[] }> {
  await recordRota(now);
  const { from, to } = monthRange(month);
  const [[row], days] = await Promise.all([
    person.kind === "artist" ? sql<{ name: string }[]>`select name from staff where id = ${person.id}` : sql<{ name: string }[]>`select name from users where id = ${person.id}`,
    loadDays(from, to, now, person.id),
  ]);
  if (!row) throw notFound("Person");
  const mine = days.get(person.id) ?? [];
  return { name: row.name, summary: summaryOf(mine), days: mine };
}
