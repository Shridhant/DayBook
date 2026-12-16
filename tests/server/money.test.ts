import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { AdminError } from "@/server/admin/http";
import { closeBill, updateBillingSettings, voidBill, type CheckoutInput } from "@/server/billing";
import { closeDay, getDayMoney, getGstSummary, getTipsOwed, listBills, payTips, updateMoneySettings } from "@/server/money";
import { MAIN_STUDIO, testSql } from "../helpers/test-db";

/**
 * Money at the counter against the TEST database, on a day of its own (Tue 10 May 2022, IST), so no
 * other test's bills fall on it. Bookings are inserted directly; bills go through closeBill.
 */

const DAY = "2022-05-10";
const at = (time: string) => new Date(`${DAY}T${time}:00+05:30`);
const NOW = at("19:00");
const tag = `mn${Date.now().toString(36)}`;
const PHONES = ["8300000051", "8300000052", "8300000053"];
const ids: Record<string, string> = {};
const owner = { id: "", role: "owner" as const };
const desk = { id: "", role: "receptionist" as const };
let savedSettings: Record<string, unknown> = {};

async function visit(customer: string, from: string, to: string, opts: { paid?: number } = {}) {
  const [b] = await testSql<{ id: string }[]>`
    insert into bookings (code, customer_id, staff_id, starts_at, ends_at, status, source, total_paise)
    values (${`DB-${Math.random().toString(36).slice(2, 8).toUpperCase().replace(/[^A-Z0-9]/g, "Z")}`}, ${customer}, ${ids.a},
            ${at(from)}, ${at(to)}, 'confirmed', 'walk_in', 100000)
    returning id`;
  await testSql`
    insert into booking_items (booking_id, service_id, name_snapshot, price_snapshot_paise, duration_snapshot_min, position)
    values (${b.id}, ${ids.gel}, 'Gel', 100000, 60, 0)`;
  if (opts.paid) {
    await testSql`insert into payments (booking_id, rzp_order_id, rzp_payment_id, amount_paise, status, updated_at)
                  values (${b.id}, ${`order_${tag}_${from}`}, ${`pay_${tag}_${from}`}, ${opts.paid}, 'captured', ${at("09:00")})`;
  }
  return b.id;
}

const checkout = (bookingId: string, over: Partial<CheckoutInput>): CheckoutInput => ({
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

beforeAll(async () => {
  [savedSettings] = await testSql`
    select gst_mode, gstin, prices_include_gst, invoice_prefix, front_desk_max_discount_percent, billing_since, tips_payout, cash_float_paise
    from settings`;
  await testSql`update settings set billing_since = '2000-01-01'`;
  await updateBillingSettings({
    gstMode: "regular",
    gstin: "07AAACB1234C1Z5",
    legalName: null,
    billingAddress: null,
    pricesIncludeGst: true,
    sacCode: "999722",
    invoicePrefix: "MNY",
    frontDeskMaxDiscountPercent: 10,
  });
  await updateMoneySettings({ tipsPayout: "daily", cashFloatPaise: 200000 });
  const [cat] = await testSql`insert into service_categories (name, slug) values ('MN', ${`${tag}-cat`}) returning id`;
  const [gel] = await testSql`insert into services (category_id, name, slug, price_paise, duration_min)
                              values (${cat.id}, 'Gel', ${`${tag}-gel`}, 100000, 60) returning id`;
  const [a] = await testSql`insert into staff (name, slug) values ('Money Artist', ${`${tag}-a`}) returning id`;
  const [o] = await testSql`insert into users (name, email, role) values ('Owner', ${`${tag}-o@daybook.test`}, 'owner') returning id`;
  const [d] = await testSql`insert into users (name, email, role) values ('Desk', ${`${tag}-d@daybook.test`}, 'receptionist') returning id`;
  const customers = await testSql<{ id: string }[]>`
    insert into customers (name, phone) values ('Mona Cash', ${PHONES[0]}), ('Uma Upi', ${PHONES[1]}), ('Nisha Notbilled', ${PHONES[2]})
    returning id`;
  Object.assign(ids, { cat: cat.id, gel: gel.id, a: a.id, c1: customers[0].id, c2: customers[1].id, c3: customers[2].id });
  owner.id = o.id;
  desk.id = d.id;

  // Mona pays ₹1,000 in cash and tips ₹100; Uma paid ₹300 online, then ₹700 by UPI; Nisha isn't billed.
  const cash = await visit(ids.c1, "10:00", "11:00");
  const upi = await visit(ids.c2, "11:00", "12:00", { paid: 30000 });
  await visit(ids.c3, "12:00", "13:00");
  const first = await closeBill(checkout(cash, { tipPaise: 10000, tipStaffId: ids.a, payments: [{ method: "cash", amountPaise: 110000 }] }), at("11:05"));
  await closeBill(checkout(upi, { payments: [{ method: "upi", amountPaise: 70000 }] }), at("12:05"));
  // A mistake: Mona's bill is voided and made again, the same way.
  await voidBill(first.id, owner.id, "Wrong artist");
  await closeBill(checkout(cash, { tipPaise: 10000, tipStaffId: ids.a, payments: [{ method: "cash", amountPaise: 110000 }] }), at("13:30"));
});

afterAll(async () => {
  const booked = await testSql<{ id: string }[]>`select id from bookings where staff_id = ${ids.a}`;
  const bookingIds = booked.map((b) => b.id);
  if (bookingIds.length) {
    await testSql`delete from bills where booking_id in ${testSql(bookingIds)}`;
    await testSql`delete from payments where booking_id in ${testSql(bookingIds)}`;
    await testSql`delete from bookings where id in ${testSql(bookingIds)}`;
  }
  await testSql`delete from day_closes where date = ${DAY}`;
  await testSql`delete from tip_payouts where staff_id = ${ids.a}`;
  await testSql`delete from customers where phone in ${testSql(PHONES)}`;
  await testSql`delete from staff where id = ${ids.a}`;
  await testSql`delete from services where category_id = ${ids.cat}`;
  await testSql`delete from service_categories where id = ${ids.cat}`;
  await testSql`delete from users where id in ${testSql([owner.id, desk.id])}`;
  await testSql`update settings set ${testSql(savedSettings)}`;
  await Promise.all([testSql.end(), sql.end()]);
});

describe("end of day", () => {
  it("adds up the day's bills by method, leaves out void ones, and works out the drawer", async () => {
    const day = await getDayMoney(MAIN_STUDIO, DAY, NOW);
    expect(day.bills.map((b) => b.customerName)).toEqual(["Uma Upi", "Mona Cash"]);
    expect(day.voided.map((b) => b.voidReason)).toEqual(["Wrong artist"]);
    expect(day.taken).toEqual({ online: 30000, upi: 70000, cash: 110000, card: 0 });
    expect(day.counterPaise).toBe(180000);
    expect(day.billedPaise).toBe(200000);
    expect(day.tipsPaise).toBe(10000);
    expect(day.gstPaise).toBe(day.billedPaise - day.taxablePaise);
    expect(day.tips).toEqual([{ staffId: ids.a, name: "Money Artist", tipsPaise: 10000 }]);
    expect(day.onlineCapturedPaise).toBeGreaterThanOrEqual(30000);
    // ₹2,000 float + ₹1,100 cash − ₹100 tip handed to the artist.
    expect(day.drawer).toEqual({ floatPaise: 200000, cashTakenPaise: 110000, tipsPaidOutPaise: 10000, expectedPaise: 300000 });
    expect(day.notBilled.map((n) => n.customerName)).toEqual(["Nisha Notbilled"]);
    expect(day.close).toBeNull();
  });

  it("closes the day: the front desk only today, a difference needs a note, closing again replaces it", async () => {
    await rejects(closeDay({ locationId: MAIN_STUDIO, date: "2022-05-09", countedPaise: 0, note: null, user: desk }, NOW), "forbidden");
    await rejects(closeDay({ locationId: MAIN_STUDIO, date: "2022-05-11", countedPaise: 0, note: null, user: owner }, NOW), "invalid_request");
    await rejects(closeDay({ locationId: MAIN_STUDIO, date: DAY, countedPaise: 299000, note: null, user: desk }, NOW), "invalid_request");

    const short = await closeDay({ locationId: MAIN_STUDIO, date: DAY, countedPaise: 299000, note: "₹10 note missing", user: desk }, NOW);
    expect(short).toMatchObject({ expectedPaise: 300000, countedPaise: 299000, overShortPaise: -1000, note: "₹10 note missing", closedByName: "Desk" });

    const recount = await closeDay({ locationId: MAIN_STUDIO, date: DAY, countedPaise: 300000, note: null, user: owner }, NOW);
    expect(recount).toMatchObject({ overShortPaise: 0, note: null, closedByName: "Owner" });
    const [{ count }] = await testSql<{ count: number }[]>`select count(*)::int from day_closes where date = ${DAY}`;
    expect(count).toBe(1);
  });
});

describe("tips paid later", () => {
  it("keeps tips in the drawer and adds up what each artist is owed until paid", async () => {
    await updateMoneySettings({ tipsPayout: "later", cashFloatPaise: 200000 });
    try {
      const day = await getDayMoney(MAIN_STUDIO, DAY, NOW);
      expect(day.drawer).toMatchObject({ tipsPaidOutPaise: 0, expectedPaise: 310000 });

      const owed = (await getTipsOwed(NOW)).find((t) => t.staffId === ids.a);
      expect(owed).toMatchObject({ owedPaise: 10000, since: null });

      await rejects(payTips({ staffId: ids.a, amountPaise: 5000, userId: owner.id }, NOW), "changed");
      await expect(payTips({ staffId: ids.a, amountPaise: 10000, userId: owner.id }, NOW)).resolves.toEqual({ amountPaise: 10000 });
      expect((await getTipsOwed(NOW)).find((t) => t.staffId === ids.a)).toBeUndefined();
      await rejects(payTips({ staffId: ids.a, amountPaise: 10000, userId: owner.id }, NOW), "not_allowed");
    } finally {
      await updateMoneySettings({ tipsPayout: "daily", cashFloatPaise: 200000 });
    }
  });
});

describe("bills and GST", () => {
  it("lists bills with filters and totals that leave out void bills", async () => {
    const all = await listBills({ from: DAY, to: DAY, locationId: null, status: null, method: null, q: null }, 1);
    expect(all.total).toBe(3);
    expect(all.totals).toMatchObject({ bills: 2, voided: 1, totalPaise: 200000, tipsPaise: 10000 });
    expect(all.rows[0].customerName).toBe("Mona Cash"); // newest first

    const cash = await listBills({ from: DAY, to: DAY, locationId: null, status: "closed", method: "cash", q: null }, 1);
    expect(cash.rows.map((b) => b.customerName)).toEqual(["Mona Cash"]);
    const search = await listBills({ from: DAY, to: DAY, locationId: null, status: null, method: null, q: "uma" }, 1);
    expect(search.rows.map((b) => b.customerName)).toEqual(["Uma Upi"]);
    const phone = await listBills({ from: DAY, to: DAY, locationId: null, status: "void", method: null, q: PHONES[0].slice(-5) }, 1);
    expect(phone.rows.map((b) => b.status)).toEqual(["void"]);
  });

  it("summarises the financial year by month, with the number series and void numbers", async () => {
    const months = await getGstSummary(2022);
    expect(months.map((m) => m.month)[0]).toBe("2022-04");
    const may = months.find((m) => m.month === "2022-05");
    expect(may).toMatchObject({ bills: 2, totalPaise: 200000 });
    expect(may?.series[0].voidNumbers).toHaveLength(1);
    expect(may?.series[0].firstNumber).toMatch(/^MNY\/2223\/\d{4}$/);
    expect(may?.series[0].voidNumbers[0]).toBe(may?.series[0].firstNumber);
    expect((may?.cgstPaise ?? 0) + (may?.sgstPaise ?? 0) + (may?.taxablePaise ?? 0)).toBe(200000);
  });
});
