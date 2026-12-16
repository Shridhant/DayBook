import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import type { RazorpayPayment } from "@/lib/razorpay";
import { addDays, formatTime, fromIst, istToday, timeToMinutes, weekdayOf } from "@/lib/time";
import type { AdminUser } from "@/server/admin/auth";
import { createAdminBooking, getDaySchedule, getScheduleVersion, moveBookingByAdmin } from "@/server/admin/bookings";
import { assertArtistAccess, createLocation, listLocations, setLocationActive, setOnlinePause, setStudioTravelMin } from "@/server/admin/locations";
import { getStaffDetail, setStaffDayHours, setStaffOnline, setStaffShifts } from "@/server/admin/staff-admin";
import { getAvailability } from "@/server/availability-query";
import { insertBooking } from "@/server/booking-insert";
import { createHold } from "@/server/holds";
import { recordPayment } from "@/server/payments";
import { getReport } from "@/server/reports";
import { getStaffDay } from "@/server/staff-portal";
import { cleanupBookingEvents, MAIN_STUDIO, testSql } from "../helpers/test-db";

/**
 * Pausing online bookings, "bookable online" per studio, one date's own hours and travel time, with
 * two studios, against the TEST database. Uses today+6 (its own weekday) and the same day next week.
 */

const DATE = addDays(istToday(), 6);
const NEXT_WEEK = addDays(DATE, 7);
const OFF_DAY = addDays(DATE, 1); // the studios are open, but nobody usually works
const WEEKDAY = weekdayOf(DATE);
const tag = `sd${Date.now().toString(36)}`;
const PHONES = ["8300000081", "8300000082", "8300000083", "8300000084"];
const ids: Record<string, string> = {};

const free = (locationId: string, over: Partial<Parameters<typeof getAvailability>[0]> = {}) =>
  getAvailability({ locationId, date: DATE, serviceIds: [ids.gel], staffId: ids.a, ...over });
const times = async (...args: Parameters<typeof free>) => (await free(...args)).slots.map((s) => formatTime(s.minutes));

const book = (locationId: string, time: string, phone: string, date = DATE) =>
  createAdminBooking({
    locationId,
    serviceIds: [ids.gel],
    staffId: ids.a,
    date,
    startMinutes: timeToMinutes(time),
    customer: { name: "Studio Days", phone },
    source: "phone",
    createdByUserId: ids.user,
  });

const hold = (locationId: string, phone: string) =>
  createHold({ locationId, serviceIds: [ids.gel], date: DATE, startMinutes: timeToMinutes("12:00"), customer: { name: "Online", phone } });

beforeAll(async () => {
  for (const weekday of [WEEKDAY, weekdayOf(OFF_DAY)]) {
    await testSql`insert into opening_hours (location_id, weekday, opens_at, closes_at) values (${MAIN_STUDIO}, ${weekday}, '11:00', '20:00')
                  on conflict (location_id, weekday) do update set opens_at = '11:00', closes_at = '20:00'`;
  }
  ids.north = (
    await createLocation({ name: `${tag} North`, address: null, phone: null, whatsapp: null, mapsUrl: null, gstin: null, billingAddress: null, invoicePrefix: "SDN", cashFloatPaise: null })
  ).id;
  const [cat] = await testSql`insert into service_categories (name, slug) values ('SD', ${`${tag}-cat`}) returning id`;
  const [gel] = await testSql`insert into services (category_id, name, slug, price_paise, duration_min)
                              values (${cat.id}, 'Gel', ${`${tag}-gel`}, 100000, 60) returning id`;
  const [a] = await testSql`insert into staff (name, slug, sort_order) values ('Both Places', ${`${tag}-a`}, 1) returning id`;
  const [b] = await testSql`insert into staff (name, slug, sort_order) values ('Main Only', ${`${tag}-b`}, 2) returning id`;
  const [u] = await testSql`insert into users (name, email, role) values ('Desk', ${`${tag}@daybook.test`}, 'owner') returning id`;
  Object.assign(ids, { cat: cat.id, gel: gel.id, a: a.id, b: b.id, user: u.id });
  await testSql`insert into staff_services (staff_id, service_id) values (${a.id}, ${gel.id}), (${b.id}, ${gel.id})`;
  // Both studios on paper all day, so only bookings decide where they can be.
  await testSql`insert into staff_shifts (staff_id, location_id, weekday, starts_at, ends_at)
                values (${a.id}, ${MAIN_STUDIO}, ${WEEKDAY}, '11:00', '15:00'), (${a.id}, ${ids.north}, ${WEEKDAY}, '15:00', '20:00'),
                       (${b.id}, ${MAIN_STUDIO}, ${WEEKDAY}, '11:00', '20:00')`;
  await setLocationActive(ids.north, true);
});

async function clearBookings() {
  const rows = await testSql<{ id: string }[]>`select id from bookings where staff_id in ${testSql([ids.a, ids.b])}`;
  await cleanupBookingEvents(rows.map((r) => r.id));
  await testSql`delete from payments where booking_id in (select id from bookings where staff_id in ${testSql([ids.a, ids.b])})`;
  await testSql`delete from bookings where staff_id in ${testSql([ids.a, ids.b])}`;
}

beforeEach(async () => {
  await clearBookings();
  await testSql`delete from staff_day_hours where staff_id in ${testSql([ids.a, ids.b])}`;
  await testSql`delete from staff_online_off where staff_id in ${testSql([ids.a, ids.b])}`;
  await setOnlinePause(null, { mode: "off" });
  await setStudioTravelMin(30);
});

afterAll(async () => {
  await clearBookings();
  await setOnlinePause(null, { mode: "off" });
  await setStudioTravelMin(30);
  await testSql`delete from customers where phone in ${testSql(PHONES)}`;
  await testSql`delete from staff where id in ${testSql([ids.a, ids.b])}`;
  await testSql`delete from services where category_id = ${ids.cat}`;
  await testSql`delete from service_categories where id = ${ids.cat}`;
  await testSql`delete from users where id = ${ids.user}`;
  await testSql`delete from opening_hours where weekday in ${testSql([WEEKDAY, weekdayOf(OFF_DAY)])}`;
  await testSql`delete from locations where id = ${ids.north}`;
  await Promise.all([testSql.end(), sql.end()]);
});

describe("pausing online bookings", () => {
  it("stops customers at that studio only, up to the last paused day, and never the front desk", async () => {
    await setOnlinePause(MAIN_STUDIO, { mode: "until", date: DATE });
    expect((await free(MAIN_STUDIO)).closedReason).toBe("paused");
    expect((await free(MAIN_STUDIO, { date: NEXT_WEEK })).closedReason).toBeNull();
    expect((await free(ids.north)).closedReason).toBeNull();
    expect(await times(MAIN_STUDIO, { forAdmin: true })).toContain("11:00 am");
    await expect(hold(MAIN_STUDIO, PHONES[0])).rejects.toMatchObject({ code: "slot_unavailable", message: expect.stringContaining("paused") });
    await expect(book(MAIN_STUDIO, "12:00", PHONES[0])).resolves.toMatchObject({ status: "confirmed" });
  });

  it("can stop every studio until someone turns it back on", async () => {
    await setOnlinePause(null, { mode: "open" });
    expect((await free(MAIN_STUDIO, { date: NEXT_WEEK })).closedReason).toBe("paused");
    expect((await free(ids.north)).closedReason).toBe("paused");
    await setOnlinePause(ids.north, { mode: "off" });
    expect((await free(ids.north)).closedReason).toBeNull();
    expect((await free(MAIN_STUDIO)).closedReason).toBe("paused");
  });

  it("refuses a last day that has passed, and forgets a pause once it's over", async () => {
    await expect(setOnlinePause(MAIN_STUDIO, { mode: "until", date: addDays(istToday(), -1) })).rejects.toMatchObject({ code: "invalid_date" });
    await testSql`update locations set online_paused = true, online_paused_until = ${addDays(istToday(), -1)} where id = ${MAIN_STUDIO}`;
    expect((await listLocations()).find((l) => l.id === MAIN_STUDIO)?.pause).toBeNull();
    expect((await free(MAIN_STUDIO)).closedReason).toBeNull();
  });

  it("shows on open calendars", async () => {
    const before = await getScheduleVersion(DATE, MAIN_STUDIO);
    await setOnlinePause(MAIN_STUDIO, { mode: "today" });
    expect(await getScheduleVersion(DATE, MAIN_STUDIO)).not.toBe(before);
  });
});

describe("bookable online, per studio", () => {
  it("hides an artist from customers at that studio, not from the front desk or the other studio", async () => {
    await setStaffOnline(ids.a, MAIN_STUDIO, false);
    await expect(free(MAIN_STUDIO)).rejects.toMatchObject({ code: "unknown_staff" });
    const anyone = await free(MAIN_STUDIO, { staffId: undefined });
    expect(new Set(anyone.slots.flatMap((s) => s.staffIds))).toEqual(new Set([ids.b]));
    expect((await hold(MAIN_STUDIO, PHONES[0])).staff.id).toBe(ids.b);
    expect(await times(ids.north)).toContain("4:00 pm");
    await expect(book(MAIN_STUDIO, "12:00", PHONES[1])).resolves.toMatchObject({ staffId: ids.a });
    expect((await getStaffDetail(ids.a))?.onlineOffAt).toEqual([MAIN_STUDIO]);

    await setStaffOnline(ids.a, MAIN_STUDIO, true);
    expect(await times(MAIN_STUDIO)).toContain("1:00 pm");
  });
});

describe("one date's own hours", () => {
  const at = (locationId: string, start: string, end: string) => ({ locationId, start, end });

  it("replaces the usual week on that date only, everywhere it shows", async () => {
    const version = await getScheduleVersion(DATE, ids.north);
    await setStaffDayHours(ids.a, { date: DATE, shifts: [at(ids.north, "12:00", "14:00")] }, false);
    expect(await times(MAIN_STUDIO)).toEqual([]);
    expect(await times(ids.north)).toEqual(["12:00 pm", "12:15 pm", "12:30 pm", "12:45 pm", "1:00 pm"]);
    expect(await times(MAIN_STUDIO, { date: NEXT_WEEK })).toContain("11:00 am");

    const schedule = await getDaySchedule(DATE, ids.north);
    expect(schedule.staff.find((s) => s.id === ids.a)).toMatchObject({ shifts: [{ start: 720, end: 840 }], elsewhere: null });
    expect(schedule.version).not.toBe(version);
    expect((await getStaffDay(ids.a, DATE)).shifts).toMatchObject([{ start: 720, end: 840 }]);
    expect((await getStaffDetail(ids.a))?.dayHours).toEqual([{ date: DATE, shifts: [at(ids.north, "12:00", "14:00")] }]);
  });

  it("covers an extra day, and filling in at a studio they don't usually work at", async () => {
    const desk: AdminUser = { id: ids.user, name: "Desk", email: "d@daybook.test", role: "receptionist", staffId: null, locationId: ids.north };
    await expect(assertArtistAccess(desk, ids.b)).rejects.toMatchObject({ status: 404 });
    await setStaffDayHours(ids.b, { date: OFF_DAY, shifts: [at(ids.north, "11:00", "13:00")] }, false);
    expect(await times(ids.north, { staffId: ids.b, date: OFF_DAY })).toContain("12:00 pm");
    const column = (await getDaySchedule(OFF_DAY, ids.north)).staff.find((s) => s.id === ids.b);
    expect(column?.shifts).toEqual([{ start: 660, end: 780 }]);
    await expect(assertArtistAccess(desk, ids.b)).resolves.toBeUndefined();
  });

  it("warns about bookings it would strand, and again when it's undone", async () => {
    const usual = await book(MAIN_STUDIO, "12:00", PHONES[0]);
    const change = { date: DATE, shifts: [at(ids.north, "15:00", "20:00")] };
    expect(await setStaffDayHours(ids.a, change, false)).toMatchObject({ saved: false, clashes: [{ id: usual.id }] });
    expect(await times(MAIN_STUDIO)).toContain("1:00 pm"); // nothing saved
    expect(await setStaffDayHours(ids.a, change, true)).toMatchObject({ saved: true });

    await setStaffDayHours(ids.a, { date: OFF_DAY, shifts: [at(MAIN_STUDIO, "11:00", "20:00")] }, false);
    const extra = await book(MAIN_STUDIO, "12:00", PHONES[1], OFF_DAY);
    expect(await setStaffDayHours(ids.a, { date: OFF_DAY, shifts: null }, false)).toMatchObject({ saved: false, clashes: [{ id: extra.id }] });
    expect(await setStaffDayHours(ids.a, { date: DATE, shifts: null }, false)).toMatchObject({ saved: true });
    expect((await getStaffDetail(ids.a))?.dayHours.map((d) => d.date)).toEqual([OFF_DAY]);
  });

  it("isn't touched by a change to the usual week", async () => {
    await setStaffDayHours(ids.a, { date: DATE, shifts: [at(MAIN_STUDIO, "11:00", "14:00")] }, false);
    await book(MAIN_STUDIO, "12:00", PHONES[0]);
    const usual = (await getStaffDetail(ids.a))!.shifts;
    const onlyNorth = [{ locationId: ids.north, weekday: WEEKDAY, start: "15:00", end: "20:00" }];
    expect(await setStaffShifts(ids.a, onlyNorth, false)).toMatchObject({ saved: true, clashes: [] });
    expect(await times(MAIN_STUDIO)).toContain("1:00 pm");
    await setStaffShifts(ids.a, usual, true);
  });

  it("lets a front desk kept to one studio change only that studio's hours", async () => {
    await expect(setStaffDayHours(ids.a, { date: DATE, shifts: [at(MAIN_STUDIO, "11:00", "12:00")] }, false, ids.north)).rejects.toMatchObject({ status: 403 });
    await setStaffDayHours(ids.a, { date: DATE, shifts: [at(ids.north, "16:00", "18:00")] }, false, ids.north);
    expect((await getStaffDetail(ids.a))?.dayHours[0].shifts).toEqual([at(MAIN_STUDIO, "11:00", "15:00"), at(ids.north, "16:00", "18:00")]);
    await setStaffDayHours(ids.a, { date: DATE, shifts: null }, false, ids.north);

    await setStaffDayHours(ids.a, { date: DATE, shifts: [at(MAIN_STUDIO, "12:00", "15:00")] }, false);
    await expect(setStaffDayHours(ids.a, { date: DATE, shifts: null }, false, ids.north)).rejects.toMatchObject({ status: 403 });
  });

  it("refuses past dates and overlapping hours", async () => {
    await expect(setStaffDayHours(ids.a, { date: addDays(istToday(), -1), shifts: [] }, false)).rejects.toMatchObject({ code: "invalid_date" });
    await expect(
      setStaffDayHours(ids.a, { date: DATE, shifts: [at(MAIN_STUDIO, "11:00", "15:00"), at(ids.north, "14:00", "18:00")] }, false),
    ).rejects.toMatchObject({ code: "invalid_shifts" });
  });

  it("counts in how busy an artist was", async () => {
    const minutes = async () => {
      const report = await getReport({ from: DATE, to: DATE, staffId: ids.a, locationId: null, categoryId: null, source: null });
      return report.artists.find((s) => s.id === ids.a)?.capacityMinutes;
    };
    const usual = await minutes();
    expect(usual).toBe(540);
    await setStaffDayHours(ids.a, { date: DATE, shifts: [at(MAIN_STUDIO, "11:00", "14:00")] }, false);
    expect(await minutes()).toBe(180);
  });
});

describe("travel time between studios", () => {
  it("keeps the gap only when there's really a booking at the other studio", async () => {
    expect((await times(ids.north))[0]).toBe("3:00 pm");
    const early = await book(MAIN_STUDIO, "13:00", PHONES[0]); // ends 2:00, so 3:00 is far enough
    expect((await times(ids.north))[0]).toBe("3:00 pm");
    await moveBookingByAdmin(early.id, { date: DATE, startMinutes: timeToMinutes("14:00"), staffId: ids.a });
    expect((await times(ids.north))[0]).toBe("3:30 pm");
    expect((await times(ids.north, { forAdmin: true }))[0]).toBe("3:30 pm");
    await expect(book(ids.north, "15:15", PHONES[1])).rejects.toMatchObject({ code: "slot_unavailable" });

    await setStudioTravelMin(0);
    expect((await times(ids.north))[0]).toBe("3:00 pm");
  });

  it("also works backwards: an earlier booking can't end too close to the next studio's", async () => {
    await book(ids.north, "15:00", PHONES[0]);
    expect((await times(MAIN_STUDIO)).at(-1)).toBe("1:30 pm");
  });

  it("lets only one of two bookings made at the same moment through", async () => {
    const insert = (locationId: string, start: string, phone: string) =>
      sql.begin(async (tx) => {
        const [customer] = await tx<{ id: string }[]>`
          insert into customers (name, phone) values ('Race', ${phone}) on conflict (phone) do update set name = excluded.name returning id`;
        const startsAt = fromIst(DATE, timeToMinutes(start));
        const inserted = await insertBooking(tx, {
          locationId,
          customerId: customer.id,
          customerEmail: null,
          candidateStaffIds: [ids.a],
          startsAt,
          endsAt: new Date(startsAt.getTime() + 3_600_000),
          status: "confirmed",
          source: "phone",
          totalPaise: 100000,
          amountDueNowPaise: 0,
          holdMinutes: null,
          notes: null,
          createdByUserId: null,
          items: [{ id: ids.gel, name: "Gel", price_paise: 100000, duration_min: 60 }],
        });
        await tx`select pg_sleep(0.2)`; // the other request arrives before this one commits
        return inserted;
      });
    // 2–3 pm here and 3–4 pm there don't overlap, so only the travel check can refuse one.
    const results = await Promise.all([insert(MAIN_STUDIO, "14:00", PHONES[2]), insert(ids.north, "15:00", PHONES[3])]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("flags a late payment when the artist has since been booked too close at the other studio", async () => {
    const held = await createHold({
      locationId: MAIN_STUDIO, serviceIds: [ids.gel], staffId: ids.a, date: DATE, startMinutes: timeToMinutes("14:00"),
      customer: { name: "Late", phone: PHONES[2] },
    });
    await testSql`update bookings set status = 'expired' where id = ${held.bookingId}`;
    const orderId = `order_${tag}`;
    await testSql`insert into payments (booking_id, rzp_order_id, amount_paise, status) values (${held.bookingId}, ${orderId}, ${held.amountDueNowPaise}, 'created')`;
    await book(ids.north, "15:00", PHONES[3]);
    const paid = { id: `pay_${tag}`, order_id: orderId, amount: held.amountDueNowPaise, currency: "INR", status: "captured" } as RazorpayPayment;
    expect((await recordPayment(paid)).outcome).toBe("needs_review");
    const [row] = await testSql`select status from bookings where id = ${held.bookingId}`;
    expect(row.status).toBe("expired");
  });
});
