import { describe, expect, it } from "vitest";
import type { BookingStatus } from "@/lib/booking-status";
import { newlyConfirmed } from "@/lib/calendar-live";

const b = (id: string, status: BookingStatus) => ({ id, status });

describe("newlyConfirmed", () => {
  const before = new Map<string, BookingStatus>([
    ["hold", "pending"],
    ["kept", "confirmed"],
    ["done", "completed"],
    ["gone", "cancelled"],
  ]);

  it("announces new confirmed bookings and holds that were just paid", () => {
    const now = [b("hold", "confirmed"), b("kept", "confirmed"), b("fresh", "confirmed"), b("done", "completed")];
    expect(newlyConfirmed(before, now).map((x) => x.id)).toEqual(["hold", "fresh"]);
  });

  it("stays quiet about new holds, reopened bookings and everything else", () => {
    const now = [b("new-hold", "pending"), b("done", "confirmed"), b("gone", "confirmed"), b("walked", "no_show")];
    // done → confirmed is a reopen; cancelled → confirmed can't happen, but if it did it isn't "new".
    expect(newlyConfirmed(before, now)).toEqual([]);
  });
});
