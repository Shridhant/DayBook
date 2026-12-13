import { describe, expect, it } from "vitest";
import { billNumber, computeBill, discountPaise, financialYear, GSTIN_PATTERN, lineTax, maxDiscountPaise, roundToRupee, spread, type BillTaxRules } from "@/lib/billing";

const REGULAR_INCL: BillTaxRules = { gstMode: "regular", pricesIncludeGst: true };
const REGULAR_EXCL: BillTaxRules = { gstMode: "regular", pricesIncludeGst: false };
const lines = (...prices: number[]) => prices.map((pricePaise, i) => ({ name: `S${i}`, pricePaise }));

describe("discounts", () => {
  it("takes a rupee amount or a whole percent, never more than the subtotal", () => {
    expect(discountPaise(120000, null)).toBe(0);
    expect(discountPaise(120000, { type: "amount", paise: 20000 })).toBe(20000);
    expect(discountPaise(120000, { type: "amount", paise: 500000 })).toBe(120000);
    expect(discountPaise(120000, { type: "percent", percent: 10 })).toBe(12000);
    expect(discountPaise(99999, { type: "percent", percent: 15 })).toBe(15000); // 14999.85 → half up
  });

  it("spreads over the lines in proportion, adding up exactly", () => {
    expect(spread(1000, [100000, 50000])).toEqual([667, 333]);
    expect(spread(1, [100, 100, 100])).toEqual([1, 0, 0]);
    expect(spread(0, [100, 200])).toEqual([0, 0]);
    expect(spread(500, [0, 0])).toEqual([0, 0]);
    const parts = spread(12345, [33333, 44444, 55555]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(12345);
  });

  it("limits the front desk to the salon's percentage; the owner to the subtotal; artists to nothing", () => {
    expect(maxDiscountPaise(150000, "owner", 10)).toBe(150000);
    expect(maxDiscountPaise(150000, "receptionist", 10)).toBe(15000);
    expect(maxDiscountPaise(150000, "receptionist", 0)).toBe(0);
    expect(maxDiscountPaise(150000, "staff", 10)).toBe(0);
  });
});

describe("GST per line", () => {
  it("finds the tax inside an inclusive price", () => {
    // ₹1,180 including 18% = ₹1,000 + ₹180.
    expect(lineTax(118000, REGULAR_INCL)).toEqual({ taxablePaise: 100000, taxPaise: 18000 });
    // ₹1,200: taxable 1016.949… → ₹1,016.95, tax ₹183.05.
    expect(lineTax(120000, REGULAR_INCL)).toEqual({ taxablePaise: 101695, taxPaise: 18305 });
  });

  it("adds 18% to an exclusive price", () => {
    expect(lineTax(100000, REGULAR_EXCL)).toEqual({ taxablePaise: 100000, taxPaise: 18000 });
    expect(lineTax(99999, REGULAR_EXCL)).toEqual({ taxablePaise: 99999, taxPaise: 18000 }); // 17999.82 → half up
  });

  it("charges no tax without regular registration", () => {
    expect(lineTax(120000, { gstMode: "composition", pricesIncludeGst: true })).toEqual({ taxablePaise: 120000, taxPaise: 0 });
    expect(lineTax(120000, { gstMode: "none", pricesIncludeGst: false })).toEqual({ taxablePaise: 120000, taxPaise: 0 });
  });
});

describe("a whole bill", () => {
  it("menu prices include GST: the customer pays the menu price, tax shown inside", () => {
    const bill = computeBill({ lines: lines(120000, 30000), discount: null, rules: REGULAR_INCL, tipPaise: 0, paidOnlinePaise: 50000 });
    expect(bill.subtotalPaise).toBe(150000);
    expect(bill.totalPaise).toBe(150000);
    expect(bill.taxablePaise + bill.cgstPaise + bill.sgstPaise + bill.roundOffPaise).toBe(bill.totalPaise);
    expect(bill.cgstPaise - bill.sgstPaise).toBeLessThanOrEqual(1);
    expect(bill.duePaise).toBe(100000);
  });

  it("menu prices exclude GST: 18% on top, rounded to the rupee", () => {
    const bill = computeBill({ lines: lines(99900), discount: null, rules: REGULAR_EXCL, tipPaise: 0, paidOnlinePaise: 0 });
    // 999 + 179.82 = 1178.82 → ₹1,179, round off +18 paise.
    expect(bill.taxablePaise).toBe(99900);
    expect(bill.cgstPaise + bill.sgstPaise).toBe(17982);
    expect(bill.roundOffPaise).toBe(18);
    expect(bill.totalPaise).toBe(117900);
  });

  it("discount comes off before tax; tip goes on top and isn't taxed", () => {
    const bill = computeBill({
      lines: lines(100000, 50000),
      discount: { type: "percent", percent: 10 },
      rules: REGULAR_EXCL,
      tipPaise: 20000,
      paidOnlinePaise: 50000,
    });
    expect(bill.discountPaise).toBe(15000);
    expect(bill.lines.map((l) => l.discountPaise)).toEqual([10000, 5000]);
    expect(bill.taxablePaise).toBe(135000);
    expect(bill.cgstPaise + bill.sgstPaise).toBe(24300);
    expect(bill.totalPaise).toBe(159300);
    expect(bill.duePaise).toBe(159300 + 20000 - 50000);
  });

  it("rounds a composition bill to the rupee with no tax", () => {
    const bill = computeBill({ lines: lines(49950), discount: null, rules: { gstMode: "composition", pricesIncludeGst: true }, tipPaise: 0, paidOnlinePaise: 0 });
    expect(bill).toMatchObject({ cgstPaise: 0, sgstPaise: 0, roundOffPaise: 50, totalPaise: 50000 });
  });

  it("says when more was paid online than the bill", () => {
    const bill = computeBill({ lines: lines(30000), discount: null, rules: REGULAR_INCL, tipPaise: 0, paidOnlinePaise: 50000 });
    expect(bill.duePaise).toBe(-20000);
  });

  it("a free visit is a ₹0 bill", () => {
    const bill = computeBill({ lines: lines(0), discount: null, rules: REGULAR_INCL, tipPaise: 0, paidOnlinePaise: 0 });
    expect(bill).toMatchObject({ totalPaise: 0, duePaise: 0, roundOffPaise: 0 });
  });
});

describe("numbering", () => {
  it("rounds half up to the rupee", () => {
    expect(roundToRupee(117882)).toBe(117900);
    expect(roundToRupee(117850)).toBe(117900);
    expect(roundToRupee(117849)).toBe(117800);
  });

  it("counts financial years from April", () => {
    expect(financialYear("2027-03-31")).toBe(2026);
    expect(financialYear("2027-04-01")).toBe(2027);
    expect(financialYear("2026-12-15")).toBe(2026);
  });

  it("numbers bills within 16 characters", () => {
    expect(billNumber("INV", 2026, 1)).toBe("INV/2627/0001");
    expect(billNumber("GLOSS", 2099, 99999)).toBe("GLOSS/9900/99999");
    expect(billNumber("GLOSS", 2099, 99999).length).toBeLessThanOrEqual(16);
  });

  it("checks GSTIN format", () => {
    expect(GSTIN_PATTERN.test("07AAACB1234C1Z5")).toBe(true);
    expect(GSTIN_PATTERN.test("07aaacb1234c1z5")).toBe(false);
    expect(GSTIN_PATTERN.test("07AAACB1234C1X5")).toBe(false);
  });
});
