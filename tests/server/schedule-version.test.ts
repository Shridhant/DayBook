import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { addDays, istToday, timeToMinutes, weekdayOf } from "@/lib/time";
import { applyBookingAction, createAdminBooking, getDaySchedule, getScheduleVersion, moveBookingByAdmin } from "@/server/admin/bookings";
import { cleanupBookingEvents, MAIN_STUDIO, testSql } from "../helpers/test-db";

/** The live calendar's day fingerprint, against the TEST database. Uses today+12 (its own weekday). */

const DATE = addDays(istToday(), 12);
const OTHER_DAY = addDays(DATE, 7);
const WEEKDAY = weekdayOf(DATE);
const tag = `sv${Date.now().toString(36)}`;
const PHONE = "8300000041";
const ids: Record<string, string> = {};

beforeAll(async () => {
  await testSql`insert into opening_hours (weekday, opens_at, closes_at) values (${WEEKDAY}, '11:00', '20:00')
                on conflict (location_id, weekday) do update set opens_at = '11:00', closes_at = '20:00'`;
  const [cat] = await testSql`insert into service_categories (name, slug) values ('SV', ${`${tag}-cat`}) returning id`;
  const [gel] = await testSql`insert into services (category_id, name, slug, price_paise, duration_min)
                              values (${cat.id}, 'Gel', ${`${tag}-gel`}, 120000, 60) returning id`;
  const [a] = await testSql`insert into staff (name, slug, sort_order) values ('Live A', ${`${tag}-a`}, 1) returning id`;
  const [u] = await testSql`insert into users (name, email, role) values ('Desk', ${`${tag}@daybook.test`}, 'receptionist') returning id`;
  Object.assign(ids, { cat: cat.id, gel: gel.id, a: a.id, user: u.id });
  await testSql`insert into staff_services (staff_id, service_id) values (${a.id}, ${gel.id})`;
  await testSql`insert into staff_shifts (staff_id, weekday, starts_at, ends_at) values (${a.id}, ${WEEKDAY}, '11:00', '20:00')`;
});

afterAll(async () => {
  const booked = await testSql<{ id: string }[]>`
    select id from bookings where customer_id in (select id from customers where phone = ${PHONE})`;
  await cleanupBookingEvents(booked.map((b) => b.id));
  await testSql`delete from bookings where customer_id in (select id from customers where phone = ${PHONE})`;
  await testSql`delete from customers where phone = ${PHONE}`;
  await testSql`delete from staff where id = ${ids.a}`;
  await testSql`delete from services where category_id = ${ids.cat}`;
  await testSql`delete from service_categories where id = ${ids.cat}`;
  await testSql`delete from users where id = ${ids.user}`;
  await testSql`delete from opening_hours where weekday = ${WEEKDAY}`;
  await Promise.all([testSql.end(), sql.end()]);
});

const book = (time: string) =>
  createAdminBooking({
    locationId: MAIN_STUDIO,
    serviceIds: [ids.gel],
    staffId: ids.a,
    date: DATE,
    startMinutes: timeToMinutes(time),
    customer: { name: "Live Customer", phone: PHONE },
    source: "phone",
    createdByUserId: ids.user,
  });

describe("getScheduleVersion", () => {
  it("is what the day's schedule carries, and stays put while nothing changes", async () => {
    const version = await getScheduleVersion(DATE, MAIN_STUDIO);
    expect(await getScheduleVersion(DATE, MAIN_STUDIO)).toBe(version);
    expect((await getDaySchedule(DATE, MAIN_STUDIO)).version).toBe(version);
  });

  it("changes when a booking is added, marked, moved within the day or moved away", async () => {
    const versions = [await getScheduleVersion(DATE, MAIN_STUDIO)];
    const booking = await book("12:00");
    versions.push(await getScheduleVersion(DATE, MAIN_STUDIO));
    await moveBookingByAdmin(booking.id, { date: DATE, startMinutes: timeToMinutes("15:00"), staffId: ids.a });
    versions.push(await getScheduleVersion(DATE, MAIN_STUDIO));
    await applyBookingAction({ bookingId: booking.id, action: "cancel", reason: "test" });
    versions.push(await getScheduleVersion(DATE, MAIN_STUDIO));
    expect(new Set(versions).size).toBe(versions.length);

    const other = await book("13:00");
    const before = await getScheduleVersion(DATE, MAIN_STUDIO);
    await moveBookingByAdmin(other.id, { date: OTHER_DAY, startMinutes: timeToMinutes("13:00"), staffId: ids.a });
    expect(await getScheduleVersion(DATE, MAIN_STUDIO)).not.toBe(before);
  });

  it("changes when an unpaid hold lapses, with no write, so the calendar drops it", async () => {
    const hold = await book("17:00");
    await testSql`update bookings set status = 'pending', hold_expires_at = now() + interval '1 second' where id = ${hold.id}`;
    const before = await getScheduleVersion(DATE, MAIN_STUDIO);
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(await getScheduleVersion(DATE, MAIN_STUDIO)).not.toBe(before);
  });
});
