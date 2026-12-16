import { describe, expect, it } from "vitest";
import { canCloseDay, expectedCash, fyMonths, monthRange, overShort, parseBillFilters, tipsPaidOut } from "@/lib/drawer";

describe("the cash drawer", () => {
  it("expects the float plus cash taken, minus tips when artists take them daily", () => {
    expect(expectedCash({ floatPaise: 200000, cashTakenPaise: 150000, tipsPaise: 30000, tipsPayout: "daily" })).toBe(320000);
    expect(expectedCash({ floatPaise: 200000, cashTakenPaise: 150000, tipsPaise: 30000, tipsPayout: "later" })).toBe(350000);
  });

  it("can expect less than the float when tips came by UPI", () => {
    expect(expectedCash({ floatPaise: 0, cashTakenPaise: 0, tipsPaise: 20000, tipsPayout: "daily" })).toBe(-20000);
    expect(tipsPaidOut(20000, "later")).toBe(0);
  });

  it("says over as positive and short as negative", () => {
    expect(overShort(105000, 100000)).toBe(5000);
    expect(overShort(99000, 100000)).toBe(-1000);
    expect(overShort(0, -20000)).toBe(20000);
  });

  it("lets the front desk close today only, the owner any day up to today", () => {
    expect(canCloseDay("receptionist", "2026-12-14", "2026-12-14")).toBe(true);
    expect(canCloseDay("receptionist", "2026-12-13", "2026-12-14")).toBe(false);
    expect(canCloseDay("owner", "2026-11-01", "2026-12-14")).toBe(true);
    expect(canCloseDay("owner", "2026-12-15", "2026-12-14")).toBe(false);
    expect(canCloseDay("staff", "2026-12-14", "2026-12-14")).toBe(false);
  });
});

describe("months and filters", () => {
  it("lists a financial year's months from April to March", () => {
    const months = fyMonths(2026);
    expect(months).toHaveLength(12);
    expect(months[0]).toBe("2026-04");
    expect(months[8]).toBe("2026-12");
    expect(months[9]).toBe("2027-01");
    expect(months[11]).toBe("2027-03");
  });

  it("gives a month's first and last day", () => {
    expect(monthRange("2027-02")).toEqual({ from: "2027-02-01", to: "2027-02-28" });
    expect(monthRange("2026-12")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });

  it("defaults bill filters to this month so far and drops unknown values", () => {
    expect(parseBillFilters({}, "2026-12-14")).toEqual({ from: "2026-12-01", to: "2026-12-14", locationId: null, status: null, method: null, q: null });
    expect(parseBillFilters({ from: "2026-12-10", to: "2026-12-01", studio: "not-an-id", status: "void", method: "bitcoin", q: "  riya " }, "2026-12-14")).toEqual({
      from: "2026-12-01",
      to: "2026-12-10",
      locationId: null,
      status: "void",
      method: null,
      q: "riya",
    });
  });
});
