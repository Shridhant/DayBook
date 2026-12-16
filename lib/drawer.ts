import type { PaymentMethod } from "./billing";
import { sumPaise, type Paise } from "./money";
import { addDays, isDateKey, type DateKey } from "./time";

/**
 * The cash drawer and the money page (AGENTS.md §7 "Money at the counter"). Pure rules shared by
 * server/money.ts and the screens that preview them.
 */

/** daily: artists take the day's tips from the drawer at closing · later: Daybook adds up what each is owed. */
export const TIPS_PAYOUTS = ["daily", "later"] as const;
export type TipsPayout = (typeof TIPS_PAYOUTS)[number];

export const TIPS_PAYOUT_LABEL: Record<TipsPayout, string> = {
  daily: "Paid from the drawer each day",
  later: "Paid later",
};

export const TIPS_PAYOUT_HINT: Record<TipsPayout, string> = {
  daily: "At closing, artists take the day's tips in cash, so the drawer should hold that much less.",
  later: "Tips stay in the drawer. Daybook adds up what each artist is owed until you mark it paid.",
};

/**
 * Cash that should be in the drawer at closing: the float, plus cash taken on bills, minus tips
 * handed to artists that day. Tips paid by UPI or card still come out of the drawer in cash, so
 * this can be less than the float.
 */
export function expectedCash(input: { floatPaise: Paise; cashTakenPaise: Paise; tipsPaise: Paise; tipsPayout: TipsPayout }): number {
  const paidOut = tipsPaidOut(input.tipsPaise, input.tipsPayout);
  return sumPaise(input.floatPaise, input.cashTakenPaise) - paidOut;
}

export function tipsPaidOut(tipsPaise: Paise, payout: TipsPayout): Paise {
  return payout === "daily" ? tipsPaise : 0;
}

/** Positive: more cash than expected (over). Negative: short. */
export function overShort(countedPaise: Paise, expectedPaise: number): number {
  return countedPaise - expectedPaise;
}

/** Who may count the drawer for a day: the front desk today only, the owner any day up to today. */
export function canCloseDay(role: "owner" | "receptionist" | "staff", date: DateKey, today: DateKey): boolean {
  if (date > today) return false;
  if (role === "owner") return true;
  return role === "receptionist" && date === today;
}

/** The twelve months of a financial year (April–March) as "YYYY-MM". */
export function fyMonths(fy: number): string[] {
  return Array.from({ length: 12 }, (_, i) => {
    const month = ((i + 3) % 12) + 1;
    const year = month >= 4 ? fy : fy + 1;
    return `${year}-${String(month).padStart(2, "0")}`;
  });
}

/** First and last day of a "YYYY-MM" month. */
export function monthRange(month: string): { from: DateKey; to: DateKey } {
  const [year, m] = month.split("-").map(Number);
  const next = m === 12 ? `${year + 1}-01-01` : `${year}-${String(m + 1).padStart(2, "0")}-01`;
  return { from: `${month}-01`, to: addDays(next, -1) };
}

/* ---------- Bills list filters ---------- */

export const BILL_STATUS_FILTERS = ["closed", "void"] as const;
export const BILL_METHOD_FILTERS = ["online", "upi", "cash", "card"] as const satisfies readonly PaymentMethod[];

export type BillFilters = {
  from: DateKey;
  to: DateKey;
  status: (typeof BILL_STATUS_FILTERS)[number] | null;
  method: PaymentMethod | null;
  /** One studio's bills; null = every studio. */
  locationId: string | null;
  q: string | null;
};

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Filters from a URL (the bills page and its CSV export): this month so far by default. */
export function parseBillFilters(params: Record<string, string | undefined>, today: DateKey): BillFilters {
  const pick = <T extends string>(value: string | undefined, allowed: readonly T[]) => (allowed.includes(value as T) ? (value as T) : null);
  let from = isDateKey(params.from) ? params.from : `${today.slice(0, 7)}-01`;
  let to = isDateKey(params.to) ? params.to : today;
  if (from > to) [from, to] = [to, from];
  const q = params.q?.trim().slice(0, 60) || null;
  return {
    from,
    to,
    status: pick(params.status, BILL_STATUS_FILTERS),
    method: pick(params.method, BILL_METHOD_FILTERS),
    locationId: params.studio && UUID.test(params.studio) ? params.studio : null,
    q,
  };
}
