import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { addDays, istToday, timeToMinutes, weekdayOf } from "@/lib/time";
import { applyBookingAction, createAdminBooking, listBookings } from "@/server/admin/bookings";
import { getCustomerContact, getCustomerProfile, listCustomerArtists, listCustomers, updateCustomerNotes } from "@/server/admin/customers";
import { AdminError } from "@/server/admin/http";
import { cleanupBookingEvents, MAIN_STUDIO, testSql } from "../helpers/test-db";

/** Customer profiles, against the TEST database. Uses today+11 (its own weekday). */

const DATE = addDays(istToday(), 11);
const WEEKDAY = weekdayOf(DATE);
const tag = `cu${Date.now().toString(36)}`;
const PHONE = "8300000031";
/** Someone who only ever left an abandoned checkout. */
const PHONE_LAPSED = "8300000032";
const PHONES = [PHONE, PHONE_LAPSED];
const ids: Record<string, string> = {};

beforeAll(async () => {
  await testSql`insert into opening_hours (weekday, opens_at, closes_at) values (${WEEKDAY}, '11:00', '20:00')
                on conflict (location_id, weekday) do update set opens_at = '11:00', closes_at = '20:00'`;
  const [cat] = await testSql`insert into service_categories (name, slug) values ('CU', ${`${tag}-cat`}) returning id`;
  const [gel] = await testSql`insert into services (category_id, name, slug, price_paise, duration_min)
                              values (${cat.id}, 'Gel', ${`${tag}-gel`}, 120000, 60) returning id`;
  const [a] = await testSql`insert into staff (name, slug, sort_order) values ('Profile A', ${`${tag}-a`}, 1) returning id`;
  const [u] = await testSql`insert into users (name, email, role) values ('Desk', ${`${tag}@daybook.test`}, 'receptionist') returning id`;
  Object.assign(ids, { cat: cat.id, gel: gel.id, a: a.id, user: u.id });
  await testSql`insert into staff_services (staff_id, service_id) values (${a.id}, ${gel.id})`;
  await testSql`insert into staff_shifts (staff_id, weekday, starts_at, ends_at) values (${a.id}, ${WEEKDAY}, '11:00', '20:00')`;
});

afterAll(async () => {
  const booked = await testSql<{ id: string }[]>`
    select id from bookings where customer_id in (select id from customers where phone in ${testSql(PHONES)})`;
  await cleanupBookingEvents(booked.map((b) => b.id));
  if (booked.length) await testSql`delete from payments where booking_id in ${testSql(booked.map((b) => b.id))}`;
  await testSql`delete from bookings where customer_id in (select id from customers where phone in ${testSql(PHONES)})`;
  await testSql`delete from customers where phone in ${testSql(PHONES)}`;
  await testSql`delete from staff where id = ${ids.a}`;
  await testSql`delete from services where category_id = ${ids.cat}`;
  await testSql`delete from service_categories where id = ${ids.cat}`;
  await testSql`delete from users where id = ${ids.user}`;
  await testSql`delete from opening_hours where weekday = ${WEEKDAY}`;
  await Promise.all([testSql.end(), sql.end()]);
});

const book = (time: string, phone = PHONE) =>
  createAdminBooking({
    locationId: MAIN_STUDIO,
    serviceIds: [ids.gel],
    staffId: ids.a,
    date: DATE,
    startMinutes: timeToMinutes(time),
    customer: { name: phone === PHONE ? "Priya Profile" : "Lapsed Profile", phone },
    source: "walk_in",
    createdByUserId: ids.user,
  });

describe("customer profiles", () => {
  it("brings together their bookings and what they add up to", async () => {
    const upcoming = await book("12:00");
    const done = await book("14:00");
    const missed = await book("16:00");
    const lapsed = await book("18:00");
    const refundable = await book("19:00");
    // Two in the past: one done, one no-show; a hold that expired (never shown); and a cancelled
    // booking that was paid online, so a refund is due.
    await testSql`update bookings set starts_at = starts_at - interval '30 days', ends_at = ends_at - interval '30 days'
                  where id in ${testSql([done.id, missed.id])}`;
    await applyBookingAction({ bookingId: done.id, action: "complete" });
    await applyBookingAction({ bookingId: missed.id, action: "no_show" });
    await testSql`update bookings set status = 'expired' where id = ${lapsed.id}`;
    await testSql`update bookings set status = 'cancelled', cancelled_at = now() where id = ${refundable.id}`;
    await testSql`insert into payments (booking_id, rzp_order_id, rzp_payment_id, amount_paise, status)
                  values (${refundable.id}, ${`order_${tag}`}, ${`pay_${tag}`}, 50000, 'captured')`;

    const profile = await getCustomerProfile(upcoming.customer.id);
    expect(profile).toMatchObject({ name: "Priya Profile", phone: PHONE, notes: null, totalBookings: 4 });
    expect(profile?.upcoming.map((b) => b.id)).toEqual([upcoming.id]);
    // Cancelled is history even though its date is ahead; latest first.
    expect(profile?.recent.map((b) => b.id)).toEqual([refundable.id, missed.id, done.id]);
    expect(profile?.refundDue.map((b) => b.id)).toEqual([refundable.id]);
    expect(profile?.stats).toMatchObject({
      visits: 1,
      spentPaise: 120000,
      noShows: 1,
      cancelled: 1,
      next: { id: upcoming.id, date: DATE, startMin: 720, staffName: "Profile A" },
      favouriteArtist: { name: "Profile A", visits: 1 },
      usualServices: [{ name: "Gel", count: 1 }],
    });
    expect(await getCustomerContact(upcoming.customer.id)).toEqual({ name: "Priya Profile", phone: PHONE });
  });

  it("pages and filters one customer's history", async () => {
    const [{ id }] = await testSql<{ id: string }[]>`select id from customers where phone = ${PHONE}`;
    const all = await listBookings({ customerId: id, sort: "latest" });
    expect(all.total).toBe(4);
    expect(all.donePaise).toBe(120000);
    expect(all.rows.every((b) => b.customer.id === id)).toBe(true);

    const oldest = await listBookings({ customerId: id, sort: "oldest" });
    expect(oldest.rows.map((b) => b.startsAt)).toEqual(all.rows.map((b) => b.startsAt).reverse());

    expect((await listBookings({ customerId: id, status: "no_show", sort: "latest" })).total).toBe(1);
    expect((await listBookings({ customerId: id, staffId: ids.a, sort: "latest" })).total).toBe(4);
    expect((await listBookings({ customerId: id, staffId: "00000000-0000-7000-8000-000000000000", sort: "latest" })).total).toBe(0);
    expect(await listCustomerArtists(id)).toEqual([{ id: ids.a, name: "Profile A" }]);
  });

  it("lists customers with what they add up to, and leaves out abandoned checkouts", async () => {
    const lapsed = await book("13:00", PHONE_LAPSED);
    await testSql`update bookings set status = 'expired' where id = ${lapsed.id}`;

    const { rows, total } = await listCustomers({ q: PHONE });
    expect(total).toBe(1);
    expect(rows[0]).toMatchObject({ name: "Priya Profile", visits: 1, spentPaise: 120000, noShows: 1, next: DATE });
    expect(rows[0].lastVisit).toBe(addDays(DATE, -30));
    expect((await listCustomers({ q: "priya prof" })).rows.map((r) => r.phone)).toContain(PHONE);
    expect((await listCustomers({ q: PHONE_LAPSED })).total).toBe(0);
  });

  it("saves notes, trimmed, and clears them when emptied", async () => {
    const [{ id }] = await testSql<{ id: string }[]>`select id from customers where phone = ${PHONE}`;
    expect(await updateCustomerNotes(id, "  Likes almond shape \n")).toEqual({ notes: "Likes almond shape" });
    expect((await getCustomerProfile(id))?.notes).toBe("Likes almond shape");
    expect(await updateCustomerNotes(id, "   ")).toEqual({ notes: null });
  });

  it("answers not found for an unknown customer", async () => {
    const missing = "00000000-0000-7000-8000-000000000000";
    expect(await getCustomerProfile(missing)).toBeNull();
    await expect(updateCustomerNotes(missing, "x")).rejects.toBeInstanceOf(AdminError);
  });
});
