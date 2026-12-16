import "server-only";
import { canCloseDay, expectedCash, fyMonths, overShort, tipsPaidOut, type BillFilters, type TipsPayout } from "@/lib/drawer";
import type { PaymentMethod } from "@/lib/billing";
import { sql } from "@/lib/db";
import { formatINR } from "@/lib/money";
import { istDayRange, istToday, type DateKey } from "@/lib/time";
import type { StaffRole } from "@/lib/auth-schema";
import { AdminError, notFound } from "./admin/http";
import { receiptPath } from "./billing";

/**
 * Money at the counter (AGENTS.md §7): what each day's bills took and how, the cash drawer count
 * at closing, tips, the list of bills and the monthly GST summary. Bills belong to the IST day
 * they were closed on; voided bills are listed but never counted.
 */

export type MoneySettings = { tipsPayout: TipsPayout; cashFloatPaise: number };

export async function getMoneySettings(): Promise<MoneySettings> {
  const [row] = await sql<{ tips_payout: TipsPayout; cash_float_paise: number }[]>`select tips_payout, cash_float_paise from settings`;
  return { tipsPayout: row.tips_payout, cashFloatPaise: row.cash_float_paise };
}

/** Owner only (Settings → Billing and GST → Cash drawer). */
export async function updateMoneySettings(input: MoneySettings): Promise<MoneySettings> {
  const [row] = await sql<{ tips_payout: TipsPayout; cash_float_paise: number }[]>`
    update settings set tips_payout = ${input.tipsPayout}, cash_float_paise = ${input.cashFloatPaise}
    returning tips_payout, cash_float_paise`;
  return { tipsPayout: row.tips_payout, cashFloatPaise: row.cash_float_paise };
}

/** Change this studio's drawer starts with: its own float, or the salon's. */
async function studioFloat(locationId: string): Promise<number> {
  const [row] = await sql<{ float: number }[]>`
    select coalesce(l.cash_float_paise, s.cash_float_paise) as float from locations l cross join settings s where l.id = ${locationId}`;
  if (!row) throw notFound("Studio");
  return row.float;
}

/* ---------- Bills ---------- */

export type BillPayment = { method: PaymentMethod; amountPaise: number };

export type BillRow = {
  id: string;
  number: string;
  status: "closed" | "void";
  closedAt: Date;
  locationName: string;
  voidReason: string | null;
  bookingId: string;
  bookingCode: string;
  customerId: string;
  customerName: string;
  taxablePaise: number;
  gstPaise: number;
  discountPaise: number;
  totalPaise: number;
  tipPaise: number;
  tipStaffId: string | null;
  tipStaffName: string | null;
  payments: BillPayment[];
  receiptPath: string;
};

type BillDbRow = {
  id: string;
  number: string;
  status: "closed" | "void";
  closed_at: Date;
  location_name: string;
  void_reason: string | null;
  booking_id: string;
  booking_code: string;
  customer_id: string;
  customer_name: string;
  taxable_paise: number;
  gst_paise: number;
  discount_paise: number;
  total_paise: number;
  tip_paise: number;
  tip_staff_id: string | null;
  tip_staff_name: string | null;
  payments: BillPayment[] | null;
};

const billColumns = sql`
  bl.id, bl.number, bl.status, bl.closed_at, lo.name as location_name, bl.void_reason, bl.booking_id, b.code as booking_code,
  bl.customer_id, c.name as customer_name, bl.taxable_paise, (bl.cgst_paise + bl.sgst_paise) as gst_paise,
  bl.discount_paise, bl.total_paise, bl.tip_paise, bl.tip_staff_id, ts.name as tip_staff_name,
  (select json_agg(json_build_object('method', p.method, 'amountPaise', p.amount_paise)
                   order by array_position(array['online', 'upi', 'cash', 'card'], p.method))
   from bill_payments p where p.bill_id = bl.id) as payments`;

const billJoins = sql`
  from bills bl join bookings b on b.id = bl.booking_id join customers c on c.id = bl.customer_id
  join locations lo on lo.id = bl.location_id left join staff ts on ts.id = bl.tip_staff_id`;

function toBillRow(r: BillDbRow): BillRow {
  return {
    id: r.id,
    number: r.number,
    status: r.status,
    closedAt: r.closed_at,
    locationName: r.location_name,
    voidReason: r.void_reason,
    bookingId: r.booking_id,
    bookingCode: r.booking_code,
    customerId: r.customer_id,
    customerName: r.customer_name,
    taxablePaise: r.taxable_paise,
    gstPaise: r.gst_paise,
    discountPaise: r.discount_paise,
    totalPaise: r.total_paise,
    tipPaise: r.tip_paise,
    tipStaffId: r.tip_staff_id,
    tipStaffName: r.tip_staff_name,
    payments: r.payments ?? [],
    receiptPath: receiptPath(r.id),
  };
}

/* ---------- One day ---------- */

export type Taken = Record<PaymentMethod, number>;

export type DayClose = {
  floatPaise: number;
  cashTakenPaise: number;
  tipsPaidOutPaise: number;
  expectedPaise: number;
  countedPaise: number;
  overShortPaise: number;
  note: string | null;
  closedAt: Date;
  closedByName: string | null;
};

export type NotBilled = { id: string; code: string; customerName: string; staffName: string; startsAt: Date; status: "confirmed" | "completed" };

export type DayMoney = {
  date: DateKey;
  /** Each studio has its own drawer and day. */
  locationId: string;
  tipsPayout: TipsPayout;
  bills: BillRow[];
  voided: BillRow[];
  /** From the day's closed bills. "online" is the booking amount paid earlier and applied to the bill. */
  taken: Taken;
  /** Cash, UPI and card on the day's bills: new money in today. */
  counterPaise: number;
  billedPaise: number;
  taxablePaise: number;
  gstPaise: number;
  discountPaise: number;
  tipsPaise: number;
  tips: { staffId: string; name: string; tipsPaise: number }[];
  /** Razorpay booking amounts captured this day (any booking), net of refunds. */
  onlineCapturedPaise: number;
  drawer: { floatPaise: number; cashTakenPaise: number; tipsPaidOutPaise: number; expectedPaise: number };
  close: DayClose | null;
  /** Visits that day that have started but have no bill (since billing began). */
  notBilled: NotBilled[];
};

const NO_TAKINGS: Taken = { online: 0, upi: 0, cash: 0, card: 0 };

export async function getDayMoney(locationId: string, date: DateKey, now: Date = new Date()): Promise<DayMoney> {
  const day = istDayRange(date);
  const [settings, floatPaise, bills, [online], [close], notBilled] = await Promise.all([
    getMoneySettings(),
    studioFloat(locationId),
    sql<BillDbRow[]>`
      select ${billColumns} ${billJoins}
      where bl.location_id = ${locationId} and bl.closed_at >= ${day.start} and bl.closed_at < ${day.end}
      order by bl.closed_at, bl.seq`,
    sql<{ total: number }[]>`
      select coalesce(sum(p.amount_paise - p.refunded_paise), 0)::float8 as total from payments p join bookings b on b.id = p.booking_id
      where b.location_id = ${locationId} and p.status = 'captured' and p.updated_at >= ${day.start} and p.updated_at < ${day.end}`,
    sql<
      {
        float_paise: number; cash_taken_paise: number; tips_paid_out_paise: number; expected_paise: number; counted_paise: number;
        note: string | null; closed_at: Date; closed_by_name: string | null;
      }[]
    >`
      select d.float_paise, d.cash_taken_paise, d.tips_paid_out_paise, d.expected_paise, d.counted_paise, d.note, d.closed_at,
             u.name as closed_by_name
      from day_closes d left join users u on u.id = d.closed_by
      where d.location_id = ${locationId} and d.date = ${date}`,
    sql<{ id: string; code: string; customer_name: string; staff_name: string; starts_at: Date; status: "confirmed" | "completed" }[]>`
      select b.id, b.code, c.name as customer_name, st.name as staff_name, b.starts_at, b.status
      from bookings b join customers c on c.id = b.customer_id join staff st on st.id = b.staff_id
      where b.location_id = ${locationId} and b.starts_at >= ${day.start} and b.starts_at < ${day.end} and b.starts_at < ${now}
        and b.status in ('confirmed', 'completed')
        and b.starts_at >= ((select billing_since from settings)::timestamp at time zone 'Asia/Kolkata')
        and not exists (select 1 from bills bl where bl.booking_id = b.id and bl.status = 'closed')
      order by b.starts_at`,
  ]);

  const rows = bills.map(toBillRow);
  const closed = rows.filter((b) => b.status === "closed");
  const taken = { ...NO_TAKINGS };
  for (const bill of closed) for (const p of bill.payments) taken[p.method] += p.amountPaise;
  const sum = (pick: (b: BillRow) => number) => closed.reduce((t, b) => t + pick(b), 0);

  const tipsByArtist = new Map<string, { staffId: string; name: string; tipsPaise: number }>();
  for (const bill of closed) {
    if (!bill.tipStaffId || bill.tipPaise === 0) continue;
    const entry = tipsByArtist.get(bill.tipStaffId) ?? { staffId: bill.tipStaffId, name: bill.tipStaffName ?? "Artist", tipsPaise: 0 };
    entry.tipsPaise += bill.tipPaise;
    tipsByArtist.set(bill.tipStaffId, entry);
  }

  const tipsPaise = sum((b) => b.tipPaise);
  const drawerInput = { floatPaise, cashTakenPaise: taken.cash, tipsPaise, tipsPayout: settings.tipsPayout };

  return {
    date,
    locationId,
    tipsPayout: settings.tipsPayout,
    bills: closed,
    voided: rows.filter((b) => b.status === "void"),
    taken,
    counterPaise: taken.cash + taken.upi + taken.card,
    billedPaise: sum((b) => b.totalPaise),
    taxablePaise: sum((b) => b.taxablePaise),
    gstPaise: sum((b) => b.gstPaise),
    discountPaise: sum((b) => b.discountPaise),
    tipsPaise,
    tips: [...tipsByArtist.values()].sort((a, b) => b.tipsPaise - a.tipsPaise || a.name.localeCompare(b.name)),
    onlineCapturedPaise: online.total,
    drawer: {
      floatPaise,
      cashTakenPaise: taken.cash,
      tipsPaidOutPaise: tipsPaidOut(tipsPaise, settings.tipsPayout),
      expectedPaise: expectedCash(drawerInput),
    },
    close: close
      ? {
          floatPaise: close.float_paise,
          cashTakenPaise: close.cash_taken_paise,
          tipsPaidOutPaise: close.tips_paid_out_paise,
          expectedPaise: close.expected_paise,
          countedPaise: close.counted_paise,
          overShortPaise: overShort(close.counted_paise, close.expected_paise),
          note: close.note,
          closedAt: close.closed_at,
          closedByName: close.closed_by_name,
        }
      : null,
    notBilled: notBilled.map((n) => ({ id: n.id, code: n.code, customerName: n.customer_name, staffName: n.staff_name, startsAt: n.starts_at, status: n.status })),
  };
}

/**
 * Records a studio's drawer count for a day (counting again replaces it). The expected figure is worked
 * out here from the day's bills, never sent by the client.
 */
export async function closeDay(
  input: { locationId: string; date: DateKey; countedPaise: number; note: string | null; user: { id: string; role: StaffRole } },
  now: Date = new Date(),
): Promise<DayClose> {
  const today = istToday(now);
  if (!canCloseDay(input.user.role, input.date, today)) {
    throw input.date > today
      ? new AdminError(400, "invalid_request", "You can't close a day that hasn't happened yet.", "date")
      : new AdminError(403, "forbidden", "The front desk can only close today. Ask the owner to correct an earlier day.");
  }
  const day = await getDayMoney(input.locationId, input.date, now);
  const expected = day.drawer.expectedPaise;
  const diff = overShort(input.countedPaise, expected);
  if (diff !== 0 && !input.note) {
    throw new AdminError(400, "invalid_request", `The count is ${formatINR(Math.abs(diff))} ${diff > 0 ? "over" : "short"}. Add a note saying why.`, "note");
  }
  await sql`
    insert into day_closes ${sql({
      location_id: input.locationId,
      date: input.date,
      float_paise: day.drawer.floatPaise,
      cash_taken_paise: day.drawer.cashTakenPaise,
      tips_paid_out_paise: day.drawer.tipsPaidOutPaise,
      expected_paise: expected,
      counted_paise: input.countedPaise,
      note: input.note,
      closed_by: input.user.id,
      closed_at: now,
    })}
    on conflict (location_id, date) do update set
      float_paise = excluded.float_paise, cash_taken_paise = excluded.cash_taken_paise,
      tips_paid_out_paise = excluded.tips_paid_out_paise, expected_paise = excluded.expected_paise,
      counted_paise = excluded.counted_paise, note = excluded.note, closed_by = excluded.closed_by, closed_at = excluded.closed_at`;
  const saved = await getDayMoney(input.locationId, input.date, now);
  if (!saved.close) throw notFound("Day close");
  return saved.close;
}

/* ---------- Tips owed (tips_payout = 'later') ---------- */

export type TipsOwed = { staffId: string; name: string; owedPaise: number; since: Date | null };

/** Tips on closed bills since each artist's last payout, at any studio (an artist is paid once for all of them). */
export async function getTipsOwed(now: Date = new Date()): Promise<TipsOwed[]> {
  const rows = await sql<{ staff_id: string; name: string; owed: number; since: Date | null }[]>`
    with last as (select staff_id, max(upto) as upto from tip_payouts group by staff_id)
    select st.id as staff_id, st.name, sum(bl.tip_paise)::float8 as owed, last.upto as since
    from bills bl join staff st on st.id = bl.tip_staff_id left join last on last.staff_id = st.id
    where bl.status = 'closed' and bl.tip_paise > 0 and bl.closed_at <= ${now}
      and (last.upto is null or bl.closed_at > last.upto)
    group by st.id, st.name, st.sort_order, last.upto
    order by st.sort_order, st.name`;
  return rows.map((r) => ({ staffId: r.staff_id, name: r.name, owedPaise: r.owed, since: r.since }));
}

/**
 * Owner only. Settles an artist's tips up to now. `amountPaise` is what the owner saw: if a tip
 * came in since, the payout is refused rather than paying a different amount.
 */
export async function payTips(input: { staffId: string; amountPaise: number; userId: string }, now: Date = new Date()): Promise<{ amountPaise: number }> {
  return sql.begin(async (tx) => {
    const [artist] = await tx`select id from staff where id = ${input.staffId} for update`;
    if (!artist) throw notFound("Artist");
    const [{ owed }] = await tx<{ owed: number }[]>`
      select coalesce(sum(bl.tip_paise), 0)::float8 as owed from bills bl
      where bl.tip_staff_id = ${input.staffId} and bl.status = 'closed' and bl.closed_at <= ${now}
        and bl.closed_at > coalesce((select max(upto) from tip_payouts where staff_id = ${input.staffId}), '-infinity')`;
    if (owed === 0) throw new AdminError(409, "not_allowed", "Nothing is owed to this artist.");
    if (owed !== input.amountPaise) {
      throw new AdminError(409, "changed", `Tips owed are now ${formatINR(owed)}. Check the amount and try again.`);
    }
    await tx`insert into tip_payouts ${tx({ staff_id: input.staffId, amount_paise: owed, upto: now, paid_by: input.userId })}`;
    return { amountPaise: owed };
  });
}

/* ---------- Bills list (owner) ---------- */

export const BILLS_PAGE_SIZE = 25;

function billWhere(f: BillFilters) {
  const start = istDayRange(f.from).start;
  const end = istDayRange(f.to).end;
  const like = f.q ? `%${f.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null;
  const digits = f.q?.replace(/\D/g, "") ?? "";
  return sql`
    where bl.closed_at >= ${start} and bl.closed_at < ${end}
    ${f.locationId ? sql`and bl.location_id = ${f.locationId}` : sql``}
    ${f.status ? sql`and bl.status = ${f.status}` : sql``}
    ${f.method ? sql`and exists (select 1 from bill_payments p where p.bill_id = bl.id and p.method = ${f.method})` : sql``}
    ${
      like
        ? sql`and (bl.number ilike ${like} or c.name ilike ${like} or b.code ilike ${like}
                   ${digits.length >= 4 ? sql`or c.phone like ${`%${digits}%`}` : sql``})`
        : sql``
    }`;
}

export type BillTotals = { bills: number; voided: number; totalPaise: number; taxablePaise: number; gstPaise: number; tipsPaise: number };

export async function listBills(f: BillFilters, page: number): Promise<{ rows: BillRow[]; total: number; totals: BillTotals }> {
  const where = billWhere(f);
  const [rows, [totals]] = await Promise.all([
    sql<BillDbRow[]>`
      select ${billColumns} ${billJoins} ${where}
      order by bl.closed_at desc, bl.seq desc, bl.id
      limit ${BILLS_PAGE_SIZE} offset ${(page - 1) * BILLS_PAGE_SIZE}`,
    sql<{ bills: number; voided: number; total: number; taxable: number; gst: number; tips: number }[]>`
      select count(*) filter (where bl.status = 'closed')::int as bills,
        count(*) filter (where bl.status = 'void')::int as voided,
        coalesce(sum(bl.total_paise) filter (where bl.status = 'closed'), 0)::float8 as total,
        coalesce(sum(bl.taxable_paise) filter (where bl.status = 'closed'), 0)::float8 as taxable,
        coalesce(sum(bl.cgst_paise + bl.sgst_paise) filter (where bl.status = 'closed'), 0)::float8 as gst,
        coalesce(sum(bl.tip_paise) filter (where bl.status = 'closed'), 0)::float8 as tips
      ${billJoins} ${where}`,
  ]);
  return {
    rows: rows.map(toBillRow),
    total: totals.bills + totals.voided,
    totals: { bills: totals.bills, voided: totals.voided, totalPaise: totals.total, taxablePaise: totals.taxable, gstPaise: totals.gst, tipsPaise: totals.tips },
  };
}

/** Every matching bill for the CSV export, oldest first (capped; a year of a busy salon fits). */
export async function exportBills(f: BillFilters): Promise<(BillRow & { cgstPaise: number; sgstPaise: number; roundOffPaise: number })[]> {
  const rows = await sql<(BillDbRow & { cgst_paise: number; sgst_paise: number; round_off_paise: number })[]>`
    select ${billColumns}, bl.cgst_paise, bl.sgst_paise, bl.round_off_paise ${billJoins} ${billWhere(f)}
    order by bl.closed_at, bl.seq
    limit 20000`;
  return rows.map((r) => ({ ...toBillRow(r), cgstPaise: r.cgst_paise, sgstPaise: r.sgst_paise, roundOffPaise: r.round_off_paise }));
}

/* ---------- GST summary (owner) ---------- */

/** One number series for a month: what the document summary in GSTR-1 asks for. */
export type GstSeries = { studio: string; gstin: string | null; bills: number; firstNumber: string; lastNumber: string; voidNumbers: string[]; taxablePaise: number; cgstPaise: number; sgstPaise: number; totalPaise: number };

export type GstMonth = {
  month: string;
  bills: number;
  /** Each studio numbers its own bills, so a month has a series per studio that billed. */
  series: GstSeries[];
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  totalPaise: number;
};

/** Month by month for a financial year, for one studio or all of them. */
export async function getGstSummary(fy: number, locationId: string | null = null): Promise<GstMonth[]> {
  const rows = await sql<(GstSeries & { month: string })[]>`
    select to_char(bl.closed_at at time zone 'Asia/Kolkata', 'YYYY-MM') as month, lo.name as studio,
      (array_agg(bl.gstin order by bl.seq desc))[1] as gstin,
      count(*) filter (where bl.status = 'closed')::int as bills,
      (array_agg(bl.number order by bl.seq))[1] as "firstNumber",
      (array_agg(bl.number order by bl.seq desc))[1] as "lastNumber",
      coalesce(array_agg(bl.number order by bl.seq) filter (where bl.status = 'void'), '{}') as "voidNumbers",
      coalesce(sum(bl.taxable_paise) filter (where bl.status = 'closed'), 0)::float8 as "taxablePaise",
      coalesce(sum(bl.cgst_paise) filter (where bl.status = 'closed'), 0)::float8 as "cgstPaise",
      coalesce(sum(bl.sgst_paise) filter (where bl.status = 'closed'), 0)::float8 as "sgstPaise",
      coalesce(sum(bl.total_paise) filter (where bl.status = 'closed'), 0)::float8 as "totalPaise"
    from bills bl join locations lo on lo.id = bl.location_id
    where bl.fy = ${fy} ${locationId ? sql`and bl.location_id = ${locationId}` : sql``}
    group by 1, lo.id, lo.name, lo.sort_order
    order by 1, lo.sort_order, lo.name`;
  return fyMonths(fy).map((month) => {
    const series = rows.filter((r) => r.month === month);
    const sum = (pick: (s: GstSeries) => number) => series.reduce((t, s) => t + pick(s), 0);
    return {
      month,
      bills: sum((s) => s.bills),
      series,
      taxablePaise: sum((s) => s.taxablePaise),
      cgstPaise: sum((s) => s.cgstPaise),
      sgstPaise: sum((s) => s.sgstPaise),
      totalPaise: sum((s) => s.totalPaise),
    };
  });
}

/** Financial years that have bills, newest first, always including the current one. */
export async function billYears(currentFy: number): Promise<number[]> {
  const rows = await sql<{ fy: number }[]>`select distinct fy from bills order by fy desc`;
  return [...new Set([currentFy, ...rows.map((r) => r.fy)])].sort((a, b) => b - a);
}
