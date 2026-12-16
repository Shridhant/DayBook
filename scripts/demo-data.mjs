// Fills the demo database with realistic activity: about six months of history (so Reports show
// growth, regulars, no-shows and lapsed clients, and every past visit has a bill paid by UPI, cash
// or card) and two weeks ahead (calendar, bookings list, staff portal and notifications look like
// a busy salon during a pitch), plus two months of attendance.
//
// Re-runnable: removes only what it created before (customers with phones 99999xxxxx, which no
// real Indian number uses here) and never touches other bookings. Run `npm run db:seed` first for
// the catalog and artists. Uses DATABASE_URL (the demo database). Never for a real salon.
import { randomUUID } from "node:crypto";
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set (expected in .env.local).");
  process.exit(1);
}
if (process.env.NODE_ENV === "production") {
  console.error("Refusing to write demo data with NODE_ENV=production.");
  process.exit(1);
}
console.log(`→ Writing demo data to ${new URL(url).hostname}`);

const DAYS_BACK = 182;
const DAYS_AHEAD = 14;
const ATTENDANCE_DAYS = 60;
const CUSTOMERS = 320;
const PHONE_PREFIX = "99999";
const IST_OFFSET_MS = 330 * 60_000;
const HOUR = 3_600_000;

/* ---------- Deterministic randomness (same demo all day, different tomorrow) ---------- */

function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const now = new Date();
const todayIst = new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
const random = mulberry32(Number(todayIst.replaceAll("-", "")));
const pick = (list) => list[Math.floor(random() * list.length)];
const chance = (p) => random() < p;

/* ---------- IST helpers (plain JS: this script runs outside the app) ---------- */

const addDays = (key, n) => new Date(Date.parse(`${key}T00:00:00Z`) + n * 24 * HOUR).toISOString().slice(0, 10);
const weekday = (key) => new Date(`${key}T00:00:00Z`).getUTCDay();
const istInstant = (key, minutes) => new Date(Date.parse(`${key}T00:00:00Z`) + minutes * 60_000 - IST_OFFSET_MS);
const toMinutes = (time) => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};

/* ---------- Demo people ---------- */

const FIRST = ["Aanya", "Ishita", "Kriti", "Nisha", "Priya", "Sneha", "Tanvi", "Diya", "Kavya", "Riddhi", "Simran", "Mehak",
  "Aditi", "Neha", "Pooja", "Shreya", "Trisha", "Zoya", "Ananya", "Sakshi", "Radhika", "Muskan", "Isha", "Tara",
  "Naina", "Avni", "Roshni", "Khushi", "Vani", "Rhea"];
const LAST = ["Malhotra", "Bansal", "Arora", "Khanna", "Gupta", "Sethi", "Chopra", "Kapoor", "Mehta", "Singh", "Batra",
  "Ahuja", "Jain", "Saxena", "Bhatia", "Oberoi", "Verma", "Dutta", "Kohli", "Sood"];
const NOTES = ["Almond shape, nude base please", "First time with extensions", "Wedding on Saturday!", "Allergic to some acetone removers",
  "Bringing a reference photo", "Short square, matte finish", "Running 10 min late sometimes, sorry!", "Pastel French tips"];

/* ---------- Bills (the same maths as lib/billing.ts) ---------- */

const GST_RATE = 18;
const percentOf = (amount, percent) => Math.floor((amount * percent + 50) / 100);
const roundToRupee = (amount) => Math.floor((amount + 50) / 100) * 100;

function spread(total, amounts) {
  const sum = amounts.reduce((s, a) => s + a, 0);
  if (sum === 0 || total === 0) return amounts.map(() => 0);
  const exact = amounts.map((a) => (a * total) / sum);
  const parts = exact.map(Math.floor);
  let left = total - parts.reduce((s, p) => s + p, 0);
  const order = exact.map((e, i) => ({ i, rest: e - Math.floor(e) })).sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of order) {
    if (left === 0) break;
    parts[i] += 1;
    left -= 1;
  }
  return parts;
}

function lineTax(amount, rules) {
  if (rules.gst_mode !== "regular") return { taxable: amount, tax: 0 };
  if (rules.prices_include_gst) {
    const taxable = Math.floor((amount * 100 + (100 + GST_RATE) / 2) / (100 + GST_RATE));
    return { taxable, tax: amount - taxable };
  }
  return { taxable: amount, tax: percentOf(amount, GST_RATE) };
}

function billNumber(prefix, fy, seq) {
  const yy = (n) => String(n % 100).padStart(2, "0");
  return `${prefix}/${yy(fy)}${yy(fy + 1)}/${String(seq).padStart(4, "0")}`;
}

/** Financial year (April–March) of an IST date key, as the year it starts in. */
function financialYear(key) {
  const [year, month] = key.split("-").map(Number);
  return month >= 4 ? year : year - 1;
}

/**
 * A bill for every visit marked done: checked out a few minutes after it ended, sometimes with a
 * discount or a tip, paid by UPI mostly, then cash, then card (now and then split). Oldest first,
 * so numbers run in order.
 */
function makeBills(rows, rulesOf, closedBy) {
  const out = { bills: [], items: [], payments: [] };
  const paidOnline = new Map(rows.payments.map((p) => [p.booking_id, p.amount_paise - p.refunded_paise]));
  const done = rows.bookings.filter((b) => b.status === "completed").sort((a, b) => a.ends_at - b.ends_at);
  for (const booking of done) {
    const closedAt = new Date(booking.ends_at.getTime() + (5 + Math.floor(random() * 15)) * 60_000);
    if (closedAt > now) continue;
    const rules = rulesOf(booking.location_id);
    const lines = rows.items.filter((i) => i.booking_id === booking.id).sort((a, b) => a.position - b.position);
    const prices = lines.map((l) => l.price_snapshot_paise);
    const subtotal = prices.reduce((s, p) => s + p, 0);
    const online = paidOnline.get(booking.id) ?? 0;
    let discount = chance(0.08) ? percentOf(subtotal, pick([5, 10])) : 0;
    if (subtotal - discount < online) discount = 0;
    const shares = spread(discount, prices);
    const taxed = lines.map((l, i) => ({ ...l, discount: shares[i], ...lineTax(l.price_snapshot_paise - shares[i], rules) }));
    const taxable = taxed.reduce((s, l) => s + l.taxable, 0);
    const tax = taxed.reduce((s, l) => s + l.tax, 0);
    const cgst = Math.ceil(tax / 2);
    const total = roundToRupee(taxable + tax);
    const tip = chance(0.15) ? pick([5000, 10000, 10000, 20000, 30000]) : 0;
    const due = total + tip - online;
    if (due < 0) continue; // would need a refund first, as at a real checkout

    const id = randomUUID();
    const key = new Date(closedAt.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
    out.bills.push({
      id,
      booking_id: booking.id,
      location_id: booking.location_id,
      customer_id: booking.customer_id,
      number: "",
      fy: financialYear(key),
      seq: 0,
      gst_mode: rules.gst_mode,
      gstin: rules.gst_mode === "none" ? null : rules.gstin,
      legal_name: rules.legal_name,
      billing_address: rules.billing_address,
      sac_code: rules.sac_code,
      prices_include_gst: rules.prices_include_gst,
      gst_rate_percent: rules.gst_mode === "regular" ? GST_RATE : 0,
      subtotal_paise: subtotal,
      discount_paise: discount,
      discount_reason: discount ? pick(["Regular client", "Festive offer", "Took longer than planned"]) : null,
      taxable_paise: taxable,
      cgst_paise: cgst,
      sgst_paise: tax - cgst,
      round_off_paise: total - (taxable + tax),
      total_paise: total,
      tip_paise: tip,
      tip_staff_id: tip ? booking.staff_id : null,
      closed_at: closedAt,
      closed_by: closedBy,
      created_at: closedAt,
      updated_at: closedAt,
    });
    taxed.forEach((l, position) =>
      out.items.push({
        bill_id: id,
        position,
        service_id: l.service_id,
        staff_id: booking.staff_id,
        name: l.name_snapshot,
        price_paise: l.price_snapshot_paise,
        discount_paise: l.discount,
        taxable_paise: l.taxable,
        tax_paise: l.tax,
      }),
    );
    if (online > 0) out.payments.push({ bill_id: id, method: "online", amount_paise: online });
    if (due > 0) {
      const method = chance(0.6) ? "upi" : chance(0.7) ? "cash" : "card";
      if (method !== "card" && due >= 100000 && chance(0.06)) {
        const cash = Math.floor(due / 2 / 10000) * 10000;
        out.payments.push({ bill_id: id, method: "cash", amount_paise: cash }, { bill_id: id, method: "upi", amount_paise: due - cash });
      } else {
        out.payments.push({ bill_id: id, method, amount_paise: due });
      }
    }
  }
  return out;
}

const sql = postgres(url, { max: 1, onnotice: () => {} });

try {
  const [settings] = await sql`select booking_amount_type, booking_amount_fixed_paise, booking_amount_percent from settings`;
  const staff = await sql`select id, name, slug from staff where active order by sort_order`;
  if (staff.length === 0) throw new Error("No artists found. Run `npm run db:seed` first.");
  const services = await sql`select id, name, price_paise, duration_min, booking_amount_override_paise from services where active`;
  const skills = await sql`select staff_id, service_id from staff_services`;
  const shifts = await sql`select staff_id, location_id, weekday, starts_at::text, ends_at::text from staff_shifts`;
  const hours = await sql`select location_id, weekday from opening_hours`;
  const openDays = new Set(hours.map((h) => `${h.location_id} ${h.weekday}`));
  const studios = await sql`select id, gstin, billing_address, address, invoice_prefix from locations where active`;
  const studioPrices = await sql`select service_id, location_id, price_paise from service_location_prices`;
  /** A service at what this studio charges for it. */
  const pricedAt = (service, locationId) => ({
    ...service,
    price_paise: studioPrices.find((p) => p.service_id === service.id && p.location_id === locationId)?.price_paise ?? service.price_paise,
  });
  const serviceById = new Map(services.map((s) => [s.id, s]));
  const skillsOf = (staffId) => skills.filter((k) => k.staff_id === staffId).map((k) => serviceById.get(k.service_id)).filter(Boolean);
  const french = services.find((s) => /french|chrome/i.test(s.name));
  const admin = (await sql`select id from users where role in ('owner', 'receptionist') order by role limit 1`)[0];
  let [billing] = await sql`
    select gst_mode, gstin, legal_name, billing_address, prices_include_gst, sac_code, invoice_prefix from settings`;
  if (billing.gst_mode !== "none" && !billing.gstin) {
    // Checkout is blocked without a GSTIN; a sample one (Delhi) lets the demo bill. Change it in Settings.
    [billing] = await sql`
      update settings set gstin = '07AABCD1234E1Z5'
      returning gst_mode, gstin, legal_name, billing_address, prices_include_gst, sac_code, invoice_prefix`;
    console.log("  Set a sample GSTIN (07AABCD1234E1Z5) so demo visits can be billed.");
  }

  /** The billing rules with this studio's own details over the salon's (as server/billing.ts does). */
  function billingAt(locationId) {
    const studio = studios.find((s) => s.id === locationId);
    return {
      ...billing,
      gstin: studio?.gstin ?? billing.gstin,
      billing_address: studio?.billing_address ?? billing.billing_address ?? studio?.address ?? null,
      invoice_prefix: studio?.invoice_prefix ?? billing.invoice_prefix,
    };
  }

  /** Same rule as lib/pricing.ts: largest override, else the settings rule, capped at the total. */
  function amountDueNow(items) {
    const total = items.reduce((s, i) => s + i.price_paise, 0);
    const overrides = items.map((i) => i.booking_amount_override_paise).filter((v) => v !== null);
    let amount;
    if (overrides.length) amount = Math.max(...overrides);
    else if (settings.booking_amount_type === "fixed") amount = settings.booking_amount_fixed_paise;
    else amount = Math.max(1000, Math.round((total * settings.booking_amount_percent) / 100 / 1000) * 1000);
    return Math.min(amount, total);
  }

  const codes = new Set((await sql`select code from bookings`).map((r) => r.code));
  const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
  function code() {
    for (;;) {
      let c = "DB-";
      for (let i = 0; i < 6; i++) c += ALPHABET[Math.floor(random() * ALPHABET.length)];
      if (!codes.has(c)) {
        codes.add(c);
        return c;
      }
    }
  }

  await sql.begin(async (tx) => {
    // Remove the previous demo run (refunds/notifications/items cascade or are removed here).
    const old = await tx`select b.id from bookings b join customers c on c.id = b.customer_id where c.phone like ${`${PHONE_PREFIX}%`}`;
    if (old.length) {
      const ids = old.map((r) => r.id);
      await tx`delete from notifications where booking_id in ${tx(ids)}`;
      await tx`delete from email_outbox where exists (select 1 from unnest(${ids}::text[]) as id where dedupe_key like '%' || id || '%')`;
      await tx`delete from bills where booking_id in ${tx(ids)}`;
      await tx`delete from refunds where booking_id in ${tx(ids)}`;
      await tx`delete from payments where booking_id in ${tx(ids)}`;
      await tx`delete from booking_items where booking_id in ${tx(ids)}`;
      await tx`delete from bookings where id in ${tx(ids)}`;
    }
    await tx`delete from customers where phone like ${`${PHONE_PREFIX}%`}`;
    await tx`delete from staff_leave where reason like '[demo]%'`;
    await tx`delete from notifications where dedupe_key like 'demo:%'`;

    // Clients arrive over time (`joins` = first day they can book) with a habit: a few regulars
    // book often, most come now and then. Some regulars stop coming (`leaves`), so Reports has
    // lapsed clients to win back.
    const customers = [];
    for (let i = 0; i < CUSTOMERS; i++) {
      const name = `${pick(FIRST)} ${pick(LAST)}`;
      const email = chance(0.75) ? `${name.toLowerCase().replace(/[^a-z]+/g, ".")}@example.com` : null;
      const joins = i < 70 ? -DAYS_BACK : -DAYS_BACK + Math.floor(random() * (DAYS_BACK + DAYS_AHEAD));
      const weight = chance(0.18) ? 6 : chance(0.4) ? 2 : 1;
      const leaves = weight > 1 && chance(0.2) ? -Math.floor(50 + random() * 100) : Infinity;
      customers.push({ id: randomUUID(), name, email, phone: `${PHONE_PREFIX}${String(i + 1).padStart(5, "0")}`, joins, weight, leaves });
    }
    const customerRows = customers.map((c) => ({
      id: c.id,
      name: c.name,
      phone: c.phone,
      email: c.email,
      created_at: istInstant(addDays(todayIst, Math.max(-DAYS_BACK, c.joins)), 9 * 60),
    }));
    for (let i = 0; i < customerRows.length; i += 500) await tx`insert into customers ${tx(customerRows.slice(i, i + 500))}`;
    /** A client for a booking on `offset` (days from today), weighted by habit. */
    function clientFor(offset) {
      const able = customers.filter((c) => c.joins <= offset && offset < c.leaves);
      const total = able.reduce((s, c) => s + c.weight, 0);
      let r = random() * total;
      for (const c of able) if ((r -= c.weight) < 0) return c;
      return able[0] ?? customers[0];
    }

    // Leave first, so bookings avoid it: one approved (shows on the calendar), one waiting for the front desk.
    const [onLeave, asking] = [staff[2] ?? staff[0], staff[1] ?? staff[0]];
    const leaveDay = addDays(todayIst, 5);
    await tx`
      insert into staff_leave (staff_id, starts_at, ends_at, reason, status)
      values (${onLeave.id}, ${istInstant(leaveDay, 0)}, ${istInstant(addDays(leaveDay, 1), 0)}, '[demo] Family function', 'approved')`;
    const askDay = addDays(todayIst, 9);
    const [request] = await tx`
      insert into staff_leave (staff_id, starts_at, ends_at, reason, status)
      values (${asking.id}, ${istInstant(askDay, 14 * 60)}, ${istInstant(askDay, 18 * 60)}, '[demo] Doctor appointment', 'requested')
      returning id`;
    await tx`
      insert into notifications (type, title, body, staff_leave_id, dedupe_key)
      values ('leave_requested', ${`Leave request: ${asking.name}`}, 'Doctor appointment', ${request.id}, ${`demo:leave:${request.id}`})`;

    // Real (non-demo) bookings and approved leave block time, so demo rows never clash with them.
    const busy = await tx`
      select staff_id, starts_at, ends_at from bookings
      where status in ('pending', 'confirmed', 'completed')
      union all
      select staff_id, starts_at, ends_at from staff_leave where status = 'approved'`;
    const closures = await tx`select date::text, location_id from salon_closures`;
    const isOpen = (locationId, day) =>
      studios.some((s) => s.id === locationId) &&
      openDays.has(`${locationId} ${weekday(day)}`) &&
      !closures.some((c) => c.date === day && (c.location_id === null || c.location_id === locationId));
    const isFree = (staffId, start, end) => !busy.some((x) => x.staff_id === staffId && x.starts_at < end && x.ends_at > start);

    let created = 0;
    const recentOnline = [];
    const rows = { bookings: [], items: [], payments: [], refunds: [] };
    for (let offset = -DAYS_BACK; offset <= DAYS_AHEAD; offset++) {
      const day = addDays(todayIst, offset);
      const wd = weekday(day);
      // The past grows steadily towards today (the salon is doing well); the future thins out
      // (people book a few days ahead). Weekends are busier, Tuesdays quieter.
      const weekend = wd === 0 || wd === 6;
      const growth = 0.36 + 0.26 * ((offset + DAYS_BACK) / DAYS_BACK);
      const fill = (offset < 0 ? growth : Math.max(0.18, 0.7 - offset * 0.04)) + (weekend ? 0.12 : wd === 2 ? -0.08 : 0);
      // No-shows fall over time as more clients pay a booking amount online.
      const noShowRate = offset < 0 ? 0.11 - 0.05 * ((offset + DAYS_BACK) / DAYS_BACK) : 0;

      for (const artist of staff) {
        const can = skillsOf(artist.id);
        if (can.length === 0) continue;
        for (const shift of shifts.filter((s) => s.staff_id === artist.id && s.weekday === wd && isOpen(s.location_id, day))) {
          let cursor = toMinutes(shift.starts_at) + (chance(0.5) ? 0 : 30);
          const end = toMinutes(shift.ends_at);
          while (cursor < end) {
            // Evenings and lunchtime fill first.
            const hour = Math.floor(cursor / 60);
            const peak = hour >= 17 ? 0.1 : hour >= 12 && hour < 14 ? 0.05 : hour < 12 ? -0.08 : 0;
            if (!chance(fill + peak)) {
              cursor += pick([30, 45, 60]);
              continue;
            }
            const main = pick(can);
            const items = [main];
            if (french && main.id !== french.id && /gel|extension/i.test(main.name) && can.includes(french) && chance(0.3)) items.push(french);
            for (const [i, item] of items.entries()) items[i] = pricedAt(item, shift.location_id);
            const minutes = items.reduce((s, i) => s + i.duration_min, 0);
            if (cursor + minutes > end) break;

            const startsAt = istInstant(day, cursor);
            const endsAt = istInstant(day, cursor + minutes);
            if (!isFree(artist.id, startsAt, endsAt)) {
              cursor += 30;
              continue;
            }
            const past = endsAt < now;
            // Online grows over the months; walk-ins only exist for times that have already started.
            const onlineShare = 0.45 + 0.2 * ((offset + DAYS_BACK) / (DAYS_BACK + DAYS_AHEAD));
            const source = chance(onlineShare) ? "online" : startsAt <= now && chance(0.6) ? "walk_in" : "phone";
            const customer = clientFor(offset);
            const total = items.reduce((s, i) => s + i.price_paise, 0);
            const dueNow = source === "online" ? amountDueNow(items) : 0;
            // How far ahead: mostly 1–7 days, some same day, a few planners weeks out.
            const leadHours = chance(0.12) ? 2 + random() * 8 : chance(0.85) ? 20 + random() * 150 : 170 + random() * 400;
            const createdAt =
              source === "walk_in"
                ? new Date(startsAt.getTime() - 10 * 60_000)
                : new Date(Math.min(now.getTime() - 60_000, startsAt.getTime() - leadHours * HOUR));
            let status = past ? (chance(source === "online" ? noShowRate * 0.6 : noShowRate) ? "no_show" : "completed") : "confirmed";
            if (chance(0.045)) status = "cancelled";

            const id = randomUUID();
            const cancelledAt = status === "cancelled" ? new Date(Math.min(now.getTime(), createdAt.getTime() + 2 * HOUR)) : null;
            rows.bookings.push({
              id,
              code: code(),
              customer_id: customer.id,
              customer_email: source === "online" ? customer.email : null,
              staff_id: artist.id,
              location_id: shift.location_id,
              starts_at: startsAt,
              ends_at: endsAt,
              status,
              source,
              total_paise: total,
              amount_due_now_paise: dueNow,
              notes: source === "online" && chance(0.2) ? pick(NOTES) : null,
              cancelled_at: cancelledAt,
              cancel_reason: cancelledAt ? "Customer asked to cancel" : null,
              created_by_user_id: source === "online" ? null : (admin?.id ?? null),
              created_at: createdAt,
              updated_at: createdAt,
            });
            for (const [position, item] of items.entries()) {
              rows.items.push({
                booking_id: id,
                service_id: item.id,
                name_snapshot: item.name,
                price_snapshot_paise: item.price_paise,
                duration_snapshot_min: item.duration_min,
                position,
              });
            }
            if (source === "online" && dueNow > 0) {
              // Demo payments: they look real in the admin, but their ids don't exist at Razorpay,
              // so refunding one shows "Refund failed". Use a real test-mode booking to demo refunds.
              const ref = Math.random().toString(36).slice(2, 12);
              const refunded = status === "cancelled";
              const paymentId = randomUUID();
              rows.payments.push({
                id: paymentId,
                booking_id: id,
                rzp_order_id: `order_demo${ref}`,
                rzp_payment_id: `pay_demo${ref}`,
                amount_paise: dueNow,
                status: "captured",
                refunded_paise: refunded ? dueNow : 0,
                created_at: createdAt,
                updated_at: createdAt,
              });
              if (refunded) {
                rows.refunds.push({
                  payment_id: paymentId,
                  booking_id: id,
                  amount_paise: dueNow,
                  status: "processed",
                  rzp_refund_id: `rfnd_demo${ref}`,
                  source: "auto",
                  reason: "Customer cancelled in time",
                  created_at: cancelledAt,
                  updated_at: cancelledAt,
                });
              }
              if (status === "confirmed" && createdAt > new Date(now.getTime() - 48 * HOUR)) recentOnline.push({ id, customer, artist, items, createdAt });
            }
            created++;
            cursor += minutes + pick([0, 0, 15, 30]);
          }
        }
      }
    }

    // Bulk inserts: one statement per 500 rows instead of one per row (the demo DB is remote).
    for (const [table, list] of [["bookings", rows.bookings], ["booking_items", rows.items], ["payments", rows.payments], ["refunds", rows.refunds]]) {
      for (let i = 0; i < list.length; i += 500) await tx`insert into ${tx(table)} ${tx(list.slice(i, i + 500))}`;
    }

    const bills = makeBills(rows, billingAt, admin?.id ?? null);
    // Each studio numbers its own: from 1 in a financial year that has no other bills, else after the last one.
    const series = Map.groupBy(bills.bills, (b) => `${b.location_id} ${b.fy}`);
    for (const list of series.values()) {
      const { location_id: locationId, fy } = list[0];
      const [{ others }] = await tx`
        select count(*)::int as others from bills bl join customers c on c.id = bl.customer_id
        where bl.location_id = ${locationId} and bl.fy = ${fy} and c.phone not like ${`${PHONE_PREFIX}%`}`;
      const [counter] = await tx`select last_number from invoice_counters where location_id = ${locationId} and fy = ${fy}`;
      let seq = others > 0 ? (counter?.last_number ?? 0) : 0;
      for (const bill of list) {
        seq += 1;
        bill.seq = seq;
        bill.number = billNumber(billingAt(locationId).invoice_prefix, fy, seq);
      }
      await tx`insert into invoice_counters (location_id, fy, last_number) values (${locationId}, ${fy}, ${seq}) on conflict (location_id, fy) do update set last_number = ${seq}`;
    }
    for (const [table, list] of [["bills", bills.bills], ["bill_items", bills.items], ["bill_payments", bills.payments]]) {
      for (let i = 0; i < list.length; i += 500) await tx`insert into ${tx(table)} ${tx(list.slice(i, i + 500))}`;
    }

    // Two months of clock-ins up to now. Ones made by a real tap or correction are kept.
    await tx`delete from attendance where in_by is null and out_by is null`;
    await tx`delete from attendance_rota`;
    const planned = await tx`
      select sh.staff_id, to_char(d, 'YYYY-MM-DD') as date, min(sh.starts_at)::text as starts_at, max(sh.ends_at)::text as ends_at,
             (array_agg(sh.location_id order by sh.starts_at))[1] as location_id,
             exists (select 1 from attendance a where a.staff_id = sh.staff_id and a.date = d::date) as kept,
             exists (select 1 from staff_leave l where l.staff_id = sh.staff_id and l.status = 'approved'
                     and l.starts_at < (d::date + max(sh.ends_at)) at time zone 'Asia/Kolkata'
                     and l.ends_at > (d::date + min(sh.starts_at)) at time zone 'Asia/Kolkata') as on_leave
      from generate_series(${addDays(todayIst, -ATTENDANCE_DAYS)}::date, ${todayIst}::date, interval '1 day') d
      cross join lateral staff_shifts_on(d::date) sh join staff st on st.id = sh.staff_id and st.active
      where not exists (select 1 from salon_closures c where c.date = d::date and (c.location_id is null or c.location_id = sh.location_id))
      group by sh.staff_id, d`;
    const rota = planned.filter((p) => p.date < todayIst).map(({ staff_id, date, starts_at, ends_at }) => ({ staff_id, date, starts_at, ends_at }));
    for (let i = 0; i < rota.length; i += 500) await tx`insert into attendance_rota ${tx(rota.slice(i, i + 500))}`;
    await tx`update settings set attendance_recorded_to = ${todayIst}::date - 1`;

    const visited = new Set(rows.bookings.map((b) => `${b.staff_id} ${new Date(b.starts_at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10)}`));
    const clockIns = [];
    for (const p of planned) {
      if (p.kept || p.on_leave || (!visited.has(`${p.staff_id} ${p.date}`) && chance(0.3))) continue;
      const late = chance(0.12) ? 12 + Math.floor(random() * 35) : Math.floor(random() * 16) - 10;
      const inAt = istInstant(p.date, toMinutes(p.starts_at) + late);
      const outAt = istInstant(p.date, Math.min(1439, toMinutes(p.ends_at) + Math.floor(random() * 20) - 2));
      if (inAt > now) continue;
      const desk = chance(0.04);
      const away = !desk && chance(0.02);
      const left = outAt <= now && !chance(0.02); // a few forget to clock out
      clockIns.push({
        staff_id: p.staff_id,
        date: p.date,
        location_id: p.location_id,
        in_at: inAt,
        in_via: desk ? "desk" : "self",
        in_place: desk ? null : away ? "away" : "near",
        in_distance_m: desk ? null : away ? 900 + Math.floor(random() * 4000) : Math.floor(random() * 90),
        out_at: left ? outAt : null,
        out_via: left ? "self" : null,
        out_place: left ? "near" : null,
        out_distance_m: left ? Math.floor(random() * 90) : null,
      });
    }
    for (let i = 0; i < clockIns.length; i += 500) await tx`insert into attendance ${tx(clockIns.slice(i, i + 500))}`;

    // A few recent "new booking" alerts so the bell has something to show.
    for (const r of recentOnline.slice(-5)) {
      await tx`
        insert into notifications (type, title, body, booking_id, dedupe_key, created_at)
        values ('booking_confirmed', ${`New booking: ${r.customer.name}`}, ${`${r.items.map((i) => i.name).join(", ")} with ${r.artist.name}`},
                ${r.id}, ${`demo:confirmed:${r.id}`}, ${r.createdAt})`;
    }

    console.log(`✓ Demo data: ${created} bookings over ${DAYS_BACK + DAYS_AHEAD + 1} days, ${bills.bills.length} bills, ${CUSTOMERS} customers, leave, ${clockIns.length} clock-ins and alerts.`);
  });
} finally {
  await sql.end();
}
