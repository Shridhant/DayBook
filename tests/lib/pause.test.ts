import { describe, expect, it } from "vitest";
import { isFullyPaused, isPausedOn, pauseLength, toPause } from "@/lib/pause";

const TODAY = "2026-12-16";

describe("pausing online bookings", () => {
  it("covers days up to and including the last one, or every day while open-ended", () => {
    expect(isPausedOn(null, TODAY)).toBe(false);
    const until = { until: "2026-12-18" };
    expect([isPausedOn(until, TODAY), isPausedOn(until, "2026-12-18"), isPausedOn(until, "2026-12-19")]).toEqual([true, true, false]);
    expect(isPausedOn({ until: null }, "2027-12-16")).toBe(true);
  });

  it("is full only when no day in the booking window is left", () => {
    expect(isFullyPaused({ until: null }, TODAY, 30)).toBe(true);
    expect(isFullyPaused({ until: TODAY }, TODAY, 30)).toBe(false);
    expect(isFullyPaused({ until: "2027-01-13" }, TODAY, 30)).toBe(false);
    expect(isFullyPaused({ until: "2027-01-14" }, TODAY, 30)).toBe(true); // the 30th day
  });

  it("says for how long", () => {
    expect(pauseLength({ until: TODAY }, TODAY)).toBe("for today");
    expect(pauseLength({ until: "2026-12-19" }, TODAY)).toBe("until the end of Sat, 19 Dec");
    expect(pauseLength({ until: null }, TODAY)).toBe("for now");
    expect(toPause(false, null)).toBeNull();
  });
});
