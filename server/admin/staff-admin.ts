import "server-only";
import { sql } from "@/lib/db";
import type { BookingStatus } from "@/lib/booking-status";
import { addDays, istDayRange, istToday, minutesToTime, timeToMinutes, toIst, type DateKey } from "@/lib/time";
import { deleteUpload } from "../uploads";
import { AdminError, notFound, refreshPublic, slugify } from "./http";
import { leaveRange, outsideShifts, validateShifts, type LeaveInput, type ShiftInput } from "./rules";

/** Staff (artists): profile, skills, weekly shifts, leave. */

export type StaffListItem = {
  id: string;
  name: string;
  specialties: string | null;
  photoPath: string | null;
  /** Bookable online. */
  active: boolean;
  /** Shown in the website's team section. */
  showOnWebsite: boolean;
  skillCount: number;
  workDays: number[];
  /** Studios they have shifts at. */
  locationIds: string[];
  shifts: StaffDetail["shifts"];
  sortOrder: number;
};

export type Clash = { id: string; code: string; customer: string; startsAt: string; endsAt: string };

export type StaffDetail = {
  id: string;
  name: string;
  bio: string | null;
  specialties: string | null;
  photoPath: string | null;
  active: boolean;
  showOnWebsite: boolean;
  sortOrder: number;
  serviceIds: string[];
  shifts: { weekday: number; start: string; end: string; locationId: string }[];
  leave: { id: string; startsAt: string; endsAt: string; reason: string | null }[];
  upcomingBookings: number;
  /** Today and the next 6 days (IST): what's booked, for the "Next 7 days" strip. */
  week: { date: DateKey; bookings: number; bookedMinutes: number }[];
  /** The next few bookings that haven't finished yet. */
  nextBookings: { id: string; code: string; status: BookingStatus; date: DateKey; startMin: number; endMin: number; customer: string; services: string }[];
};

const WEEK_DAYS = 7;
const NEXT_BOOKINGS = 5;

/** `locationId`: only artists with shifts at that studio (a front desk login kept to one). */
export async function listStaffAdmin(locationId: string | null = null): Promise<StaffListItem[]> {
  const rows = await sql<
    { id: string; name: string; specialties: string | null; photo_path: string | null; active: boolean; show_on_website: boolean; sort_order: number; skill_count: number; shifts: StaffDetail["shifts"] | null }[]
  >`
    select st.id, st.name, st.specialties, st.photo_path, st.active, st.show_on_website, st.sort_order,
           (select count(*)::int from staff_services ss where ss.staff_id = st.id) as skill_count,
           (select json_agg(json_build_object('weekday', sh.weekday, 'start', to_char(sh.starts_at, 'HH24:MI'), 'end', to_char(sh.ends_at, 'HH24:MI'), 'locationId', sh.location_id)
                            order by sh.weekday, sh.starts_at)
            from staff_shifts sh where sh.staff_id = st.id) as shifts
    from staff st
    ${locationId ? sql`where exists (select 1 from staff_shifts sh where sh.staff_id = st.id and sh.location_id = ${locationId})` : sql``}
    order by st.active desc, st.sort_order, st.name`;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    specialties: r.specialties,
    photoPath: r.photo_path,
    active: r.active,
    showOnWebsite: r.show_on_website,
    skillCount: r.skill_count,
    workDays: [...new Set((r.shifts ?? []).map((s) => s.weekday))],
    locationIds: [...new Set((r.shifts ?? []).map((s) => s.locationId))],
    shifts: r.shifts ?? [],
    sortOrder: r.sort_order,
  }));
}

export async function getStaffDetail(id: string, now = new Date()): Promise<StaffDetail | null> {
  const [staff] = await sql<{ id: string; name: string; bio: string | null; specialties: string | null; photo_path: string | null; active: boolean; show_on_website: boolean; sort_order: number }[]>`
    select id, name, bio, specialties, photo_path, active, show_on_website, sort_order from staff where id = ${id}`;
  if (!staff) return null;
  const today = istToday(now);
  const days = Array.from({ length: WEEK_DAYS }, (_, i) => addDays(today, i));
  const from = istDayRange(today).start;
  const to = istDayRange(days[WEEK_DAYS - 1]).end;
  const [skills, shifts, leave, [{ upcoming }], weekRows, next] = await Promise.all([
    sql<{ service_id: string }[]>`select service_id from staff_services where staff_id = ${id}`,
    sql<{ weekday: number; starts_at: string; ends_at: string; location_id: string }[]>`
      select weekday, starts_at, ends_at, location_id from staff_shifts where staff_id = ${id} order by weekday, starts_at`,
    sql<{ id: string; starts_at: Date; ends_at: Date; reason: string | null }[]>`
      select id, starts_at, ends_at, reason from staff_leave
      where staff_id = ${id} and status = 'approved' and ends_at > now() order by starts_at`,
    sql<{ upcoming: number }[]>`
      select count(*)::int as upcoming from bookings
      where staff_id = ${id} and status in ('pending', 'confirmed') and starts_at > now()`,
    // Lapsed holds and cancellations don't take up time.
    sql<{ starts_at: Date; minutes: number }[]>`
      select starts_at, (extract(epoch from ends_at - starts_at) / 60)::int as minutes from bookings
      where staff_id = ${id} and starts_at >= ${from} and starts_at < ${to}
        and (status in ('confirmed', 'completed', 'no_show') or (status = 'pending' and hold_expires_at > now()))`,
    sql<{ id: string; code: string; status: BookingStatus; starts_at: Date; ends_at: Date; customer: string; services: string | null }[]>`
      select b.id, b.code, b.status, b.starts_at, b.ends_at, c.name as customer,
             (select string_agg(i.name_snapshot, ', ' order by i.position) from booking_items i where i.booking_id = b.id) as services
      from bookings b join customers c on c.id = b.customer_id
      where b.staff_id = ${id} and b.ends_at > ${now}
        and (b.status = 'confirmed' or (b.status = 'pending' and b.hold_expires_at > now()))
      order by b.starts_at limit ${NEXT_BOOKINGS}`,
  ]);
  const byDay = new Map<DateKey, { bookings: number; bookedMinutes: number }>();
  for (const r of weekRows) {
    const day = toIst(r.starts_at).date;
    const d = byDay.get(day) ?? { bookings: 0, bookedMinutes: 0 };
    byDay.set(day, { bookings: d.bookings + 1, bookedMinutes: d.bookedMinutes + r.minutes });
  }
  return {
    id: staff.id,
    name: staff.name,
    bio: staff.bio,
    specialties: staff.specialties,
    photoPath: staff.photo_path,
    active: staff.active,
    showOnWebsite: staff.show_on_website,
    sortOrder: staff.sort_order,
    serviceIds: skills.map((s) => s.service_id),
    shifts: shifts.map((s) => ({
      weekday: s.weekday,
      start: minutesToTime(timeToMinutes(s.starts_at)),
      end: minutesToTime(timeToMinutes(s.ends_at)),
      locationId: s.location_id,
    })),
    leave: leave.map((l) => ({ id: l.id, startsAt: l.starts_at.toISOString(), endsAt: l.ends_at.toISOString(), reason: l.reason })),
    upcomingBookings: upcoming,
    week: days.map((date) => ({ date, ...(byDay.get(date) ?? { bookings: 0, bookedMinutes: 0 }) })),
    nextBookings: next.map((b) => {
      const start = toIst(b.starts_at);
      const end = toIst(b.ends_at);
      return {
        id: b.id,
        code: b.code,
        status: b.status,
        date: start.date,
        startMin: start.minutes,
        endMin: end.date === start.date ? end.minutes : 1440,
        customer: b.customer,
        services: b.services ?? "",
      };
    }),
  };
}

/** A slug not yet used in `table`, derived from `name`. Table names are hard-coded by callers. */
export async function uniqueSlug(table: "staff" | "services" | "service_categories" | "locations", name: string, exceptId?: string) {
  const base = slugify(name);
  const taken = await sql<{ slug: string }[]>`
    select slug from ${sql(table)} where (slug = ${base} or slug like ${`${base}-%`})
    ${exceptId ? sql`and id <> ${exceptId}` : sql``}`;
  const used = new Set(taken.map((t) => t.slug));
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
}

export async function createStaff(input: { name: string; specialties?: string; bio?: string }): Promise<{ id: string }> {
  const slug = await uniqueSlug("staff", input.name);
  const [row] = await sql<{ id: string }[]>`
    insert into staff (name, slug, specialties, bio, sort_order)
    values (${input.name}, ${slug}, ${input.specialties || null}, ${input.bio || null},
            (select coalesce(max(sort_order), 0) + 1 from staff))
    returning id`;
  refreshPublic("catalog");
  return row;
}

export async function updateStaffProfile(
  id: string,
  input: { name?: string; specialties?: string | null; bio?: string | null; photoPath?: string | null; active?: boolean; showOnWebsite?: boolean; sortOrder?: number },
) {
  const [current] = await sql<{ photo_path: string | null; name: string }[]>`select photo_path, name from staff where id = ${id}`;
  if (!current) throw notFound("Artist");
  const slug = input.name && input.name !== current.name ? await uniqueSlug("staff", input.name, id) : undefined;

  await sql`
    update staff set
      name = coalesce(${input.name ?? null}, name),
      slug = coalesce(${slug ?? null}, slug),
      specialties = ${input.specialties === undefined ? sql`specialties` : input.specialties || null},
      bio = ${input.bio === undefined ? sql`bio` : input.bio || null},
      photo_path = ${input.photoPath === undefined ? sql`photo_path` : input.photoPath},
      active = coalesce(${input.active ?? null}, active),
      show_on_website = coalesce(${input.showOnWebsite ?? null}, show_on_website),
      sort_order = coalesce(${input.sortOrder ?? null}, sort_order)
    where id = ${id}`;
  if (input.photoPath !== undefined && current.photo_path !== input.photoPath) await deleteUpload(current.photo_path);
  refreshPublic("catalog");
}

export async function setStaffSkills(id: string, serviceIds: string[]) {
  await sql.begin(async (tx) => {
    const [exists] = await tx`select 1 from staff where id = ${id}`;
    if (!exists) throw notFound("Artist");
    await tx`delete from staff_services where staff_id = ${id}`;
    if (serviceIds.length) {
      await tx`insert into staff_services ${tx(serviceIds.map((service_id) => ({ staff_id: id, service_id })))}`;
    }
  });
  refreshPublic("catalog");
}

/** Upcoming bookings for an artist with their IST weekday/minutes. */
async function upcomingBookings(staffId: string) {
  const rows = await sql<{ id: string; code: string; customer: string; location_id: string; starts_at: Date; ends_at: Date }[]>`
    select b.id, b.location_id, b.code, c.name as customer, b.starts_at, b.ends_at
    from bookings b join customers c on c.id = b.customer_id
    where b.staff_id = ${staffId} and b.status in ('pending', 'confirmed') and b.starts_at > now()
    order by b.starts_at`;
  return rows.map((r) => {
    const start = toIst(r.starts_at);
    const end = toIst(r.ends_at);
    return {
      id: r.id,
      code: r.code,
      customer: r.customer,
      locationId: r.location_id,
      startsAt: r.starts_at.toISOString(),
      endsAt: r.ends_at.toISOString(),
      weekday: start.weekday,
      startMin: start.minutes,
      endMin: end.date === start.date ? end.minutes : 1440,
    };
  });
}

const toClash = (b: { id: string; code: string; customer: string; startsAt: string; endsAt: string }): Clash => ({
  id: b.id,
  code: b.code,
  customer: b.customer,
  startsAt: b.startsAt,
  endsAt: b.endsAt,
});

/**
 * Replaces the weekly schedule (each shift is at one studio). If upcoming bookings would fall outside the new hours, nothing is
 * saved unless `force` is set: the caller shows the clashes first.
 */
export async function setStaffShifts(id: string, input: ShiftInput[], force: boolean): Promise<{ clashes: Clash[]; saved: boolean }> {
  const result = validateShifts(input);
  if ("error" in result) throw new AdminError(400, "invalid_shifts", result.error);
  const studios = [...new Set(result.shifts.map((s) => s.locationId))];
  const known = studios.length ? await sql`select id from locations where id in ${sql(studios)}` : [];
  if (known.length !== studios.length) throw new AdminError(400, "invalid_shifts", "Choose a studio for each shift.");

  const clashes = outsideShifts(await upcomingBookings(id), result.shifts).map(toClash);
  if (clashes.length && !force) return { clashes, saved: false };

  await sql.begin(async (tx) => {
    const [exists] = await tx`select 1 from staff where id = ${id}`;
    if (!exists) throw notFound("Artist");
    await tx`delete from staff_shifts where staff_id = ${id}`;
    if (result.shifts.length) {
      await tx`insert into staff_shifts ${tx(
        result.shifts.map((s) => ({ staff_id: id, location_id: s.locationId, weekday: s.weekday, starts_at: minutesToTime(s.start), ends_at: minutesToTime(s.end) })),
      )}`;
    }
  });
  refreshPublic("catalog");
  return { clashes, saved: true };
}

/** Adds approved leave. Clashing bookings are returned for confirmation unless `force` is set. */
export async function addLeave(
  staffId: string,
  input: LeaveInput & { reason?: string },
  force: boolean,
): Promise<{ clashes: Clash[]; saved: boolean }> {
  const range = leaveRange(input);
  if ("error" in range) throw new AdminError(400, "invalid_leave", range.error);

  const clashes = (await upcomingBookings(staffId))
    .filter((b) => new Date(b.startsAt) < range.end && new Date(b.endsAt) > range.start)
    .map(toClash);
  if (clashes.length && !force) return { clashes, saved: false };

  const [exists] = await sql`select 1 from staff where id = ${staffId}`;
  if (!exists) throw notFound("Artist");
  await sql`
    insert into staff_leave (staff_id, starts_at, ends_at, reason, status)
    values (${staffId}, ${range.start}, ${range.end}, ${input.reason?.trim() || null}, 'approved')`;
  return { clashes, saved: true };
}

export async function deleteLeave(leaveId: string) {
  const [row] = await sql`delete from staff_leave where id = ${leaveId} returning id`;
  if (!row) throw notFound("Leave");
}

/* ---------- Leave requests from technicians (staff portal) ---------- */

export type LeaveRequest = {
  id: string;
  staffId: string;
  staffName: string;
  startsAt: string;
  endsAt: string;
  reason: string | null;
  requestedAt: string;
  /** Upcoming bookings the leave would overlap, so the front desk sees the cost before approving. */
  clashCount: number;
};

/** Unanswered requests that haven't already passed, oldest first. */
export async function listLeaveRequests(locationId: string | null = null): Promise<LeaveRequest[]> {
  return sql<LeaveRequest[]>`
    select l.id, l.staff_id as "staffId", st.name as "staffName", to_json(l.starts_at) #>> '{}' as "startsAt",
           to_json(l.ends_at) #>> '{}' as "endsAt", l.reason, to_json(l.created_at) #>> '{}' as "requestedAt",
           (select count(*)::int from bookings b
            where b.staff_id = l.staff_id and b.status in ('pending', 'confirmed') and b.starts_at > now()
              and b.starts_at < l.ends_at and b.ends_at > l.starts_at) as "clashCount"
    from staff_leave l join staff st on st.id = l.staff_id
    where l.status = 'requested' and l.ends_at > now()
      ${locationId ? sql`and exists (select 1 from staff_shifts sh where sh.staff_id = l.staff_id and sh.location_id = ${locationId})` : sql``}
    order by l.created_at`;
}

/**
 * Approves or declines a technician's request. Approving leave that overlaps bookings returns the
 * clashes first (like adding leave directly); the UI resends with `force`.
 */
export async function decideLeave(
  leaveId: string,
  decision: { approve: boolean; note?: string | null; force: boolean },
  userId: string,
): Promise<{ clashes: Clash[]; saved: boolean }> {
  const [leave] = await sql<{ staff_id: string; starts_at: Date; ends_at: Date; status: string }[]>`
    select staff_id, starts_at, ends_at, status from staff_leave where id = ${leaveId}`;
  if (!leave) throw notFound("Leave request");
  if (leave.status !== "requested") throw new AdminError(409, "already_decided", "This request was already answered.");

  let clashes: Clash[] = [];
  if (decision.approve) {
    clashes = (await upcomingBookings(leave.staff_id))
      .filter((b) => new Date(b.startsAt) < leave.ends_at && new Date(b.endsAt) > leave.starts_at)
      .map(toClash);
    if (clashes.length && !decision.force) return { clashes, saved: false };
  }

  const [updated] = await sql`
    update staff_leave set
      status = ${decision.approve ? "approved" : "rejected"},
      decided_by = ${userId},
      decided_at = now(),
      decision_note = ${decision.note?.trim() || null}
    where id = ${leaveId} and status = 'requested'
    returning id`;
  // Withdrawn or answered by someone else in the meantime.
  if (!updated) throw new AdminError(409, "already_decided", "This request was just withdrawn or answered. Refresh to see it.");
  return { clashes, saved: true };
}
