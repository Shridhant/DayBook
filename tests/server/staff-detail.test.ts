import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { addDays, fromIst, istToday, timeToMinutes, weekdayOf } from "@/lib/time";
import { applyBookingAction, createAdminBooking } from "@/server/admin/bookings";
import { getStaffDetail } from "@/server/admin/staff-admin";
import { cleanupBookingEvents, MAIN_STUDIO, testSql } from "../helpers/test-db";

/** The artist page's "Next 7 days" and "Coming up", against the TEST database. Uses today+13. */

const DATE = addDays(istToday(), 13);
const WEEKDAY = weekdayOf(DATE);
const tag = `sd${Date.now().toString(36)}`;
const PHONE = "8300000051";
const ids: Record<string, string> = {};

beforeAll(async () => {
  await testSql`insert into opening_hours (weekday, opens_at, closes_at) values (${WEEKDAY}, '11:00', '20:00')
                on conflict (location_id, weekday) do update set opens_at = '11:00', closes_at = '20:00'`;
  const [cat] = await testSql`insert into service_categories (name, slug) values ('SD', ${`${tag}-cat`}) returning id`;
  const [gel] = await testSql`insert into services (category_id, name, slug, price_paise, duration_min)
                              values (${cat.id}, 'Gel', ${`${tag}-gel`}, 120000, 60) returning id`;
  const [a] = await testSql`insert into staff (name, slug, sort_order) values ('Detail A', ${`${tag}-a`}, 1) returning id`;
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
    customer: { name: "Week Customer", phone: PHONE },
    source: "phone",
    createdByUserId: ids.user,
  });

describe("getStaffDetail: the week ahead", () => {
  it("counts each day's bookings and booked time, and lists what's next", async () => {
    const first = await book("12:00");
    const second = await book("15:00");
    const gone = await book("17:00");
    await applyBookingAction({ bookingId: gone.id, action: "cancel" });

    // Seen from two days before, at 10:00 IST: DATE is the third day of the strip.
    const now = fromIst(addDays(DATE, -2), 600);
    const detail = await getStaffDetail(ids.a, now);
    expect(detail?.week.map((d) => d.date)).toEqual(Array.from({ length: 7 }, (_, i) => addDays(DATE, i - 2)));
    expect(detail?.week[2]).toEqual({ date: DATE, bookings: 2, bookedMinutes: 120 });
    expect(detail?.week.filter((d) => d.bookings > 0)).toHaveLength(1);
    expect(detail?.nextBookings.map((b) => b.id)).toEqual([first.id, second.id]);
    expect(detail?.nextBookings[0]).toMatchObject({ code: first.code, date: DATE, startMin: 720, endMin: 780, customer: "Week Customer", services: "Gel" });
  });

  it("drops a booking from 'coming up' once it has finished", async () => {
    const afterFirst = fromIst(DATE, 13 * 60 + 30);
    const detail = await getStaffDetail(ids.a, afterFirst);
    expect(detail?.nextBookings.map((b) => b.startMin)).toEqual([900]);
  });
});
