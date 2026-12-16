import { describe, expect, it } from "vitest";
import { clockDay, dayState, distanceM, isMonthKey, judgePlace, monthRange, parseMapPin, parsePersonKey, shiftMonth, summarise } from "@/lib/attendance";
import { fromIst } from "@/lib/time";

const PIN = { lat: 28.5672, lng: 77.21 };
/** A point `m` metres north of the pin. */
const north = (m: number, accuracy: number) => ({ lat: PIN.lat + m / 111_195, lng: PIN.lng, accuracy });

describe("location check", () => {
  it("measures distance in metres", () => {
    expect(distanceM(PIN, PIN)).toBe(0);
    expect(Math.abs(distanceM(PIN, north(500, 0)) - 500)).toBeLessThanOrEqual(1);
  });

  it("forgives the phone's error up to 100 m, and only calls it away when it must be", () => {
    expect(judgePlace(PIN, north(140, 10), 150).place).toBe("near");
    expect(judgePlace(PIN, north(220, 80), 150).place).toBe("near");
    expect(judgePlace(PIN, north(400, 50), 150).place).toBe("away");
    // Claiming a huge error doesn't count as being there.
    expect(judgePlace(PIN, north(5000, 20_000), 150)).toEqual({ place: "unsure", distanceM: expect.any(Number) });
  });

  it("says why it couldn't check", () => {
    expect(judgePlace(null, north(0, 5), 150)).toEqual({ place: "unset", distanceM: null });
    expect(judgePlace(PIN, null, 150)).toEqual({ place: "off", distanceM: null });
  });
});

describe("parseMapPin", () => {
  it("reads coordinates and full Google Maps links, preferring the place over the screen's middle", () => {
    expect(parseMapPin(" 28.5672, 77.2100 ")).toEqual(PIN);
    expect(parseMapPin("(28.5672, 77.2100)")).toEqual(PIN);
    expect(parseMapPin("https://www.google.com/maps/place/Salon/@28.6,77.3,17z/data=!3m1!8m2!3d28.5672!4d77.21!16s")).toEqual(PIN);
    expect(parseMapPin("https://www.google.com/maps/@28.5672,77.21,17z")).toEqual(PIN);
    expect(parseMapPin("https://www.google.com/maps?q=28.5672%2C77.21")).toEqual(PIN);
  });
  it("refuses short links, swapped numbers and nonsense", () => {
    for (const bad of ["https://maps.app.goo.gl/abc123", "77.21, 28.5672", "Safdarjung", "", "%E0%A4%A"]) expect(parseMapPin(bad)).toBeNull();
  });
});

describe("clockDay", () => {
  it("keeps an evening past midnight on the day it started, until 4 am IST", () => {
    expect(clockDay(fromIst("2026-12-19", 23 * 60))).toEqual({ date: "2026-12-19", minutes: 23 * 60 });
    expect(clockDay(fromIst("2026-12-20", 30))).toEqual({ date: "2026-12-19", minutes: 1470 });
    expect(clockDay(fromIst("2026-12-20", 240))).toEqual({ date: "2026-12-20", minutes: 240 });
  });
});

describe("dayState", () => {
  const shift = { start: 660, end: 1200 }; // 11:00 – 20:00
  const day = (over: Partial<Parameters<typeof dayState>[0]> = {}) => dayState({ shift, leave: [], stretches: [], lateMin: 10, now: null, ...over });

  it("is late only after the allowed minutes", () => {
    expect(day({ stretches: [{ in: 670, out: 1200 }] })).toMatchObject({ status: "done", lateBy: 0, workedMin: 530 });
    expect(day({ stretches: [{ in: 671, out: 1200 }] })).toMatchObject({ lateBy: 11 });
  });

  it("goes from expected to missing to absent while nobody comes", () => {
    expect(day({ now: 600 }).status).toBe("expected");
    expect(day({ now: 670 }).status).toBe("expected");
    expect(day({ now: 671 })).toMatchObject({ status: "missing", lateBy: 11 });
    expect(day({ now: 1200 }).status).toBe("absent");
    expect(day().status).toBe("absent");
  });

  it("moves the due time when leave covers the morning, and counts full leave as leave", () => {
    const morning = [{ start: 600, end: 840 }];
    expect(day({ leave: morning, now: 845 })).toMatchObject({ status: "expected", dueAt: 840 });
    expect(day({ leave: morning, stretches: [{ in: 838, out: 1200 }] }).lateBy).toBe(0);
    expect(day({ leave: [{ start: 0, end: 1440 }] })).toMatchObject({ status: "leave", lateBy: 0 });
    // Back-to-back leave adds up; leave later in the day changes nothing.
    expect(day({ leave: [{ start: 840, end: 1440 }, { start: 0, end: 840 }] }).status).toBe("leave");
    expect(day({ leave: [{ start: 1000, end: 1440 }] }).status).toBe("absent");
  });

  it("counts several stretches, and flags a forgotten clock-out without guessing hours", () => {
    expect(day({ stretches: [{ in: 900, out: 1200 }, { in: 660, out: 840 }] })).toMatchObject({ status: "done", workedMin: 480, lateBy: 0 });
    expect(day({ stretches: [{ in: 660, out: null }] })).toMatchObject({ status: "no_out", workedMin: 0 });
    expect(day({ stretches: [{ in: 660, out: null }], now: 700 }).status).toBe("in");
  });

  it("never calls someone late or absent on a day they weren't planned", () => {
    expect(day({ shift: null }).status).toBe("off");
    expect(day({ shift: null, stretches: [{ in: 900, out: 1000 }] })).toMatchObject({ status: "done", lateBy: 0 });
  });

  it("adds up a month", () => {
    const of = (over: Parameters<typeof day>[0], away = 0) => ({ shift, state: day(over), away });
    const days = [of({ stretches: [{ in: 700, out: 1200 }] }, 1), of({ stretches: [{ in: 660, out: null }] }), of({}), of({ leave: [{ start: 0, end: 1440 }] }), of({ now: 900 })];
    // Today's "late and not in" isn't a late day yet: they may still turn out absent.
    expect(summarise(days)).toEqual({ scheduled: 5, worked: 2, absent: 1, leave: 1, late: 1, workedMin: 500, noOut: 1, away: 1 });
  });
});

describe("months and people", () => {
  it("steps over year ends and leap days", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
    expect(monthRange("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(isMonthKey("2026-13")).toBe(false);
  });
  it("reads a person from a link, and nothing else", () => {
    const id = "01a27d37-fea5-7e71-a055-e4cacabc2923";
    expect(parsePersonKey(`artist-${id}`)).toEqual({ kind: "artist", id });
    expect(parsePersonKey(`owner-${id}`)).toBeNull();
    expect(parsePersonKey(undefined)).toBeNull();
  });
});
