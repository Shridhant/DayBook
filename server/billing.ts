import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import {
  billNumber,
  computeBill,
  financialYear,
  GST_RATE_PERCENT,
  maxDiscountPaise,
  type BillDiscount,
  type CounterMethod,
  type GstMode,
  type PaymentMethod,
} from "@/lib/billing";
import type { BookingStatus } from "@/lib/booking-status";
import { tooEarly } from "@/lib/booking-status";
import { sql } from "@/lib/db";
import { env } from "@/lib/env";
import { formatINR, sumPaise } from "@/lib/money";
import { istToday, toIst, type DateKey } from "@/lib/time";
import type { StaffRole } from "@/lib/auth-schema";
import { AdminError, notFound } from "./admin/http";
import { getBookingPlace, type BookingPlace } from "./locations";

/**
 * Billing at the counter (AGENTS.md §7 "Billing"): the front desk checks a visit out, which
 * saves a numbered bill and marks the booking completed in one transaction. The maths is
 * lib/billing.ts; here prices come from the database (booking snapshots, the current menu for
 * services added at the counter), never from the client.
 */

export type BillingSettings = {
  gstMode: GstMode;
  gstin: string | null;
  legalName: string | null;
  billingAddress: string | null;
  pricesIncludeGst: boolean;
  sacCode: string;
  invoicePrefix: string;
  frontDeskMaxDiscountPercent: number;
  billingSince: DateKey;
};

type SettingsRow = {
  gst_mode: GstMode;
  gstin: string | null;
  legal_name: string | null;
  billing_address: string | null;
  prices_include_gst: boolean;
  sac_code: string;
  invoice_prefix: string;
  front_desk_max_discount_percent: number;
  billing_since: string;
};

const settingsColumns = sql`gst_mode, gstin, legal_name, billing_address, prices_include_gst, sac_code, invoice_prefix,
  front_desk_max_discount_percent, to_char(billing_since, 'YYYY-MM-DD') as billing_since`;

function toSettings(s: SettingsRow): BillingSettings {
  return {
    gstMode: s.gst_mode,
    gstin: s.gstin,
    legalName: s.legal_name,
    billingAddress: s.billing_address,
    pricesIncludeGst: s.prices_include_gst,
    sacCode: s.sac_code,
    invoicePrefix: s.invoice_prefix,
    frontDeskMaxDiscountPercent: s.front_desk_max_discount_percent,
    billingSince: s.billing_since,
  };
}

/**
 * The settings a studio bills with: the salon's, with the studio's own GSTIN, address and number
 * prefix where it has them (AGENTS.md §7 "Locations"). Registered or not is salon-wide.
 */
export async function getStudioBilling(db: Sql | TransactionSql, locationId: string): Promise<BillingSettings> {
  const [row] = await db<SettingsRow[]>`
    select s.gst_mode, coalesce(l.gstin, s.gstin) as gstin, s.legal_name,
           coalesce(l.billing_address, s.billing_address, l.address) as billing_address,
           s.prices_include_gst, s.sac_code, coalesce(l.invoice_prefix, s.invoice_prefix) as invoice_prefix,
           s.front_desk_max_discount_percent, to_char(s.billing_since, 'YYYY-MM-DD') as billing_since
    from settings s cross join locations l where l.id = ${locationId}`;
  if (!row) throw notFound("Studio");
  return toSettings(row);
}

/** The salon's own settings, for the Settings page. Bills use `getStudioBilling`. */
export async function getBillingSettings(): Promise<BillingSettings> {
  const [row] = await sql<SettingsRow[]>`select ${settingsColumns} from settings`;
  return toSettings(row);
}

export type BillingSettingsInput = Omit<BillingSettings, "billingSince">;

/** Owner only. A GSTIN is required to bill as a registered (regular or composition) business. */
export async function updateBillingSettings(input: BillingSettingsInput): Promise<BillingSettings> {
  if (input.gstMode !== "none" && !input.gstin) throw new AdminError(400, "invalid_request", "Enter your GSTIN, or choose “Not registered for GST”.", "gstin");
  const [taken] = await sql<{ name: string }[]>`
    select name from locations l where l.invoice_prefix is not null
      and (l.invoice_prefix = ${input.invoicePrefix}
           or exists (select 1 from bills bl where bl.location_id = l.id and bl.number like ${`${input.invoicePrefix}/%`}))
    limit 1`;
  if (taken) throw new AdminError(409, "prefix_taken", `${taken.name} already numbers its bills ${input.invoicePrefix}/…. Choose other letters.`, "invoicePrefix");
  const [row] = await sql<SettingsRow[]>`
    update settings set
      gst_mode = ${input.gstMode},
      gstin = ${input.gstMode === "none" ? null : input.gstin},
      legal_name = ${input.legalName},
      billing_address = ${input.billingAddress},
      prices_include_gst = ${input.pricesIncludeGst},
      sac_code = ${input.sacCode},
      invoice_prefix = ${input.invoicePrefix},
      front_desk_max_discount_percent = ${input.frontDeskMaxDiscountPercent}
    returning ${settingsColumns}`;
  return toSettings(row);
}

/** What still blocks billing, in words for the checkout screen; null when bills can be made. */
export function billingSetupProblem(s: BillingSettings): string | null {
  if (s.gstMode !== "none" && !s.gstin) return "Add the GSTIN in Settings → Billing and GST before making a GST bill.";
  return null;
}

/* ---------- Checkout ---------- */

export type CheckoutItem =
  | { kind: "booked"; position: number }
  | { kind: "service"; serviceId: string }
  | { kind: "custom"; name: string; pricePaise: number };

export type CheckoutInput = {
  bookingId: string;
  items: CheckoutItem[];
  discount: BillDiscount | null;
  discountReason: string | null;
  tipPaise: number;
  tipStaffId: string | null;
  payments: { method: CounterMethod; amountPaise: number }[];
  user: { id: string; role: StaffRole };
};

export type ClosedBill = { id: string; number: string; totalPaise: number; receiptPath: string };

/**
 * Checks a visit out. Locks the booking so two people can't bill it at once (the unique index on
 * closed bills is the last line of defence), and numbers the bill inside the same transaction so
 * numbers have no gaps. Each studio numbers its own.
 */
export async function closeBill(input: CheckoutInput, now = new Date()): Promise<ClosedBill> {
  const bill = await sql.begin(async (tx) => {
    const [booking] = await tx<{ id: string; status: BookingStatus; location_id: string; starts_at: Date; staff_id: string; customer_id: string }[]>`
      select id, status, location_id, starts_at, staff_id, customer_id from bookings where id = ${input.bookingId} for update`;
    if (!booking) throw notFound("Booking");
    if (booking.status !== "confirmed" && booking.status !== "completed") {
      throw new AdminError(409, "not_allowed", "Only a confirmed or completed visit can be checked out.");
    }
    const early = booking.status === "confirmed" ? tooEarly("complete", booking.starts_at, now) : null;
    if (early) throw new AdminError(409, "not_allowed", "You can check a visit out on its day.");
    const [already] = await tx`select 1 from bills where booking_id = ${booking.id} and status = 'closed'`;
    if (already) throw new AdminError(409, "already_billed", "This visit has already been billed.");

    const settings = await getStudioBilling(tx, booking.location_id);
    const problem = billingSetupProblem(settings);
    if (problem) throw new AdminError(409, "billing_not_set_up", problem);

    const lines = await resolveLines(tx, booking, input.items);
    const [{ paid }] = await tx<{ paid: number }[]>`
      select coalesce(sum(amount_paise - refunded_paise), 0)::int as paid from payments
      where booking_id = ${booking.id} and status = 'captured'`;

    if (input.tipPaise > 0) {
      if (!input.tipStaffId) throw new AdminError(400, "invalid_request", "Choose who the tip is for.", "tipStaffId");
      const [artist] = await tx`select 1 from staff where id = ${input.tipStaffId}`;
      if (!artist) throw new AdminError(400, "invalid_request", "That artist doesn't exist.", "tipStaffId");
    }

    const totals = computeBill({
      lines: lines.map((l) => ({ name: l.name, pricePaise: l.pricePaise })),
      discount: input.discount,
      rules: settings,
      tipPaise: input.tipPaise,
      paidOnlinePaise: paid,
    });
    const allowed = maxDiscountPaise(totals.subtotalPaise, input.user.role, settings.frontDeskMaxDiscountPercent);
    if (totals.discountPaise > allowed) {
      throw new AdminError(
        403,
        "discount_too_high",
        `The front desk can give up to ${settings.frontDeskMaxDiscountPercent}% (${formatINR(allowed)}) off. Ask the owner for more.`,
        "discount",
      );
    }
    if (totals.discountPaise > 0 && !input.discountReason) {
      throw new AdminError(400, "invalid_request", "Say why there's a discount.", "discountReason");
    }
    if (totals.duePaise < 0) {
      throw new AdminError(
        409,
        "overpaid_online",
        `${formatINR(paid)} was paid online, more than this bill. The owner needs to refund ${formatINR(-totals.duePaise)} first.`,
      );
    }
    const methods = input.payments.map((p) => p.method);
    if (new Set(methods).size !== methods.length) throw new AdminError(400, "invalid_request", "Give each payment method once.", "payments");
    const counter = sumPaise(...input.payments.map((p) => p.amountPaise));
    if (counter !== totals.duePaise) {
      throw new AdminError(400, "payments_mismatch", `Payments add up to ${formatINR(counter)}, but ${formatINR(totals.duePaise)} is due.`, "payments");
    }

    const fy = financialYear(istToday(now));
    const [{ last_number: seq }] = await tx<{ last_number: number }[]>`
      insert into invoice_counters (location_id, fy, last_number) values (${booking.location_id}, ${fy}, 1)
      on conflict (location_id, fy) do update set last_number = invoice_counters.last_number + 1
      returning last_number`;
    const number = billNumber(settings.invoicePrefix, fy, seq);

    const [row] = await tx<{ id: string }[]>`
      insert into bills ${tx({
        booking_id: booking.id,
        location_id: booking.location_id,
        customer_id: booking.customer_id,
        number,
        fy,
        seq,
        gst_mode: settings.gstMode,
        gstin: settings.gstMode === "none" ? null : settings.gstin,
        legal_name: settings.legalName,
        billing_address: settings.billingAddress,
        sac_code: settings.sacCode,
        prices_include_gst: settings.pricesIncludeGst,
        gst_rate_percent: settings.gstMode === "regular" ? GST_RATE_PERCENT : 0,
        subtotal_paise: totals.subtotalPaise,
        discount_paise: totals.discountPaise,
        discount_reason: totals.discountPaise > 0 ? input.discountReason : null,
        taxable_paise: totals.taxablePaise,
        cgst_paise: totals.cgstPaise,
        sgst_paise: totals.sgstPaise,
        round_off_paise: totals.roundOffPaise,
        total_paise: totals.totalPaise,
        tip_paise: totals.tipPaise,
        tip_staff_id: totals.tipPaise > 0 ? input.tipStaffId : null,
        closed_at: now,
        closed_by: input.user.id,
      })}
      returning id`;
    await tx`
      insert into bill_items ${tx(
        lines.map((l, position) => ({
          bill_id: row.id,
          position,
          service_id: l.serviceId,
          staff_id: l.staffId,
          name: l.name,
          price_paise: l.pricePaise,
          discount_paise: totals.lines[position].discountPaise,
          taxable_paise: totals.lines[position].taxablePaise,
          tax_paise: totals.lines[position].taxPaise,
        })),
      )}`;
    const payments: { method: PaymentMethod; amountPaise: number }[] = [
      ...(paid > 0 ? [{ method: "online" as const, amountPaise: paid }] : []),
      ...input.payments.filter((p) => p.amountPaise > 0),
    ];
    if (payments.length) {
      await tx`insert into bill_payments ${tx(payments.map((p) => ({ bill_id: row.id, method: p.method, amount_paise: p.amountPaise })))}`;
    }
    await tx`update bookings set status = 'completed', hold_expires_at = null where id = ${booking.id} and status in ('confirmed', 'completed')`;
    return { id: row.id, number, totalPaise: totals.totalPaise };
  });
  return { ...bill, receiptPath: receiptPath(bill.id) };
}

type Line = { serviceId: string | null; staffId: string; name: string; pricePaise: number };

/** Booked services keep the price agreed at booking; services added at the counter use this studio's price today. */
async function resolveLines(
  tx: TransactionSql,
  { id: bookingId, staff_id: staffId, location_id: locationId }: { id: string; staff_id: string; location_id: string },
  items: CheckoutItem[],
): Promise<Line[]> {
  if (items.length === 0) throw new AdminError(400, "invalid_request", "Add at least one service.", "items");
  const positions = items.flatMap((i) => (i.kind === "booked" ? [i.position] : []));
  if (new Set(positions).size !== positions.length) throw new AdminError(400, "invalid_request", "A booked service is listed twice.", "items");
  const serviceIds = items.flatMap((i) => (i.kind === "service" ? [i.serviceId] : []));

  const [booked, services] = await Promise.all([
    tx<{ position: number; service_id: string | null; name_snapshot: string; price_snapshot_paise: number }[]>`
      select position, service_id, name_snapshot, price_snapshot_paise from booking_items where booking_id = ${bookingId}`,
    serviceIds.length
      ? tx<{ id: string; name: string; price_paise: number }[]>`
          select s.id, s.name, coalesce(lp.price_paise, s.price_paise) as price_paise
          from services s left join service_location_prices lp on lp.service_id = s.id and lp.location_id = ${locationId}
          where s.id in ${tx(serviceIds)} and s.active`
      : Promise.resolve([]),
  ]);

  return items.map((item) => {
    if (item.kind === "booked") {
      const b = booked.find((x) => x.position === item.position);
      if (!b) throw new AdminError(400, "invalid_request", "That service isn't part of this booking.", "items");
      return { serviceId: b.service_id, staffId, name: b.name_snapshot, pricePaise: b.price_snapshot_paise };
    }
    if (item.kind === "service") {
      const s = services.find((x) => x.id === item.serviceId);
      if (!s) throw new AdminError(400, "invalid_request", "That service isn't on the menu any more.", "items");
      return { serviceId: s.id, staffId, name: s.name, pricePaise: s.price_paise };
    }
    return { serviceId: null, staffId, name: item.name, pricePaise: item.pricePaise };
  });
}

/** Owner only. The number stays used (and shows as void); the visit can be billed again. Returns the booking's id. */
export async function voidBill(billId: string, userId: string, reason: string): Promise<string> {
  const [row] = await sql<{ booking_id: string }[]>`
    update bills set status = 'void', voided_at = now(), voided_by = ${userId}, void_reason = ${reason}
    where id = ${billId} and status = 'closed'
    returning booking_id`;
  if (row) return row.booking_id;
  const [exists] = await sql`select 1 from bills where id = ${billId}`;
  throw exists ? new AdminError(409, "not_allowed", "This bill is already void.") : notFound("Bill");
}

/** Whether a booking has a closed bill (it can't be reopened until that's voided). */
export async function isBilled(bookingId: string): Promise<boolean> {
  const [row] = await sql`select 1 from bills where booking_id = ${bookingId} and status = 'closed'`;
  return Boolean(row);
}

/* ---------- Receipts ---------- */

// Same secret as the manage-booking links; a different prefix, so one key never opens the other.
const SECRET = env.BETTER_AUTH_SECRET ?? "daybook-local-dev-only-manage-links";
const KEY_LENGTH = 32;
const KEY_PATTERN = /^[A-Za-z0-9_-]{32}$/;

/** Customers never log in: a receipt link carries an HMAC of the bill id, like the manage link. */
export function receiptKey(billId: string): string {
  return createHmac("sha256", SECRET).update(`receipt:${billId}`).digest("base64url").slice(0, KEY_LENGTH);
}

export function isValidReceiptKey(billId: string, key: string): boolean {
  if (!KEY_PATTERN.test(key)) return false;
  return timingSafeEqual(Buffer.from(receiptKey(billId)), Buffer.from(key));
}

export function receiptPath(billId: string): string {
  return `/receipt/${billId}?k=${receiptKey(billId)}`;
}

export type Receipt = {
  id: string;
  place: BookingPlace;
  number: string;
  status: "closed" | "void";
  voidReason: string | null;
  closedAt: string;
  date: DateKey;
  gstMode: GstMode;
  gstin: string | null;
  legalName: string | null;
  billingAddress: string | null;
  sacCode: string;
  pricesIncludeGst: boolean;
  gstRatePercent: number;
  subtotalPaise: number;
  discountPaise: number;
  discountReason: string | null;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  roundOffPaise: number;
  totalPaise: number;
  tipPaise: number;
  tipStaffName: string | null;
  bookingCode: string;
  customer: { name: string; phone: string };
  items: { name: string; staffName: string; pricePaise: number; discountPaise: number; taxablePaise: number; taxPaise: number }[];
  payments: { method: PaymentMethod; amountPaise: number }[];
};

export async function getReceipt(billId: string): Promise<Receipt | null> {
  const [row] = await sql<
    {
      id: string; location_id: string; number: string; status: "closed" | "void"; void_reason: string | null; closed_at: Date; gst_mode: GstMode; gstin: string | null;
      legal_name: string | null; billing_address: string | null; sac_code: string; prices_include_gst: boolean; gst_rate_percent: number;
      subtotal_paise: number; discount_paise: number; discount_reason: string | null; taxable_paise: number; cgst_paise: number; sgst_paise: number;
      round_off_paise: number; total_paise: number; tip_paise: number; tip_staff_name: string | null; booking_code: string;
      customer_name: string; customer_phone: string; items: Receipt["items"]; payments: Receipt["payments"] | null;
    }[]
  >`
    select bl.*, ts.name as tip_staff_name, b.code as booking_code, c.name as customer_name, c.phone as customer_phone,
           (select json_agg(json_build_object('name', i.name, 'staffName', st.name, 'pricePaise', i.price_paise, 'discountPaise', i.discount_paise,
                                              'taxablePaise', i.taxable_paise, 'taxPaise', i.tax_paise) order by i.position)
            from bill_items i join staff st on st.id = i.staff_id where i.bill_id = bl.id) as items,
           (select json_agg(json_build_object('method', p.method, 'amountPaise', p.amount_paise)
                            order by array_position(array['online', 'upi', 'cash', 'card'], p.method))
            from bill_payments p where p.bill_id = bl.id) as payments
    from bills bl join bookings b on b.id = bl.booking_id join customers c on c.id = bl.customer_id
    left join staff ts on ts.id = bl.tip_staff_id
    where bl.id = ${billId}`;
  if (!row) return null;
  return {
    id: row.id,
    place: await getBookingPlace(sql, row.location_id),
    number: row.number,
    status: row.status,
    voidReason: row.void_reason,
    closedAt: row.closed_at.toISOString(),
    date: toIst(row.closed_at).date,
    gstMode: row.gst_mode,
    gstin: row.gstin,
    legalName: row.legal_name,
    billingAddress: row.billing_address,
    sacCode: row.sac_code,
    pricesIncludeGst: row.prices_include_gst,
    gstRatePercent: row.gst_rate_percent,
    subtotalPaise: row.subtotal_paise,
    discountPaise: row.discount_paise,
    discountReason: row.discount_reason,
    taxablePaise: row.taxable_paise,
    cgstPaise: row.cgst_paise,
    sgstPaise: row.sgst_paise,
    roundOffPaise: row.round_off_paise,
    totalPaise: row.total_paise,
    tipPaise: row.tip_paise,
    tipStaffName: row.tip_staff_name,
    bookingCode: row.booking_code,
    customer: { name: row.customer_name, phone: row.customer_phone },
    items: row.items,
    payments: row.payments ?? [],
  };
}
