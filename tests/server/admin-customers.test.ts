import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { addDays, istToday, timeToMinutes, weekdayOf } from "@/lib/time";
import { applyBookingAction, createAdminBooking } from "@/server/admin/bookings";
import { getCustomerContact, getCustomerProfile, updateCustomerNotes } from "@/server/admin/customers";
import { AdminError } from "@/server/admin/http";
import { cleanupBookingEvents, testSql } from "../helpers/test-db";

/** Customer profiles, against the TEST database. Uses today+11 (its own weekday). */

const DATE = addDays(istToday(), 11);
const WEEKDAY = weekdayOf(DATE);
const tag = `cu${Date.now().toString(36)}`;
const PHONE = "8300000031";
const ids: Record<string, string> = {};

beforeAll(async () => {
  await testSql`insert into opening_hours (weekday, opens_at, closes_at) values (${WEEKDAY}, '11:00', '20:00')
                on conflict (weekday) do update set opens_at = '11:00', closes_at = '20:00'`;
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
    serviceIds: [ids.gel],
    staffId: ids.a,
    date: DATE,
    startMinutes: timeToMinutes(time),
    customer: { name: "Priya Profile", phone: PHONE },
    source: "walk_in",
    createdByUserId: ids.user,
  });

describe("customer profiles", () => {
  it("brings together their bookings and what they add up to", async () => {
    const upcoming = await book("12:00");
    const done = await book("14:00");
    const missed = await book("16:00");
    const lapsed = await book("18:00");
    // Two in the past: one done, one no-show; and a hold that expired (never shown).
    await testSql`update bookings set starts_at = starts_at - interval '30 days', ends_at = ends_at - interval '30 days'
                  where id in ${testSql([done.id, missed.id])}`;
    await applyBookingAction({ bookingId: done.id, action: "complete" });
    await applyBookingAction({ bookingId: missed.id, action: "no_show" });
    await testSql`update bookings set status = 'expired' where id = ${lapsed.id}`;

    const profile = await getCustomerProfile(upcoming.customer.id);
    expect(profile).toMatchObject({ name: "Priya Profile", phone: PHONE, notes: null });
    expect(profile?.bookings.map((b) => b.id)).toEqual([upcoming.id, missed.id, done.id]); // latest first
    expect(profile?.stats).toMatchObject({
      visits: 1,
      spentPaise: 120000,
      noShows: 1,
      next: { id: upcoming.id, date: DATE, startMin: 720, staffName: "Profile A" },
      favouriteArtist: { name: "Profile A", visits: 1 },
      usualServices: [{ name: "Gel", count: 1 }],
    });
    expect(await getCustomerContact(upcoming.customer.id)).toEqual({ name: "Priya Profile", phone: PHONE });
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
