import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { addDays, istToday, timeToMinutes, weekdayOf } from "@/lib/time";
import { applyBookingAction, createAdminBooking, getAdminBooking } from "@/server/admin/bookings";
import { AdminError } from "@/server/admin/http";
import { closeBill, getReceipt, isValidReceiptKey, receiptKey, updateBillingSettings, voidBill, type CheckoutInput } from "@/server/billing";
import { cleanupBookingEvents, MAIN_STUDIO, testSql } from "../helpers/test-db";

/**
 * Billing at the counter, against the TEST database. Bookings are made on today+12 (their own
 * weekday) and moved 20 days into the past, where a visit can be checked out.
 */

const DATE = addDays(istToday(), 12);
const WEEKDAY = weekdayOf(DATE);
const tag = `bl${Date.now().toString(36)}`;
const PHONE = "8300000041";
const ids: Record<string, string> = {};
const owner = { id: "", role: "owner" as const };
const desk = { id: "", role: "receptionist" as const };
let savedSettings: Record<string, unknown> = {};

beforeAll(async () => {
  [savedSettings] = await testSql`select gst_mode, gstin, prices_include_gst, invoice_prefix, front_desk_max_discount_percent, billing_since from settings`;
  await testSql`update settings set billing_since = '2000-01-01'`;
  await testSql`insert into opening_hours (weekday, opens_at, closes_at) values (${WEEKDAY}, '09:00', '21:00')
                on conflict (location_id, weekday) do update set opens_at = '09:00', closes_at = '21:00'`;
  const [cat] = await testSql`insert into service_categories (name, slug) values ('BL', ${`${tag}-cat`}) returning id`;
  const [gel] = await testSql`insert into services (category_id, name, slug, price_paise, duration_min)
                              values (${cat.id}, 'Gel', ${`${tag}-gel`}, 120000, 60) returning id`;
  const [art] = await testSql`insert into services (category_id, name, slug, price_paise, duration_min)
                              values (${cat.id}, 'Nail art', ${`${tag}-art`}, 30000, 30) returning id`;
  const [a] = await testSql`insert into staff (name, slug, sort_order) values ('Bill Artist', ${`${tag}-a`}, 1) returning id`;
  const [o] = await testSql`insert into users (name, email, role) values ('Owner', ${`${tag}-o@daybook.test`}, 'owner') returning id`;
  const [d] = await testSql`insert into users (name, email, role) values ('Desk', ${`${tag}-d@daybook.test`}, 'receptionist') returning id`;
  Object.assign(ids, { cat: cat.id, gel: gel.id, art: art.id, a: a.id });
  owner.id = o.id;
  desk.id = d.id;
  await testSql`insert into staff_services (staff_id, service_id) values (${a.id}, ${gel.id}), (${a.id}, ${art.id})`;
  await testSql`insert into staff_shifts (staff_id, weekday, starts_at, ends_at) values (${a.id}, ${WEEKDAY}, '09:00', '21:00')`;
  await updateBillingSettings({
    gstMode: "regular",
    gstin: "07AAACB1234C1Z5",
    legalName: "Test Salon LLP",
    billingAddress: "Delhi",
    pricesIncludeGst: true,
    sacCode: "999722",
    invoicePrefix: "TST",
    frontDeskMaxDiscountPercent: 10,
  });
});

afterAll(async () => {
  const booked = await testSql<{ id: string }[]>`select id from bookings where staff_id = ${ids.a}`;
  const bookingIds = booked.map((b) => b.id);
  await cleanupBookingEvents(bookingIds);
  if (bookingIds.length) {
    await testSql`delete from bills where booking_id in ${testSql(bookingIds)}`;
    await testSql`delete from payments where booking_id in ${testSql(bookingIds)}`;
    await testSql`delete from bookings where id in ${testSql(bookingIds)}`;
  }
  await testSql`delete from customers where phone = ${PHONE}`;
  await testSql`delete from staff where id = ${ids.a}`;
  await testSql`delete from services where category_id = ${ids.cat}`;
  await testSql`delete from service_categories where id = ${ids.cat}`;
  await testSql`delete from users where id in ${testSql([owner.id, desk.id])}`;
  await testSql`delete from opening_hours where weekday = ${WEEKDAY}`;
  await testSql`update settings set ${testSql(savedSettings)}`;
  await Promise.all([testSql.end(), sql.end()]);
});

/** A past visit (Gel, plus Nail art when asked) with `paid` captured online. */
async function pastVisit(time: string, opts: { art?: boolean; paid?: number } = {}) {
  const b = await createAdminBooking({
    locationId: MAIN_STUDIO,
    serviceIds: opts.art ? [ids.gel, ids.art] : [ids.gel],
    staffId: ids.a,
    date: DATE,
    startMinutes: timeToMinutes(time),
    customer: { name: "Bina Bill", phone: PHONE },
    source: "walk_in",
    createdByUserId: owner.id,
  });
  await testSql`update bookings set starts_at = starts_at - interval '20 days', ends_at = ends_at - interval '20 days' where id = ${b.id}`;
  if (opts.paid) {
    await testSql`insert into payments (booking_id, rzp_order_id, rzp_payment_id, amount_paise, status)
                  values (${b.id}, ${`order_${tag}_${time}`}, ${`pay_${tag}_${time}`}, ${opts.paid}, 'captured')`;
  }
  return b.id;
}

const checkout = (bookingId: string, over: Partial<CheckoutInput> = {}): CheckoutInput => ({
  bookingId,
  items: [{ kind: "booked", position: 0 }],
  discount: null,
  discountReason: null,
  tipPaise: 0,
  tipStaffId: null,
  payments: [],
  user: desk,
  ...over,
});

async function rejects(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toBeInstanceOf(AdminError);
  await expect(promise).rejects.toMatchObject({ code });
}

describe("checking a visit out", () => {
  it("bills what was done, takes off the online payment, numbers it and completes the booking", async () => {
    const id = await pastVisit("10:00", { art: true, paid: 50000 });
    // Nail art wasn't done; a removal was added at the counter (custom), and a tip.
    const bill = await closeBill(
      checkout(id, {
        items: [{ kind: "booked", position: 0 }, { kind: "custom", name: "Gel removal", pricePaise: 20000 }],
        tipPaise: 10000,
        tipStaffId: ids.a,
        payments: [
          { method: "upi", amountPaise: 80000 },
          { method: "cash", amountPaise: 20000 },
        ],
      }),
    );
    expect(bill.number).toMatch(/^TST\/\d{4}\/\d{4,}$/);
    expect(bill.totalPaise).toBe(140000);
    expect(isValidReceiptKey(bill.id, receiptKey(bill.id))).toBe(true);
    expect(isValidReceiptKey(bill.id, "x".repeat(32))).toBe(false);

    const receipt = await getReceipt(bill.id);
    expect(receipt).toMatchObject({
      status: "closed",
      gstMode: "regular",
      gstin: "07AAACB1234C1Z5",
      subtotalPaise: 140000,
      totalPaise: 140000,
      tipPaise: 10000,
      tipStaffName: "Bill Artist",
      customer: { name: "Bina Bill" },
    });
    expect(receipt?.items.map((i) => [i.name, i.pricePaise])).toEqual([
      ["Gel", 120000],
      ["Gel removal", 20000],
    ]);
    expect(receipt?.payments).toEqual([
      { method: "online", amountPaise: 50000 },
      { method: "upi", amountPaise: 80000 },
      { method: "cash", amountPaise: 20000 },
    ]);
    expect((receipt?.cgstPaise ?? 0) + (receipt?.sgstPaise ?? 0) + (receipt?.taxablePaise ?? 0) + (receipt?.roundOffPaise ?? 0)).toBe(140000);

    const booking = await getAdminBooking(id);
    expect(booking).toMatchObject({ status: "completed", toBill: false, bill: { id: bill.id, number: bill.number, totalPaise: 140000 } });
    expect(booking?.bill?.receiptPath).toBe(`/receipt/${bill.id}?k=${receiptKey(bill.id)}`);
  });

  it("uses today's menu price for a service added at the counter", async () => {
    const id = await pastVisit("12:00");
    await testSql`update services set price_paise = 35000 where id = ${ids.art}`;
    const bill = await closeBill(
      checkout(id, { items: [{ kind: "booked", position: 0 }, { kind: "service", serviceId: ids.art }], payments: [{ method: "card", amountPaise: 155000 }] }),
    );
    expect(bill.totalPaise).toBe(155000);
    await testSql`update services set price_paise = 30000 where id = ${ids.art}`;
  });

  it("can't be billed twice or reopened while billed; voiding frees it and the next bill gets the next number", async () => {
    const id = await pastVisit("14:00");
    const first = await closeBill(checkout(id, { payments: [{ method: "cash", amountPaise: 120000 }] }));
    await rejects(closeBill(checkout(id, { payments: [{ method: "cash", amountPaise: 120000 }] })), "already_billed");
    await expect(applyBookingAction({ bookingId: id, action: "reopen" })).rejects.toMatchObject({ code: "not_allowed" });

    await voidBill(first.id, owner.id, "Wrong payment method");
    await rejects(voidBill(first.id, owner.id, "again"), "not_allowed");
    expect(await getAdminBooking(id)).toMatchObject({ bill: null, toBill: true });

    const second = await closeBill(checkout(id, { payments: [{ method: "upi", amountPaise: 120000 }] }));
    const seq = (n: string) => Number(n.split("/")[2]);
    expect(seq(second.number)).toBe(seq(first.number) + 1);
    expect((await getReceipt(first.id))?.status).toBe("void");
  });

  it("keeps the front desk's discount within the salon's limit and asks for a reason", async () => {
    const id = await pastVisit("16:00");
    const pay = (amountPaise: number) => [{ method: "cash" as const, amountPaise }];
    await rejects(closeBill(checkout(id, { discount: { type: "percent", percent: 20 }, discountReason: "Friend", payments: pay(96000) })), "discount_too_high");
    await rejects(closeBill(checkout(id, { discount: { type: "percent", percent: 10 }, payments: pay(108000) })), "invalid_request");
    // The owner may give more.
    const bill = await closeBill(checkout(id, { discount: { type: "percent", percent: 20 }, discountReason: "Friend", payments: pay(96000), user: owner }));
    expect(bill.totalPaise).toBe(96000);
  });

  it("refuses payments that don't add up, or an online payment bigger than the bill", async () => {
    const id = await pastVisit("18:00", { paid: 50000 });
    await rejects(closeBill(checkout(id, { payments: [{ method: "cash", amountPaise: 60000 }] })), "payments_mismatch");
    await rejects(closeBill(checkout(id, { items: [{ kind: "custom", name: "Touch-up", pricePaise: 20000 }] })), "overpaid_online");
    await rejects(closeBill(checkout(id, { items: [{ kind: "booked", position: 5 }] })), "invalid_request");
  });

  it("won't bill a future visit, or a GST bill without a GSTIN", async () => {
    const future = await createAdminBooking({
      locationId: MAIN_STUDIO,
      serviceIds: [ids.gel],
      staffId: ids.a,
      date: DATE,
      startMinutes: timeToMinutes("19:30"),
      customer: { name: "Bina Bill", phone: PHONE },
      source: "phone",
      createdByUserId: owner.id,
    });
    await rejects(closeBill(checkout(future.id, { payments: [{ method: "cash", amountPaise: 120000 }] })), "not_allowed");

    await testSql`update settings set gstin = null`;
    const id = await pastVisit("15:00");
    await rejects(closeBill(checkout(id, { payments: [{ method: "cash", amountPaise: 120000 }] })), "billing_not_set_up");
    await testSql`update settings set gstin = '07AAACB1234C1Z5'`;
  });

  it("flags a visit marked done but not billed", async () => {
    const id = await pastVisit("09:00");
    await applyBookingAction({ bookingId: id, action: "complete" });
    expect(await getAdminBooking(id)).toMatchObject({ status: "completed", toBill: true, bill: null });
    // Before billing started for this salon, nothing is flagged.
    await testSql`update settings set billing_since = ${istToday()}`;
    expect((await getAdminBooking(id))?.toBill).toBe(false);
    await testSql`update settings set billing_since = '2000-01-01'`;
  });
});
