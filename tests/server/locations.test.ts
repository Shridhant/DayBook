import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { addDays, formatTime, istToday, timeToMinutes, weekdayOf } from "@/lib/time";
import type { AdminUser } from "@/server/admin/auth";
import { createAdminBooking, getDaySchedule, getScheduleVersion, listBookings, moveBookingByAdmin } from "@/server/admin/bookings";
import { assertArtistAccess, assertBookingAccess, createLocation, getStudioHours, getStudioSetup, requireLocation, setLocationActive, updateLocation, type LocationInput } from "@/server/admin/locations";
import { listStaffAdmin, setStaffShifts } from "@/server/admin/staff-admin";
import { addClosure, deleteClosure } from "@/server/admin/settings-admin";
import { getAvailability } from "@/server/availability-query";
import { closeBill, getReceipt, updateBillingSettings } from "@/server/billing";
import { createHold } from "@/server/holds";
import { getBookingPlace, resolveBookingLocation } from "@/server/locations";
import { closeDay, getDayMoney, getGstSummary, listBills } from "@/server/money";
import { getReport } from "@/server/reports";
import { cleanupBookingEvents, MAIN_STUDIO, testSql } from "../helpers/test-db";

/**
 * Two studios of one salon, against the TEST database. The second studio exists only while this
 * file runs: the other tests rely on a salon with one. Uses today+5 (its own weekday).
 */

const DATE = addDays(istToday(), 5);
const WEEKDAY = weekdayOf(DATE);
const PAST = addDays(DATE, -21);
const tag = `lo${Date.now().toString(36)}`;
const PHONES = ["8300000071", "8300000072", "8300000073", "8300000074"];
const ids: Record<string, string> = {};
let savedSettings: Record<string, unknown> = {};

const details = (over: Partial<LocationInput> = {}): LocationInput => ({
  name: `${tag} North`,
  address: "12 North Road, Delhi",
  phone: null,
  whatsapp: null,
  mapsUrl: null,
  gstin: "09AAACB1234C1Z1",
  billingAddress: null,
  invoicePrefix: "NTH",
  cashFloatPaise: 50000,
  ...over,
});

const person = (locationId: string | null): AdminUser => ({ id: ids.user, name: "Desk", email: "desk@daybook.test", role: "receptionist", staffId: null, locationId });

const labels = (r: Awaited<ReturnType<typeof getAvailability>>) => r.slots.map((s) => formatTime(s.minutes));

const book = (locationId: string, staffId: string, time: string, phone: string) =>
  createAdminBooking({
    locationId,
    serviceIds: [ids.gel],
    staffId,
    date: DATE,
    startMinutes: timeToMinutes(time),
    customer: { name: "Two Studios", phone },
    source: "phone",
    createdByUserId: ids.user,
  });

beforeAll(async () => {
  [savedSettings] = await testSql`select gst_mode, gstin, prices_include_gst, invoice_prefix, billing_since, cash_float_paise from settings`;
  await testSql`update settings set billing_since = '2000-01-01', cash_float_paise = 200000`;
  await updateBillingSettings({
    gstMode: "regular",
    gstin: "07AAACB1234C1Z5",
    legalName: null,
    billingAddress: "Main Road, Delhi",
    pricesIncludeGst: true,
    sacCode: "999722",
    invoicePrefix: "MAN",
    frontDeskMaxDiscountPercent: 10,
  });
  await testSql`insert into opening_hours (location_id, weekday, opens_at, closes_at) values (${MAIN_STUDIO}, ${WEEKDAY}, '11:00', '20:00')
                on conflict (location_id, weekday) do update set opens_at = '11:00', closes_at = '20:00'`;
  ids.north = (await createLocation(details())).id;
  // North opens later than the first studio, whose hours it started with.
  await testSql`update opening_hours set opens_at = '13:00' where location_id = ${ids.north} and weekday = ${WEEKDAY}`;

  const [cat] = await testSql`insert into service_categories (name, slug) values ('LO', ${`${tag}-cat`}) returning id`;
  const [gel] = await testSql`insert into services (category_id, name, slug, price_paise, duration_min)
                              values (${cat.id}, 'Gel', ${`${tag}-gel`}, 100000, 60) returning id`;
  await testSql`insert into service_location_prices (service_id, location_id, price_paise) values (${gel.id}, ${ids.north}, 130000)`;
  const [a] = await testSql`insert into staff (name, slug, sort_order) values ('Main Only', ${`${tag}-a`}, 1) returning id`;
  // Works at the first studio until 3 pm, then at North.
  const [b] = await testSql`insert into staff (name, slug, sort_order) values ('Both Places', ${`${tag}-b`}, 2) returning id`;
  const [u] = await testSql`insert into users (name, email, role) values ('Desk', ${`${tag}@daybook.test`}, 'owner') returning id`;
  Object.assign(ids, { cat: cat.id, gel: gel.id, a: a.id, b: b.id, user: u.id });
  await testSql`insert into staff_services (staff_id, service_id) values (${a.id}, ${gel.id}), (${b.id}, ${gel.id})`;
  await testSql`insert into staff_shifts (staff_id, location_id, weekday, starts_at, ends_at)
                values (${a.id}, ${MAIN_STUDIO}, ${WEEKDAY}, '11:00', '20:00'),
                       (${b.id}, ${MAIN_STUDIO}, ${WEEKDAY}, '11:00', '15:00'),
                       (${b.id}, ${ids.north}, ${WEEKDAY}, '15:00', '20:00')`;
  await setLocationActive(ids.north, true);
});

afterAll(async () => {
  const booked = await testSql<{ id: string }[]>`select id from bookings where staff_id in ${testSql([ids.a, ids.b])}`;
  const bookingIds = booked.map((b) => b.id);
  await cleanupBookingEvents(bookingIds);
  if (bookingIds.length) {
    await testSql`delete from bills where booking_id in ${testSql(bookingIds)}`;
    await testSql`delete from bookings where id in ${testSql(bookingIds)}`;
  }
  await testSql`delete from day_closes where location_id = ${ids.north}`;
  await testSql`delete from invoice_counters where location_id = ${ids.north}`;
  await testSql`delete from salon_closures where reason = ${tag}`;
  await testSql`delete from customers where phone in ${testSql(PHONES)}`;
  await testSql`delete from staff where id in ${testSql([ids.a, ids.b])}`;
  await testSql`delete from services where category_id = ${ids.cat}`;
  await testSql`delete from service_categories where id = ${ids.cat}`;
  await testSql`delete from users where id = ${ids.user}`;
  await testSql`delete from opening_hours where weekday = ${WEEKDAY}`;
  await testSql`delete from locations where name like ${`${tag}%`}`;
  await testSql`update settings set ${testSql(savedSettings)}`;
  await Promise.all([testSql.end(), sql.end()]);
});

describe("free times", () => {
  it("offers only a studio's own hours and the artists on shift there", async () => {
    const main = await getAvailability({ locationId: MAIN_STUDIO, date: DATE, serviceIds: [ids.gel] });
    const north = await getAvailability({ locationId: ids.north, date: DATE, serviceIds: [ids.gel] });
    expect(labels(main)[0]).toBe("11:00 am");
    expect(labels(north)[0]).toBe("3:00 pm"); // open from 1 pm, but nobody's there until 3
    expect(new Set(north.slots.flatMap((s) => s.staffIds))).toEqual(new Set([ids.b]));
    expect(main.slots.find((s) => s.minutes === timeToMinutes("16:00"))?.staffIds).toEqual([ids.a]);
  });

  it("closes one studio, or all of them", async () => {
    await addClosure({ date: DATE, reason: tag, locationId: ids.north }, true);
    const at = (locationId: string) => getAvailability({ locationId, date: DATE, serviceIds: [ids.gel] }).then((r) => r.closedReason);
    expect(await at(ids.north)).toBe("closed");
    expect(await at(MAIN_STUDIO)).toBeNull();
    await testSql`delete from salon_closures where reason = ${tag}`;

    await addClosure({ date: DATE, reason: tag, locationId: null }, true);
    expect([await at(ids.north), await at(MAIN_STUDIO)]).toEqual(["closed", "closed"]);
    const [row] = await testSql<{ id: string }[]>`select id from salon_closures where reason = ${tag}`;
    // A front desk kept to one studio can't reopen the whole salon.
    await expect(deleteClosure(row.id, ids.north)).rejects.toMatchObject({ status: 404 });
    await deleteClosure(row.id);
  });
});

describe("online bookings", () => {
  const request = (phone: string, locationId?: string) => ({
    locationId,
    serviceIds: [ids.gel],
    date: DATE,
    startMinutes: timeToMinutes("18:00"),
    customer: { name: "Online", phone },
  });

  it("must say which studio, and charge that studio's price", async () => {
    await expect(createHold(request(PHONES[3]))).rejects.toMatchObject({ code: "unknown_location" });
    const hold = await createHold(request(PHONES[3], ids.north));
    expect(hold).toMatchObject({ totalPaise: 130000, staff: { id: ids.b } });
    const [row] = await testSql`select location_id from bookings where id = ${hold.bookingId}`;
    expect(row.location_id).toBe(ids.north);
    await testSql`update bookings set status = 'expired' where id = ${hold.bookingId}`;
  });

  it("names the studio and its own address in messages", async () => {
    const north = await getBookingPlace(sql, ids.north);
    expect(north).toMatchObject({ several: true, address: "12 North Road, Delhi" });
    expect(north.title).toContain(`${tag} North`);
  });
});

describe("the front desk", () => {
  it("sees each studio's own calendar, and who is at the other one", async () => {
    const northVersion = await getScheduleVersion(DATE, ids.north);
    const booking = await book(MAIN_STUDIO, ids.a, "12:00", PHONES[0]);
    ids.mainBooking = booking.id;
    expect(booking.location.id).toBe(MAIN_STUDIO);
    expect(await getScheduleVersion(DATE, ids.north)).toBe(northVersion);

    const north = await getDaySchedule(DATE, ids.north);
    expect(north.bookings).toEqual([]);
    expect(north.staff.map((s) => s.id)).not.toContain(ids.a);
    expect(north.staff.find((s) => s.id === ids.b)).toMatchObject({ shifts: [{ start: 900, end: 1200 }] });
    expect(north.staff.find((s) => s.id === ids.b)?.elsewhere).toBeTruthy();

    expect((await listBookings({ q: PHONES[0], locationId: ids.north })).total).toBe(0);
    expect((await listBookings({ q: PHONES[0], locationId: MAIN_STUDIO })).total).toBe(1);
  });

  it("can't book or move someone to an artist who's at the other studio then", async () => {
    await expect(book(ids.north, ids.b, "13:00", PHONES[1])).rejects.toMatchObject({ code: "slot_unavailable" });
    const booking = await book(ids.north, ids.b, "16:00", PHONES[1]);
    ids.northBooking = booking.id;
    expect(booking.totalPaise).toBe(130000);
    await expect(moveBookingByAdmin(booking.id, { date: DATE, startMinutes: timeToMinutes("13:00"), staffId: ids.b })).rejects.toMatchObject({ code: "slot_unavailable" });
  });

  it("kept to one studio, reaches only that studio's bookings and artists", async () => {
    const north = person(ids.north);
    await expect(assertBookingAccess(north, ids.northBooking)).resolves.toBeUndefined();
    await expect(assertBookingAccess(north, ids.mainBooking)).rejects.toMatchObject({ status: 404 });
    await expect(assertArtistAccess(north, ids.b)).resolves.toBeUndefined();
    await expect(assertArtistAccess(north, ids.a)).rejects.toMatchObject({ status: 404 });
    await expect(requireLocation(north, MAIN_STUDIO)).rejects.toMatchObject({ status: 403 });
    await expect(requireLocation(person(null), MAIN_STUDIO)).resolves.toBe(MAIN_STUDIO);
  });

  it("is warned when new shifts move an artist away from a studio with bookings", async () => {
    const allDayAtMain = [{ locationId: MAIN_STUDIO, weekday: WEEKDAY, start: "11:00", end: "20:00" }];
    const preview = await setStaffShifts(ids.b, allDayAtMain, false);
    expect(preview).toMatchObject({ saved: false, clashes: [{ id: ids.northBooking }] });
  });
});

describe("bills and the drawer", () => {
  it("numbers each studio's bills on their own, with that studio's GSTIN and address", async () => {
    const now = new Date(`${PAST}T21:00:00+05:30`);
    await testSql`update bookings set starts_at = starts_at - interval '21 days', ends_at = ends_at - interval '21 days'
                  where id in ${testSql([ids.mainBooking, ids.northBooking])}`;
    const bill = (bookingId: string, amountPaise: number) =>
      closeBill(
        {
          bookingId,
          items: [{ kind: "booked", position: 0 }],
          discount: null,
          discountReason: null,
          tipPaise: 0,
          tipStaffId: null,
          payments: [{ method: "cash", amountPaise }],
          user: { id: ids.user, role: "owner" },
        },
        now,
      );
    const main = await bill(ids.mainBooking, 100000);
    const north = await bill(ids.northBooking, 130000);
    expect(main.number).toMatch(/^MAN\/\d{4}\/\d{4}$/);
    expect(north.number).toMatch(/^NTH\/\d{4}\/0001$/);
    expect(await getReceipt(north.id)).toMatchObject({ gstin: "09AAACB1234C1Z1", place: { id: ids.north } });

    const day = await getDayMoney(ids.north, PAST, now);
    expect(day.bills.map((b) => b.number)).toEqual([north.number]);
    expect(day.drawer).toMatchObject({ floatPaise: 50000, cashTakenPaise: 130000, expectedPaise: 180000 });
    await closeDay({ locationId: ids.north, date: PAST, countedPaise: 180000, note: null, user: { id: ids.user, role: "owner" } }, now);
    expect((await getDayMoney(ids.north, PAST, now)).close).toMatchObject({ countedPaise: 180000 });
    expect((await getDayMoney(MAIN_STUDIO, PAST, now)).close).toBeNull();

    const range = { from: PAST, to: PAST, status: null, method: null, q: null };
    expect((await listBills({ ...range, locationId: ids.north }, 1)).rows.map((b) => b.number)).toEqual([north.number]);
    expect((await listBills({ ...range, locationId: null }, 1)).rows.map((b) => b.number)).toEqual(expect.arrayContaining([main.number, north.number]));

    const month = PAST.slice(0, 7);
    const fy = Number(month.slice(0, 4)) - (Number(month.slice(5)) < 4 ? 1 : 0);
    const gst = (await getGstSummary(fy)).find((m) => m.month === month);
    expect(gst?.series.find((s) => s.firstNumber === north.number)).toMatchObject({ gstin: "09AAACB1234C1Z1", totalPaise: 130000 });
  });

  it("won't let two studios use the same bill letters", async () => {
    await expect(createLocation(details({ name: `${tag} South`, invoicePrefix: null }))).rejects.toMatchObject({ code: "prefix_taken" });
    await expect(createLocation(details({ name: `${tag} South`, invoicePrefix: "NTH" }))).rejects.toMatchObject({ code: "prefix_taken" });
    // Still taken after North moves on: its old numbers stay North's.
    await updateLocation(ids.north, details({ invoicePrefix: "NRT" }));
    await expect(createLocation(details({ name: `${tag} South`, invoicePrefix: "NTH" }))).rejects.toMatchObject({ code: "prefix_taken" });
    await updateLocation(ids.north, details());
  });
});

describe("reports", () => {
  it("compares studios, or shows one", async () => {
    const base = { from: PAST, to: PAST, staffId: null, categoryId: ids.cat, source: null };
    const all = await getReport({ ...base, locationId: null });
    expect(all.studios.find((s) => s.id === ids.north)).toMatchObject({ bookings: 1, bookedMinutes: 60 });
    const north = await getReport({ ...base, locationId: ids.north });
    expect(north.studios).toEqual([]);
    expect(north.summary.bookings).toBe(1);
    const artist = await getReport({ ...base, categoryId: null, staffId: ids.b, locationId: ids.north });
    expect(artist.summary.capacityMinutes).toBe(300); // only their hours at North
  });
});

describe("opening a studio", () => {
  it("waits until someone who can be booked works there", async () => {
    const { id } = await createLocation(details({ name: `${tag} West`, invoicePrefix: "WST" }));
    expect(await getStudioSetup(id)).toMatchObject({ artists: 0 });
    await expect(setLocationActive(id, true)).rejects.toMatchObject({ code: "no_artists" });
    expect(await getStudioSetup(ids.north)).toEqual({ address: "12 North Road, Delhi", openDays: expect.any(Number), artists: 1 });
    // The artist list says where each shift is, for adding someone to another studio.
    const both = (await listStaffAdmin()).find((s) => s.id === ids.b);
    expect(both).toMatchObject({ locationIds: [MAIN_STUDIO, ids.north], shifts: [{ start: "11:00", end: "15:00" }, { start: "15:00", end: "20:00", locationId: ids.north }] });
    expect((await getStudioHours(ids.north)).find((h) => h.weekday === WEEKDAY)).toMatchObject({ opens: "13:00" });
    await testSql`delete from locations where id = ${id}`;
  });
});

describe("closing a studio", () => {
  it("needs its bookings finished and another studio open", async () => {
    const upcoming = await book(ids.north, ids.b, "17:00", PHONES[2]);
    await expect(setLocationActive(ids.north, false)).rejects.toMatchObject({ code: "has_bookings" });
    await testSql`update bookings set status = 'cancelled', cancelled_at = now() where id = ${upcoming.id}`;
    await setLocationActive(ids.north, false);
    await expect(resolveBookingLocation(ids.north)).rejects.toMatchObject({ code: "unknown_location" });
    // With one studio open, the website no longer asks which.
    await expect(resolveBookingLocation()).resolves.toBe(MAIN_STUDIO);
    await expect(setLocationActive(MAIN_STUDIO, false)).rejects.toMatchObject({ code: "not_allowed" });
    await setLocationActive(ids.north, true);
  });
});
