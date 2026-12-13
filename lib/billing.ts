import { percentOf, sumPaise, type Paise } from "./money";

/**
 * Bills at the counter (AGENTS.md §7 "Billing"). Pure, so the checkout screen previews exactly
 * what the server will save: the server always recomputes from database prices.
 *
 * Bill status machine: closed ──void (owner, with a reason)──► void. Both are final; a voided
 * visit is billed again with a new number. A visit has at most one closed bill
 * (`bills_one_closed_per_booking`), and a billed visit can't be reopened until its bill is voided.
 *
 * Order of operations:
 *   lines ─► subtotal ─► discount (₹ or %, spread over the lines) ─► GST per line
 *         ─► round the total to the nearest ₹1 ("Round off") ─► minus what was paid online, plus tip
 *         = what the customer pays now, split across cash / UPI / card.
 */

/** GST on salon services (SAC 9997). Intra-state, so half CGST and half SGST. */
export const GST_RATE_PERCENT = 18;

export type GstMode = "none" | "composition" | "regular";
export const GST_MODES: GstMode[] = ["regular", "composition", "none"];

export const COUNTER_METHODS = ["upi", "cash", "card"] as const;
export type CounterMethod = (typeof COUNTER_METHODS)[number];
export type PaymentMethod = CounterMethod | "online";

export type BillDiscount = { type: "amount"; paise: Paise } | { type: "percent"; percent: number };

export type BillTaxRules = { gstMode: GstMode; pricesIncludeGst: boolean };

export type BillLineInput = { name: string; pricePaise: Paise };

export type BillLine = BillLineInput & {
  /** This line's share of the discount. */
  discountPaise: Paise;
  /** Value before tax, after discount. */
  taxablePaise: Paise;
  taxPaise: Paise;
};

export type BillTotals = {
  lines: BillLine[];
  subtotalPaise: Paise;
  discountPaise: Paise;
  taxablePaise: Paise;
  cgstPaise: Paise;
  sgstPaise: Paise;
  /** Signed, at most 50 paise either way. */
  roundOffPaise: number;
  /** The bill's value: what the services cost, tax included, rounded to ₹1. */
  totalPaise: Paise;
  tipPaise: Paise;
  /** Already paid online (booking amount, net of refunds), taken off what's due. */
  paidOnlinePaise: Paise;
  /** To pay at the counter now. Negative if more was paid online than the bill and tip. */
  duePaise: number;
};

/** The discount in paise for a subtotal, never more than the subtotal. */
export function discountPaise(subtotal: Paise, discount: BillDiscount | null): Paise {
  if (!discount) return 0;
  const raw = discount.type === "amount" ? discount.paise : percentOf(subtotal, discount.percent);
  return Math.min(raw, subtotal);
}

/**
 * Spreads `total` over amounts in proportion to them (largest remainder), so the parts add up
 * exactly. Used to give each line its share of the bill discount.
 */
export function spread(total: Paise, amounts: Paise[]): Paise[] {
  const sum = sumPaise(...amounts);
  if (sum === 0 || total === 0) return amounts.map(() => 0);
  const exact = amounts.map((a) => (a * total) / sum);
  const parts = exact.map(Math.floor);
  let left = total - sumPaise(...parts);
  const order = exact.map((e, i) => ({ i, rest: e - Math.floor(e) })).sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of order) {
    if (left === 0) break;
    parts[i] += 1;
    left -= 1;
  }
  return parts;
}

/** Tax for one line's value after discount, per the salon's GST rules. */
export function lineTax(amount: Paise, rules: BillTaxRules): { taxablePaise: Paise; taxPaise: Paise } {
  if (rules.gstMode !== "regular") return { taxablePaise: amount, taxPaise: 0 };
  if (rules.pricesIncludeGst) {
    // The price already holds the tax: taxable = amount × 100/118, rounded half up.
    const taxable = Math.floor((amount * 100 + (100 + GST_RATE_PERCENT) / 2) / (100 + GST_RATE_PERCENT));
    return { taxablePaise: taxable, taxPaise: amount - taxable };
  }
  return { taxablePaise: amount, taxPaise: percentOf(amount, GST_RATE_PERCENT) };
}

/** Nearest ₹1, half up. */
export function roundToRupee(amount: Paise): Paise {
  return Math.floor((amount + 50) / 100) * 100;
}

export function computeBill(input: {
  lines: BillLineInput[];
  discount: BillDiscount | null;
  rules: BillTaxRules;
  tipPaise: Paise;
  paidOnlinePaise: Paise;
}): BillTotals {
  const prices = input.lines.map((l) => l.pricePaise);
  const subtotal = sumPaise(...prices);
  const discount = discountPaise(subtotal, input.discount);
  const shares = spread(discount, prices);

  const lines = input.lines.map((line, i) => ({ ...line, discountPaise: shares[i], ...lineTax(line.pricePaise - shares[i], input.rules) }));
  const taxable = sumPaise(...lines.map((l) => l.taxablePaise));
  const tax = sumPaise(...lines.map((l) => l.taxPaise));
  const cgst = Math.ceil(tax / 2);
  const beforeRounding = taxable + tax;
  const total = roundToRupee(beforeRounding);
  const tip = sumPaise(input.tipPaise);

  return {
    lines,
    subtotalPaise: subtotal,
    discountPaise: discount,
    taxablePaise: taxable,
    cgstPaise: cgst,
    sgstPaise: tax - cgst,
    roundOffPaise: total - beforeRounding,
    totalPaise: total,
    tipPaise: tip,
    paidOnlinePaise: input.paidOnlinePaise,
    duePaise: total + tip - input.paidOnlinePaise,
  };
}

/** The largest discount someone may give: the owner any, the front desk up to the salon's limit. */
export function maxDiscountPaise(subtotal: Paise, role: "owner" | "receptionist" | "staff", frontDeskPercent: number): Paise {
  if (role === "owner") return subtotal;
  if (role === "receptionist") return percentOf(subtotal, frontDeskPercent);
  return 0;
}

/** Financial year (April–March) of an IST date, as the year it starts in: 2027-03-31 → 2026. */
export function financialYear(date: string): number {
  const [year, month] = date.split("-").map(Number);
  return month >= 4 ? year : year - 1;
}

/** INV/2627/0001: at most 16 characters for a 5-character prefix and up to 99,999 bills a year. */
export function billNumber(prefix: string, fy: number, seq: number): string {
  const yy = (n: number) => String(n % 100).padStart(2, "0");
  return `${prefix}/${yy(fy)}${yy(fy + 1)}/${String(seq).padStart(4, "0")}`;
}

export const GST_MODE_LABEL: Record<GstMode, string> = {
  regular: "Registered for GST (18%)",
  composition: "Composition scheme",
  none: "Not registered for GST",
};

/** What the document is called, by law, in each mode. */
export const BILL_TITLE: Record<GstMode, string> = {
  regular: "Tax invoice",
  composition: "Bill of supply",
  none: "Bill",
};

/** Mandatory wording on a composition dealer's bill of supply. */
export const COMPOSITION_NOTE = "Composition taxable person, not eligible to collect tax on supplies.";

/** GSTIN format: state code, PAN, entity number, Z, checksum character. */
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export const PAYMENT_LABEL: Record<PaymentMethod, string> = { online: "Paid online", upi: "UPI", cash: "Cash", card: "Card" };

const GST_STATES: Record<string, string> = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand", "06": "Haryana",
  "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland",
  "14": "Manipur", "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal", "20": "Jharkhand",
  "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat", "26": "Dadra and Nagar Haveli and Daman and Diu",
  "27": "Maharashtra", "29": "Karnataka", "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry",
  "35": "Andaman and Nicobar Islands", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh",
};

/** "Delhi (07)" from a GSTIN: services are supplied at the salon, so that's the place of supply. */
export function gstState(gstin: string): string | null {
  const code = gstin.slice(0, 2);
  return GST_STATES[code] ? `${GST_STATES[code]} (${code})` : null;
}
