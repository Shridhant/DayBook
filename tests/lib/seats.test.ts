import { describe, expect, it } from "vitest";
import { countSeats, freeAroundLabel, inUseCount, nextSeatNames, seatNow, studioOpenNow, type OpeningHours } from "@/lib/seats";
import { fromIst } from "@/lib/time";

// 2026-12-22 is a Tuesday (weekday 2).
const at = (minutes: number, date = "2026-12-22") => fromIst(date, minutes);

describe("seatNow", () => {
  it("keeps today's status and a free-around time still to come", () => {
    const seat = { status: "occupied" as const, freeAt: at(16 * 60 + 30), statusAt: at(15 * 60) };
    expect(seatNow(seat, at(16 * 60))).toEqual({ status: "occupied", freeAt: at(16 * 60 + 30) });
  });

  it("drops a free-around time that has passed, but stays occupied", () => {
    const seat = { status: "occupied" as const, freeAt: at(16 * 60), statusAt: at(15 * 60) };
    expect(seatNow(seat, at(16 * 60))).toEqual({ status: "occupied", freeAt: null });
  });

  it("lets occupied and on a break lapse to free on a new day in India", () => {
    const lateLastNight = { freeAt: null, statusAt: at(23 * 60 + 50, "2026-12-21") };
    expect(seatNow({ ...lateLastNight, status: "occupied" }, at(10))).toEqual({ status: "free", freeAt: null });
    expect(seatNow({ ...lateLastNight, status: "break" }, at(10))).toEqual({ status: "free", freeAt: null });
  });

  it("keeps not in use until someone changes it", () => {
    expect(seatNow({ status: "out", freeAt: null, statusAt: at(600, "2026-12-01") }, at(600))).toEqual({ status: "out", freeAt: null });
  });

  it("uses the India date, not UTC: 1 am IST is the next day", () => {
    // 11:30 pm IST on the 21st and 1 am IST on the 22nd are both the 21st in UTC.
    const seat = { status: "occupied" as const, freeAt: null, statusAt: at(23 * 60 + 30, "2026-12-21") };
    expect(seatNow(seat, at(60)).status).toBe("free");
  });
});

describe("freeAroundLabel", () => {
  it("rounds up to the next 5 minutes", () => {
    expect(freeAroundLabel(at(16 * 60 + 31))).toBe("Free around 4:35 pm");
    expect(freeAroundLabel(at(16 * 60 + 30))).toBe("Free around 4:30 pm");
  });
});

describe("countSeats", () => {
  it("counts each status, and seats in use leave out not in use", () => {
    const counts = countSeats(["free", "free", "occupied", "break", "out"]);
    expect(counts).toEqual({ free: 2, occupied: 1, break: 1, out: 1, total: 5 });
    expect(inUseCount(counts)).toBe(4);
  });
});

describe("nextSeatNames", () => {
  it("numbers a new group from 1", () => {
    expect(nextSeatNames("Nails", [], 3)).toEqual(["Nails 1", "Nails 2", "Nails 3"]);
  });

  it("carries on after the highest number, ignoring case and renamed seats", () => {
    expect(nextSeatNames("Nails", ["nails 1", "Nails 4", "Window seat", "Nails x"], 2)).toEqual(["Nails 5", "Nails 6"]);
  });

  it("trims the group name", () => {
    expect(nextSeatNames("  Pedicure ", [], 1)).toEqual(["Pedicure 1"]);
  });
});

describe("studioOpenNow", () => {
  const hours: OpeningHours = { 2: { opens: 11 * 60, closes: 20 * 60 } };

  it("is open inside today's hours, closed at closing time", () => {
    expect(studioOpenNow(hours, false, at(11 * 60))).toEqual({ open: true });
    expect(studioOpenNow(hours, false, at(20 * 60))).toEqual({ open: false, opensAt: null });
  });

  it("says when it opens later today", () => {
    expect(studioOpenNow(hours, false, at(9 * 60))).toEqual({ open: false, opensAt: 11 * 60 });
  });

  it("is closed on a closed day or a day without hours", () => {
    expect(studioOpenNow(hours, true, at(12 * 60))).toEqual({ open: false, opensAt: null });
    expect(studioOpenNow(hours, false, at(12 * 60, "2026-12-23"))).toEqual({ open: false, opensAt: null });
  });
});
