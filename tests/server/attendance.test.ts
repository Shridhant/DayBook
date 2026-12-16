import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { monthOf } from "@/lib/attendance";
import { addDays, fromIst, istToday, weekdayOf } from "@/lib/time";
import type { AdminUser } from "@/server/admin/auth";
import { getScheduleVersion } from "@/server/admin/bookings";
import { createLocation } from "@/server/admin/locations";
import {
  addStretch, clockFor, clockSelf, deleteStretch, editStretch, getMonth, getOwnAttendance, getPersonMonth, getTeamToday, recordRota, setStudioPin,
} from "@/server/attendance";
import { MAIN_STUDIO, testSql } from "../helpers/test-db";

/**
 * Attendance against the TEST database, with two studios. Time is passed in, so "today" is a fixed
 * day in the past month; every shift is 11:00–20:00 (15:00–20:00 at the second studio for Split).
 */

const DATE = addDays(istToday(), -20);
const WEEKDAY = weekdayOf(DATE);
const at = (hour: number, minute = 0, date = DATE) => fromIst(date, hour * 60 + minute);
const tag = `at${Date.now().toString(36)}`;
const ids: Record<string, string> = {};
const PIN = { lat: 28.5672, lng: 77.21 };
const NORTH_PIN = { lat: 28.7, lng: 77.2 };
const fixAt = (p: { lat: number; lng: number }) => ({ ...p, accuracy: 15 });

const user = (id: string, role: AdminUser["role"], over: Partial<AdminUser> = {}): AdminUser => ({ id, name: role, email: "x@daybook.test", role, staffId: null, locationId: null, ...over });
const owner = () => user(ids.owner, "owner");
const desk = (locationId: string | null = null) => user(ids.desk, "receptionist", { locationId });
const artist = (id = ids.a) => user(ids.artistLogin, "staff", { staffId: id });

beforeAll(async () => {
  ids.north = (
    await createLocation({ name: `${tag} North`, address: null, phone: null, whatsapp: null, mapsUrl: null, gstin: null, billingAddress: null, invoicePrefix: "ATN", cashFloatPaise: null })
  ).id;
  for (const [key, name] of [["a", "Asha"], ["split", "Split"], ["b", "Bela"]]) {
    const [s] = await testSql`insert into staff (name, slug) values (${name}, ${`${tag}-${key}`}) returning id`;
    ids[key] = s.id;
  }
  for (const [key, role] of [["owner", "owner"], ["desk", "receptionist"], ["desk2", "receptionist"], ["artistLogin", "staff"]]) {
    const [u] = await testSql`insert into users (name, email, role, staff_id) values (${key}, ${`${tag}-${key}@daybook.test`}, ${role}, ${role === "staff" ? ids.a : null}) returning id`;
    ids[key] = u.id;
  }
  await testSql`insert into staff_shifts (staff_id, location_id, weekday, starts_at, ends_at)
                values (${ids.a}, ${MAIN_STUDIO}, ${WEEKDAY}, '11:00', '20:00'), (${ids.b}, ${MAIN_STUDIO}, ${WEEKDAY}, '11:00', '20:00'),
                       (${ids.split}, ${MAIN_STUDIO}, ${WEEKDAY}, '11:00', '15:00'), (${ids.split}, ${ids.north}, ${WEEKDAY}, '15:00', '20:00')`;
  await setStudioPin(MAIN_STUDIO, PIN);
  await setStudioPin(ids.north, NORTH_PIN);
});

afterEach(async () => {
  await testSql`delete from attendance`;
  await testSql`delete from attendance_rota`;
  await testSql`update settings set attendance_recorded_to = null, attendance_late_min = 10`;
});

afterAll(async () => {
  const staff = [ids.a, ids.b, ids.split];
  await testSql`delete from staff_leave where staff_id in ${testSql(staff)}`;
  await testSql`delete from staff_shifts where staff_id in ${testSql(staff)}`;
  await testSql`delete from users where id in ${testSql([ids.owner, ids.desk, ids.desk2, ids.artistLogin])}`;
  await testSql`delete from staff where id in ${testSql(staff)}`;
  await testSql`update locations set latitude = null, longitude = null where id = ${MAIN_STUDIO}`;
  await testSql`delete from locations where id = ${ids.north}`;
  await Promise.all([testSql.end(), sql.end()]);
});

const rows = () => testSql`select id, staff_id, user_id, location_id, in_via, out_via, in_place, out_place, in_distance_m, out_at from attendance order by in_at`;
const member = async (locationId: string, id: string, now: Date) => (await getTeamToday(locationId, { showPlaces: true }, now)).find((p) => p.person.id === id);

describe("clocking yourself in and out", () => {
  it("records the tap, the place and the hours, without keeping the coordinates", async () => {
    expect(await clockSelf(artist(), "in", fixAt(PIN), null, at(10, 55))).toEqual({ place: "near" });
    expect((await getOwnAttendance(artist(), at(12))).open).toMatchObject({ since: at(10, 55).toISOString() });
    await clockSelf(artist(), "out", fixAt(PIN), null, at(20, 5));
    expect(await getOwnAttendance(artist(), at(21))).toMatchObject({ open: null, workedMin: 550 });
    const columns = await testSql<{ column_name: string }[]>`select column_name from information_schema.columns where table_name = 'attendance'`;
    expect(columns.map((c) => c.column_name).filter((c) => /lat|lng|lon/.test(c))).toEqual([]);
  });

  it("flags being away but never refuses, and copes without a location", async () => {
    expect(await clockSelf(artist(), "in", fixAt({ lat: 28.62, lng: 77.21 }), null, at(11))).toEqual({ place: "away" });
    expect(await clockSelf(artist(), "out", null, null, at(20))).toEqual({ place: "off" });
    expect((await rows())[0]).toMatchObject({ in_place: "away", out_place: "off" });
  });

  it("puts someone at the studio they're really at, not only the one they're due at", async () => {
    await clockSelf(artist(ids.split), "in", fixAt(NORTH_PIN), null, at(11));
    expect((await rows())[0]).toMatchObject({ location_id: ids.north, in_place: "near" });
  });

  it("uses the shift's studio when there's no location: the second one in the afternoon", async () => {
    await clockSelf(artist(ids.split), "in", null, null, at(15, 5));
    expect((await rows())[0].location_id).toBe(ids.north);
  });

  it("survives a double tap, and allows coming back after a break", async () => {
    const taps = await Promise.allSettled([1, 2, 3].map(() => clockSelf(artist(), "in", null, null, at(11))));
    expect(taps.filter((t) => t.status === "fulfilled")).toHaveLength(1);
    expect(await rows()).toHaveLength(1);
    await clockSelf(artist(), "out", null, null, at(14));
    await expect(clockSelf(artist(), "out", null, null, at(14, 1))).rejects.toMatchObject({ code: "already_done" });
    await clockSelf(artist(), "in", null, null, at(15));
    expect(await rows()).toHaveLength(2);
  });

  it("closes a late evening after midnight, and a forgotten day doesn't block the next", async () => {
    await clockSelf(artist(), "in", null, null, at(15));
    await clockSelf(artist(), "out", null, null, at(0, 20, addDays(DATE, 1)));
    expect((await getOwnAttendance(artist(), at(0, 30, addDays(DATE, 1)))).workedMin).toBe(560);

    await clockSelf(artist(), "in", null, null, at(11, 0, addDays(DATE, 1)));
    await clockSelf(artist(), "in", null, null, at(11, 0, addDays(DATE, 2)));
    expect(await rows()).toHaveLength(3);
  });

  it("isn't for the owner", async () => {
    await expect(clockSelf(owner(), "in", null, MAIN_STUDIO, at(11))).rejects.toMatchObject({ status: 403 });
  });
});

describe("the front desk marking others", () => {
  it("marks an artist without a phone, showing who did it", async () => {
    await clockFor(desk(), { kind: "artist", id: ids.b }, "in", MAIN_STUDIO, at(11));
    const bela = await member(MAIN_STUDIO, ids.b, at(12));
    expect(bela?.day.state.status).toBe("in");
    expect(bela?.day.stretches[0].in).toMatchObject({ via: "desk", by: "desk", place: null });
  });

  it("can't mark themselves, or anyone at another studio when kept to one", async () => {
    await expect(clockFor(desk(), { kind: "desk", id: ids.desk }, "in", MAIN_STUDIO, at(11))).rejects.toMatchObject({ code: "not_allowed" });
    await expect(clockFor(desk(ids.north), { kind: "artist", id: ids.b }, "in", ids.north, at(11))).rejects.toMatchObject({ status: 404 });
    await clockFor(desk(ids.north), { kind: "artist", id: ids.split }, "in", ids.north, at(15));
    await expect(clockFor(desk(), { kind: "desk", id: ids.owner }, "in", MAIN_STUDIO, at(11))).rejects.toMatchObject({ status: 404 });
  });
});

describe("who's in today", () => {
  it("goes from expected to late, and lists the late ones first", async () => {
    expect((await member(MAIN_STUDIO, ids.b, at(11, 10)))?.day.state.status).toBe("expected");
    await clockSelf(artist(), "in", fixAt(PIN), null, at(10, 58));
    const team = await getTeamToday(MAIN_STUDIO, { showPlaces: false }, at(11, 30));
    expect(team[0].day.state).toMatchObject({ status: "missing", lateBy: 30 });
    expect(team.find((p) => p.person.id === ids.a)?.day.state).toMatchObject({ status: "in", lateBy: 0 });
    // Colleagues aren't told where someone was.
    expect(team.find((p) => p.person.id === ids.a)?.day.stretches[0].in.place).toBeNull();
    expect(team.find((p) => p.person.id === ids.desk)?.day.state.status).toBe("off");
  });

  it("leaves out artists of the other studio, and expects nobody when the studio is closed", async () => {
    expect(await member(ids.north, ids.b, at(11))).toBeUndefined();
    await testSql`insert into salon_closures (date, reason) values (${DATE}, ${tag})`;
    expect((await member(MAIN_STUDIO, ids.b, at(12)))?.day.state.status).toBe("off");
    await testSql`delete from salon_closures where reason = ${tag}`;
  });

  it("updates the live calendar when someone clocks in", async () => {
    const today = istToday();
    const before = await getScheduleVersion(today, MAIN_STUDIO);
    await testSql`insert into attendance (staff_id, date, location_id, in_at, in_via) values (${ids.a}, ${today}, ${MAIN_STUDIO}, now(), 'self')`;
    expect(await getScheduleVersion(today, MAIN_STUDIO)).not.toBe(before);
  });
});

describe("corrections by the owner", () => {
  it("marks only the time that changed, and keeps the other tap", async () => {
    await clockSelf(artist(), "in", fixAt(PIN), null, at(11, 40));
    await clockSelf(artist(), "out", fixAt(PIN), null, at(20));
    const [{ id }] = await rows();
    await editStretch(owner(), id, { in: 660, out: 1200 }, at(21));
    expect((await rows())[0]).toMatchObject({ in_via: "owner", in_place: null, out_via: "self", out_place: "near" });
    const { days } = await getPersonMonth({ kind: "artist", id: ids.a }, monthOf(DATE), at(21));
    expect(days[0].state).toMatchObject({ lateBy: 0, workedMin: 540 });
  });

  it("fills in a forgotten clock-out, adds a missed day and removes an entry", async () => {
    await clockSelf(artist(), "in", null, null, at(11));
    const later = at(12, 0, addDays(DATE, 1));
    const [{ id }] = await rows();
    await expect(editStretch(owner(), id, { in: 660, out: null }, later)).rejects.toMatchObject({ field: "out" });
    await editStretch(owner(), id, { in: 660, out: 1200 }, later);
    expect((await rows())[0].out_via).toBe("owner");
    await addStretch(owner(), { kind: "desk", id: ids.desk }, DATE, MAIN_STUDIO, { in: 600, out: 1080 }, later);
    expect(await rows()).toHaveLength(2);
    await deleteStretch(id);
    expect(await rows()).toHaveLength(1);
  });

  it("refuses overlaps, backwards times and the future", async () => {
    await clockSelf(artist(), "in", null, null, at(11));
    await clockSelf(artist(), "out", null, null, at(15));
    const asha = { kind: "artist", id: ids.a } as const;
    const add = (input: { in: number; out: number | null }, date = DATE) => addStretch(owner(), asha, date, MAIN_STUDIO, input, at(18));
    await expect(add({ in: 840, out: 960 })).rejects.toMatchObject({ code: "overlap" });
    await expect(add({ in: 960, out: 950 })).rejects.toMatchObject({ field: "out" });
    await expect(add({ in: 960, out: 1140 })).rejects.toMatchObject({ code: "invalid_time" });
    await expect(add({ in: 600, out: 660 }, addDays(DATE, 1))).rejects.toMatchObject({ field: "date" });
    await add({ in: 900, out: 1020 });
  });
});

describe("the month", () => {
  const startUsing = () => testSql`insert into attendance (staff_id, date, location_id, in_at, out_at, in_via, out_via, created_at)
    values (${ids.a}, ${DATE}, ${MAIN_STUDIO}, ${at(11, 30)}, ${at(20)}, 'self', 'self', ${at(11, 30)})`;
  const summary = async (id: string, now: Date) => (await getMonth(monthOf(DATE), now)).find((p) => p.person.id === id)?.summary;

  it("counts late, absent and leave, and starts from the first day it was used", async () => {
    await startUsing();
    await testSql`insert into staff_leave (staff_id, starts_at, ends_at, status) values (${ids.split}, ${at(0)}, ${at(24)}, 'approved')`;
    const now = at(12, 0, addDays(DATE, 1));
    expect(await summary(ids.a, now)).toMatchObject({ scheduled: 1, worked: 1, late: 1, absent: 0, workedMin: 510 });
    expect(await summary(ids.b, now)).toMatchObject({ scheduled: 1, worked: 0, absent: 1 });
    expect(await summary(ids.split, now)).toMatchObject({ absent: 0, leave: 1 });
  });

  it("isn't rewritten when the usual week changes later", async () => {
    await startUsing();
    await recordRota(at(23)); // the day isn't over
    expect(await testSql`select 1 from attendance_rota`).toHaveLength(0);
    await Promise.all([recordRota(at(4, 5, addDays(DATE, 1))), recordRota(at(4, 5, addDays(DATE, 1)))]);
    expect(await testSql`select 1 from attendance_rota where staff_id in ${testSql([ids.a, ids.b, ids.split])}`).toHaveLength(3);

    await testSql`update staff_shifts set starts_at = '12:00' where staff_id = ${ids.a}`;
    await testSql`delete from staff_shifts where staff_id = ${ids.b}`;
    expect(await summary(ids.a, at(12, 0, addDays(DATE, 1)))).toMatchObject({ late: 1 });
    expect(await summary(ids.b, at(12, 0, addDays(DATE, 1)))).toMatchObject({ absent: 1 });
    await testSql`update staff_shifts set starts_at = '11:00' where staff_id = ${ids.a}`;
    await testSql`insert into staff_shifts (staff_id, location_id, weekday, starts_at, ends_at) values (${ids.b}, ${MAIN_STUDIO}, ${WEEKDAY}, '11:00', '20:00')`;
  });
});
