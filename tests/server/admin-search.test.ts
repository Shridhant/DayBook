import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { addDays, istToday, timeToMinutes, weekdayOf } from "@/lib/time";
import { createAdminBooking } from "@/server/admin/bookings";
import { searchAdmin } from "@/server/admin/search";
import { cleanupBookingEvents, MAIN_STUDIO, testSql } from "../helpers/test-db";

/** The admin's ⌘K search, against the TEST database. Uses today+10 (its own weekday). */

const DATE = addDays(istToday(), 10);
const WEEKDAY = weekdayOf(DATE);
const tag = `sr${Date.now().toString(36)}`;
const NAME = `Zara ${tag}`;
const OTHER = `Mira ${tag}`;
const PHONES = ["8300000021", "8300000022"];
const ids: Record<string, string> = {};
const bookings: Record<string, { id: string; code: string }> = {};

beforeAll(async () => {
  await testSql`insert into opening_hours (weekday, opens_at, closes_at) values (${WEEKDAY}, '11:00', '20:00')
                on conflict (location_id, weekday) do update set opens_at = '11:00', closes_at = '20:00'`;
  const [cat] = await testSql`insert into service_categories (name, slug) values ('SR', ${`${tag}-cat`}) returning id`;
  const [gel] = await testSql`insert into services (category_id, name, slug, price_paise, duration_min)
                              values (${cat.id}, 'Gel', ${`${tag}-gel`}, 120000, 60) returning id`;
  const [a] = await testSql`insert into staff (name, slug, sort_order) values ('Search A', ${`${tag}-a`}, 1) returning id`;
  const [u] = await testSql`insert into users (name, email, role) values ('Desk', ${`${tag}@daybook.test`}, 'receptionist') returning id`;
  Object.assign(ids, { cat: cat.id, gel: gel.id, a: a.id, user: u.id });
  await testSql`insert into staff_services (staff_id, service_id) values (${a.id}, ${gel.id})`;
  await testSql`insert into staff_shifts (staff_id, weekday, starts_at, ends_at) values (${a.id}, ${WEEKDAY}, '11:00', '20:00')`;

  const book = (time: string, name: string, phone: string) =>
    createAdminBooking({
      locationId: MAIN_STUDIO,
      serviceIds: [gel.id],
      staffId: a.id,
      date: DATE,
      startMinutes: timeToMinutes(time),
      customer: { name, phone },
      source: "phone",
      createdByUserId: u.id,
    });

  bookings.later = await book("16:00", NAME, PHONES[0]);
  bookings.sooner = await book("12:00", NAME, PHONES[0]);
  bookings.past = await book("13:00", NAME, PHONES[0]);
  bookings.older = await book("14:00", NAME, PHONES[0]);
  bookings.expired = await book("17:00", NAME, PHONES[0]);
  bookings.other = await book("18:00", OTHER, PHONES[1]);
  // Two visits in the past (40 and 70 days before), and a hold that never got paid.
  await testSql`update bookings set starts_at = starts_at - interval '40 days', ends_at = ends_at - interval '40 days', status = 'completed'
                where id = ${bookings.past.id}`;
  await testSql`update bookings set starts_at = starts_at - interval '70 days', ends_at = ends_at - interval '70 days', status = 'completed'
                where id = ${bookings.older.id}`;
  await testSql`update bookings set status = 'expired' where id = ${bookings.expired.id}`;
});

afterAll(async () => {
  const booked = await testSql<{ id: string }[]>`
    select id from bookings where customer_id in (select id from customers where phone in ${testSql(PHONES)})`;
  await cleanupBookingEvents(booked.map((b) => b.id));
  await testSql`delete from bookings where customer_id in (select id from customers where phone in ${testSql(PHONES)})`;
  await testSql`delete from customers where phone in ${testSql(PHONES)}`;
  await testSql`delete from staff where id = ${ids.a}`;
  await testSql`delete from services where category_id = ${ids.cat}`;
  await testSql`delete from service_categories where id = ${ids.cat}`;
  await testSql`delete from users where id = ${ids.user}`;
  await testSql`delete from opening_hours where weekday = ${WEEKDAY}`;
  await Promise.all([testSql.end(), sql.end()]);
});

describe("searchAdmin", () => {
  it("finds bookings by name: upcoming soonest first, then the past latest first, never expired holds", async () => {
    const { bookings: found, customers } = await searchAdmin(tag.toUpperCase());
    expect(found.map((b) => b.id)).toEqual([
      bookings.sooner.id,
      bookings.later.id,
      bookings.other.id,
      bookings.past.id,
      bookings.older.id,
    ]);
    expect(found[0]).toMatchObject({ code: bookings.sooner.code, date: DATE, startMin: 720, customerName: NAME, staffName: "Search A", services: "Gel" });

    const zara = customers.find((c) => c.phone === PHONES[0]);
    // Two done, two coming; the expired hold isn't a visit.
    expect(zara).toMatchObject({ name: NAME, visits: 4, nextDate: DATE });
  });

  it("puts an exact booking code first, ignoring case", async () => {
    const { bookings: found } = await searchAdmin(bookings.older.code.toLowerCase());
    expect(found[0].id).toBe(bookings.older.id);
  });

  it("matches phone numbers however they're typed", async () => {
    for (const q of ["+91 83000 00022", "0022", "918300000022"]) {
      const { bookings: found, customers } = await searchAdmin(q);
      expect(found.map((b) => b.id)).toContain(bookings.other.id);
      expect(customers.map((c) => c.name)).toContain(OTHER);
      expect(found.map((b) => b.id)).not.toContain(bookings.sooner.id);
    }
  });

  it("needs two characters, and treats % and _ as plain text", async () => {
    expect(await searchAdmin(" z ")).toEqual({ bookings: [], customers: [] });
    expect(await searchAdmin("%%")).toEqual({ bookings: [], customers: [] });
    expect(await searchAdmin("__")).toEqual({ bookings: [], customers: [] });
  });
});
