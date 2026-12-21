import { describe, expect, it } from "vitest";
import { fillShare, freeLeft, intersectSpans, isFilledNow, isOpenNow, liveSeat, mergeSpans, seatBadge, seatDay, subtractSpans } from "@/lib/seats";

const h = (hour: number, minute = 0) => hour * 60 + minute;
const span = (start: number, end: number) => ({ start, end });

describe("spans", () => {
  it("merges overlapping and touching spans, in order, dropping empty ones", () => {
    expect(mergeSpans([span(h(14), h(16)), span(h(11), h(13)), span(h(13), h(14)), span(h(15), h(15))])).toEqual([span(h(11), h(16))]);
  });

  it("subtracts a cut from the middle and the edges", () => {
    expect(subtractSpans([span(h(11), h(20))], [span(h(13), h(14)), span(h(19), h(21))])).toEqual([span(h(11), h(13)), span(h(14), h(19))]);
    expect(subtractSpans([span(h(11), h(20))], [span(h(10), h(21))])).toEqual([]);
  });

  it("intersects", () => {
    expect(intersectSpans([span(h(11), h(15)), span(h(16), h(20))], [span(h(14), h(17))])).toEqual([span(h(14), h(15)), span(h(16), h(17))]);
  });
});

describe("seatDay", () => {
  const shifts = [span(h(11), h(20))];

  it("counts open time, booked time and the gaps", () => {
    const day = seatDay({ shifts, leave: [], booked: [span(h(11), h(12, 30)), span(h(15), h(16))], closed: false });
    expect(day.capacityMin).toBe(540);
    expect(day.bookedMin).toBe(150);
    expect(day.gaps).toEqual([span(h(12, 30), h(15)), span(h(16), h(20))]);
    expect(fillShare(day.bookedMin, day.capacityMin)).toBeCloseTo(150 / 540);
  });

  it("takes leave out of the open time", () => {
    const day = seatDay({ shifts, leave: [span(h(11), h(14))], booked: [], closed: false });
    expect(day.capacityMin).toBe(360);
    expect(day.open).toEqual([span(h(14), h(20))]);
  });

  it("counts only booked time inside the shift, and is never more than full", () => {
    const day = seatDay({ shifts, leave: [], booked: [span(h(19), h(21))], closed: false });
    expect(day.bookedMin).toBe(60);
    expect(fillShare(900, 540)).toBe(1);
    expect(fillShare(0, 0)).toBe(0);
  });

  it("has no open time on a closed day", () => {
    expect(seatDay({ shifts, leave: [], booked: [span(h(12), h(13))], closed: true })).toMatchObject({ capacityMin: 0, bookedMin: 0, gaps: [] });
  });

  it("counts free time from now", () => {
    const { gaps } = seatDay({ shifts, leave: [], booked: [span(h(12), h(13))], closed: false });
    expect(freeLeft(gaps, h(11, 30))).toBe(30 + 420);
    expect(freeLeft(gaps, h(12, 30))).toBe(420);
    expect(freeLeft(gaps, h(21))).toBe(0);
  });
});

describe("liveSeat", () => {
  const open = [span(h(11), h(14)), span(h(16), h(20))];
  const bookings = [
    { id: "a", start: h(12), end: h(13) },
    { id: "b", start: h(13), end: h(13, 30) },
    { id: "late", start: h(19, 30), end: h(20, 30) },
  ];

  it("is busy while a booking runs, until the last of back-to-back ones that are running", () => {
    expect(liveSeat({ open, leave: [], bookings, now: h(12, 15) })).toEqual({ kind: "busy", bookingId: "a", until: h(13) });
    expect(liveSeat({ open, leave: [], bookings, now: h(13) })).toEqual({ kind: "busy", bookingId: "b", until: h(13, 30) });
  });

  it("stays busy past the end of the shift while the client is still there", () => {
    expect(liveSeat({ open, leave: [], bookings, now: h(20, 15) })).toEqual({ kind: "busy", bookingId: "late", until: h(20, 30) });
  });

  it("is free until the next booking or the end of the shift", () => {
    expect(liveSeat({ open, leave: [], bookings, now: h(11) })).toEqual({ kind: "free", until: h(12), nextBookingId: "a" });
    expect(liveSeat({ open, leave: [], bookings, now: h(13, 30) })).toEqual({ kind: "free", until: h(14), nextBookingId: "late" });
  });

  it("is off between split shifts, before the first and after the last", () => {
    expect(liveSeat({ open, leave: [], bookings, now: h(15) })).toEqual({ kind: "off", next: h(16) });
    expect(liveSeat({ open, leave: [], bookings, now: h(10) })).toEqual({ kind: "off", next: h(11) });
    expect(liveSeat({ open, leave: [], bookings: [], now: h(21) })).toEqual({ kind: "off", next: null });
  });

  it("is on leave during approved leave", () => {
    expect(liveSeat({ open: [span(h(14), h(20))], leave: [span(h(11), h(14))], bookings: [], now: h(12) })).toEqual({ kind: "leave", until: h(14) });
  });
});

describe("what a seat shows", () => {
  const busy = { kind: "busy", bookingId: "a", until: h(13) } as const;
  const free = { kind: "free", until: h(14), nextBookingId: null } as const;
  const off = { kind: "off", next: null } as const;

  it("follows the bookings when nobody set a status", () => {
    expect(seatBadge(null, busy)).toEqual({ label: "In the chair", tone: "accent" });
    expect(seatBadge(null, free).tone).toBe("success");
    expect(seatBadge(null, off).label).toBe("Off");
    expect(seatBadge(null, { kind: "off", next: h(16) }).label).toBe("Not started");
    expect(isFilledNow(null, busy)).toBe(true);
    expect(isOpenNow(null, off)).toBe(false);
  });

  it("lets a hand-set status win", () => {
    expect(seatBadge("occupied", free)).toEqual({ label: "In the chair", tone: "accent" });
    expect(seatBadge("break", busy)).toEqual({ label: "On a break", tone: "warning" });
    expect(seatBadge("closed", free).tone).toBe("danger");
    // A walk-in in the chair with no booking counts as filled; a break still counts as a staffed seat.
    expect(isFilledNow("occupied", off)).toBe(true);
    expect(isFilledNow("free", busy)).toBe(false);
    expect(isOpenNow("break", off)).toBe(true);
    expect(isOpenNow("closed", busy)).toBe(false);
  });
});
