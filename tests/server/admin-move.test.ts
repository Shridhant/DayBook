import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { addDays, istToday, timeToMinutes, weekdayOf } from "@/lib/time";
import { applyBookingAction, createAdminBooking, moveBookingByAdmin } from "@/server/admin/bookings";
import { cleanupBookingEvents, MAIN_STUDIO, testSql } from "../helpers/test-db";

/** The front desk moving bookings, against the TEST database. Uses today+9 (its own weekday). */

const DATE = addDays(istToday(), 9);
const NEXT_WEEK = addDays(DATE, 7);
const WEEKDAY = weekdayOf(DATE);
const tag = `mv${Date.now().toString(36)}`;
const ids: Record<string, string> = {};
const PHONES = ["8300000011", "8300000012", "8300000013", "8300000014"];
const EMAIL = `move-${tag}@mail.daybook-tests.in`;

beforeAll(async () => {
  await testSql`insert into opening_hours (weekday, opens_at, closes_at) values (${WEEKDAY}, '11:00', '20:00')
                on conflict (location_id, weekday) do update set opens_at = '11:00', closes_at = '20:00'`;
  const [cat] = await testSql`insert into service_categories (name, slug) values ('MV', ${`${tag}-cat`}) returning id`;
  const [gel] = await testSql`insert into services (category_id, name, slug, price_paise, duration_min)
                              values (${cat.id}, 'Gel', ${`${tag}-gel`}, 120000, 60) returning id`;
  const [a] = await testSql`insert into staff (name, slug, sort_order) values ('Move A', ${`${tag}-a`}, 1) returning id`;
  const [b] = await testSql`insert into staff (name, slug, sort_order) values ('Move B', ${`${tag}-b`}, 2) returning id`;
  const [c] = await testSql`insert into staff (name, slug, sort_order) values ('Move C', ${`${tag}-c`}, 3) returning id`;
  const [u] = await testSql`insert into users (name, email, role) values ('Desk', ${`${tag}@daybook.test`}, 'receptionist') returning id`;
  Object.assign(ids, { cat: cat.id, gel: gel.id, a: a.id, b: b.id, c: c.id, user: u.id });
  // A and B do gel; C doesn't. A works all day, B only the afternoon.
  await testSql`insert into staff_services (staff_id, service_id) values (${a.id}, ${gel.id}), (${b.id}, ${gel.id})`;
  await testSql`insert into staff_shifts (staff_id, weekday, starts_at, ends_at)
                values (${a.id}, ${WEEKDAY}, '11:00', '20:00'), (${b.id}, ${WEEKDAY}, '14:00', '20:00'),
                       (${c.id}, ${WEEKDAY}, '11:00', '20:00')`;
});

afterAll(async () => {
  const booked = await testSql<{ id: string }[]>`
    select id from bookings where customer_id in (select id from customers where phone in ${testSql(PHONES)})`;
  await cleanupBookingEvents(booked.map((b) => b.id));
  await testSql`delete from bookings where customer_id in (select id from customers where phone in ${testSql(PHONES)})`;
  await testSql`delete from customers where phone in ${testSql(PHONES)}`;
  await testSql`delete from staff where id in ${testSql([ids.a, ids.b, ids.c])}`;
  await testSql`delete from services where category_id = ${ids.cat}`;
  await testSql`delete from service_categories where id = ${ids.cat}`;
  await testSql`delete from users where id = ${ids.user}`;
  await testSql`delete from opening_hours where weekday = ${WEEKDAY}`;
  await Promise.all([testSql.end(), sql.end()]);
});

function book(time: string, phone: string, staffId = ids.a, date = DATE) {
  return createAdminBooking({
    locationId: MAIN_STUDIO,
    serviceIds: [ids.gel],
    staffId,
    date,
    startMinutes: timeToMinutes(time),
    customer: { name: "Mover", phone },
    source: "phone",
    createdByUserId: ids.user,
  });
}

const at = (time: string, staffId = ids.a, date = DATE) => ({ date, startMinutes: timeToMinutes(time), staffId });

describe("moveBookingByAdmin", () => {
  it("moves the time, keeps the booking's own duration, and emails the customer a new invite", async () => {
    const booking = await book("12:00", PHONES[0]);
    // As if it was booked when the service took longer: the snapshot wins.
    await testSql`update booking_items set duration_snapshot_min = 90 where booking_id = ${booking.id}`;
    await testSql`update bookings set customer_email = ${EMAIL} where id = ${booking.id}`;

    const moved = await moveBookingByAdmin(booking.id, at("15:00"));
    expect(moved).toMatchObject({ status: "confirmed", startMin: 900, endMin: 990, staffId: ids.a });

    const [row] = await testSql`select calendar_sequence, reschedule_count from bookings where id = ${booking.id}`;
    expect(row).toEqual({ calendar_sequence: 1, reschedule_count: 0 }); // the customer's allowance is untouched
    const emails = await testSql`select to_email, ics from email_outbox where dedupe_key = ${`customer_rescheduled:${booking.id}:1`}`;
    expect(emails.map((e) => e.to_email)).toEqual([EMAIL]);
    expect(emails[0].ics).toContain("SEQUENCE:1"); // calendar apps replace the old event
    // The front desk made the change, so nobody is notified about it in the admin.
    const bell = await testSql`select 1 from notifications where booking_id = ${booking.id} and type = 'booking_rescheduled'`;
    expect(bell).toHaveLength(0);
  });

  it("moves to another qualified artist, and to another day", async () => {
    const booking = await book("13:00", PHONES[1]);
    expect(await moveBookingByAdmin(booking.id, at("16:00", ids.b))).toMatchObject({ staffId: ids.b, staffName: "Move B", startMin: 960 });
    expect(await moveBookingByAdmin(booking.id, at("11:00", ids.a, NEXT_WEEK))).toMatchObject({ date: NEXT_WEEK, startMin: 660 });
    const [row] = await testSql`select calendar_sequence from bookings where id = ${booking.id}`;
    expect(row.calendar_sequence).toBe(2);
  });

  it("refuses an artist who doesn't do the service, an off-shift time and a clash", async () => {
    const booking = await book("17:00", PHONES[2]);
    await expect(moveBookingByAdmin(booking.id, at("17:00", ids.c))).rejects.toMatchObject({ code: "staff_not_qualified" });
    await expect(moveBookingByAdmin(booking.id, at("12:00", ids.b))).rejects.toMatchObject({ code: "slot_unavailable" });
    // A has the 15:00–16:30 booking from the first test.
    await expect(moveBookingByAdmin(booking.id, at("15:30"))).rejects.toMatchObject({ code: "slot_unavailable" });
    // Its own current time never blocks a small shift.
    expect(await moveBookingByAdmin(booking.id, at("17:30"))).toMatchObject({ startMin: 1050 });
  });

  it("does nothing when dropped where it already is", async () => {
    const booking = await book("19:00", PHONES[3]);
    await moveBookingByAdmin(booking.id, at("19:00"));
    const [row] = await testSql`select calendar_sequence from bookings where id = ${booking.id}`;
    expect(row.calendar_sequence).toBe(0);
  });

  it("only moves confirmed bookings", async () => {
    const [booking] = await testSql<{ id: string; starts_at: Date }[]>`
      select id, starts_at from bookings where customer_id = (select id from customers where phone = ${PHONES[3]})`;
    await applyBookingAction({ bookingId: booking.id, action: "complete" }, new Date(booking.starts_at.getTime() + 60_000));
    await expect(moveBookingByAdmin(booking.id, at("18:00"))).rejects.toMatchObject({ code: "not_allowed" });
  });
});
