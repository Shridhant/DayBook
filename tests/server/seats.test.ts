import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { addDays, fromIst, istToday, timeToMinutes, weekdayOf } from "@/lib/time";
import type { AdminUser } from "@/server/admin/auth";
import { createAdminBooking, getDaySchedule, getScheduleVersion } from "@/server/admin/bookings";
import { createLocation } from "@/server/admin/locations";
import { buildSeats, getSeatMarks, getSeatWeek, setSeatStatus } from "@/server/seats";
import { cleanupBookingEvents, MAIN_STUDIO, testSql } from "../helpers/test-db";

/** The Seats page against the TEST database. Week figures use today+15 (its own weekday), 11:00–20:00. */

const TODAY = istToday();
const DATE = addDays(TODAY, 15);
const WEEKDAY = weekdayOf(DATE);
const tag = `se${Date.now().toString(36)}`;
const PHONE = "8300000057";
const ids: Record<string, string> = {};

const desk = (): AdminUser => ({ id: ids.user, name: "Desk", email: "x@daybook.test", role: "receptionist", staffId: null, locationId: null });

beforeAll(async () => {
  await testSql`insert into opening_hours (weekday, opens_at, closes_at) values (${WEEKDAY}, '11:00', '20:00')
                on conflict (location_id, weekday) do update set opens_at = '11:00', closes_at = '20:00'`;
  ids.north = (
    await createLocation({ name: `${tag} North`, address: null, phone: null, whatsapp: null, mapsUrl: null, gstin: null, billingAddress: null, invoicePrefix: "SEN", cashFloatPaise: null })
  ).id;
  const [cat] = await testSql`insert into service_categories (name, slug) values ('SE', ${`${tag}-cat`}) returning id`;
  const [gel] = await testSql`insert into services (category_id, name, slug, price_paise, duration_min)
                              values (${cat.id}, 'Gel', ${`${tag}-gel`}, 120000, 60) returning id`;
  const [a] = await testSql`insert into staff (name, slug) values ('Seat A', ${`${tag}-a`}) returning id`;
  const [b] = await testSql`insert into staff (name, slug) values ('Seat B', ${`${tag}-b`}) returning id`;
  const [u] = await testSql`insert into users (name, email, role) values ('Desk Seat', ${`${tag}@daybook.test`}, 'receptionist') returning id`;
  Object.assign(ids, { cat: cat.id, gel: gel.id, a: a.id, b: b.id, user: u.id });
  await testSql`insert into staff_services (staff_id, service_id) values (${a.id}, ${gel.id})`;
  await testSql`insert into staff_shifts (staff_id, location_id, weekday, starts_at, ends_at)
                values (${a.id}, ${MAIN_STUDIO}, ${WEEKDAY}, '11:00', '20:00'), (${b.id}, ${ids.north}, ${WEEKDAY}, '11:00', '20:00')`;
});

afterEach(async () => {
  await testSql`delete from seat_statuses where staff_id in ${testSql([ids.a, ids.b])}`;
});

afterAll(async () => {
  const booked = await testSql<{ id: string }[]>`select id from bookings where customer_id in (select id from customers where phone = ${PHONE})`;
  await cleanupBookingEvents(booked.map((r) => r.id));
  await testSql`delete from bookings where customer_id in (select id from customers where phone = ${PHONE})`;
  await testSql`delete from customers where phone = ${PHONE}`;
  await testSql`delete from staff_leave where staff_id in ${testSql([ids.a, ids.b])}`;
  await testSql`delete from staff where id in ${testSql([ids.a, ids.b])}`;
  await testSql`delete from services where category_id = ${ids.cat}`;
  await testSql`delete from service_categories where id = ${ids.cat}`;
  await testSql`delete from users where id = ${ids.user}`;
  await testSql`delete from locations where id = ${ids.north}`;
  await testSql`delete from opening_hours where weekday = ${WEEKDAY}`;
  await Promise.all([testSql.end(), sql.end()]);
});

describe("seat status set by hand", () => {
  it("is set for today, replaced, then cleared back to automatic", async () => {
    await setSeatStatus(desk(), { staffId: ids.a, locationId: MAIN_STUDIO, status: "break" });
    await setSeatStatus(desk(), { staffId: ids.a, locationId: MAIN_STUDIO, status: "occupied" });
    expect(await getSeatMarks(TODAY, MAIN_STUDIO)).toContainEqual({ staffId: ids.a, status: "occupied", setBy: "Desk Seat", setAt: expect.any(String) });
    expect(await getSeatMarks(addDays(TODAY, 1), MAIN_STUDIO)).not.toContainEqual(expect.objectContaining({ staffId: ids.a }));

    await setSeatStatus(desk(), { staffId: ids.a, locationId: MAIN_STUDIO, status: null });
    expect(await getSeatMarks(TODAY, MAIN_STUDIO)).not.toContainEqual(expect.objectContaining({ staffId: ids.a }));
  });

  it("belongs to the IST day it was set on", async () => {
    // 11:30 pm UTC is already the next day in India.
    const lateUtc = new Date(`${DATE}T23:30:00Z`);
    await setSeatStatus(desk(), { staffId: ids.a, locationId: MAIN_STUDIO, status: "closed" }, lateUtc);
    expect(await getSeatMarks(addDays(DATE, 1), MAIN_STUDIO)).toContainEqual(expect.objectContaining({ staffId: ids.a, status: "closed" }));
  });

  it("refuses an artist who doesn't work at that studio", async () => {
    await expect(setSeatStatus(desk(), { staffId: ids.b, locationId: MAIN_STUDIO, status: "free" })).rejects.toMatchObject({ status: 404 });
    await setSeatStatus(desk(), { staffId: ids.b, locationId: ids.north, status: "free" });
  });

  it("changes the day's fingerprint, so open Seats pages update", async () => {
    const before = await getScheduleVersion(TODAY, MAIN_STUDIO);
    await setSeatStatus(desk(), { staffId: ids.a, locationId: MAIN_STUDIO, status: "free" });
    const after = await getScheduleVersion(TODAY, MAIN_STUDIO);
    expect(after).not.toBe(before);
    // Another studio's seats don't touch this one.
    await setSeatStatus(desk(), { staffId: ids.b, locationId: ids.north, status: "free" });
    expect(await getScheduleVersion(TODAY, MAIN_STUDIO)).toBe(after);
  });
});

describe("how full the seats are", () => {
  it("counts open and booked minutes per day, without leave, and makes the artist a seat", async () => {
    const before = (await getSeatWeek(MAIN_STUDIO, DATE, 1))[0];
    const booking = await createAdminBooking({
      locationId: MAIN_STUDIO,
      serviceIds: [ids.gel],
      staffId: ids.a,
      date: DATE,
      startMinutes: timeToMinutes("12:00"),
      customer: { name: "Seat Customer", phone: PHONE },
      source: "phone",
      createdByUserId: ids.user,
    });
    const [day, next] = await getSeatWeek(MAIN_STUDIO, DATE, 2);
    expect(day.date).toBe(DATE);
    expect(next.date).toBe(addDays(DATE, 1));
    expect(day.bookedMin - before.bookedMin).toBe(60);

    await testSql`insert into staff_leave (staff_id, starts_at, ends_at, status) values (${ids.a}, ${fromIst(DATE, 17 * 60)}, ${fromIst(DATE, 20 * 60)}, 'approved')`;
    expect((await getSeatWeek(MAIN_STUDIO, DATE, 1))[0].capacityMin - day.capacityMin).toBe(-180);

    const { seats, notWorking } = buildSeats(await getDaySchedule(DATE, MAIN_STUDIO), []);
    const seat = seats.find((s) => s.staffId === ids.a);
    expect(seat).toMatchObject({ shifts: [{ start: 660, end: 1200 }], leave: [{ start: 1020, end: 1200 }], mark: null });
    expect(seat?.bookings).toEqual([expect.objectContaining({ id: booking.id, start: 720, end: 780, customer: "Seat Customer", services: "Gel" })]);
    expect(notWorking).not.toContain("Seat B");
    expect(seats.some((s) => s.staffId === ids.b)).toBe(false);
  });
});
