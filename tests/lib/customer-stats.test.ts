import { describe, expect, it } from "vitest";
import type { BookingStatus } from "@/lib/booking-status";
import { customerStats, type CustomerBookingFacts } from "@/lib/customer-stats";

const NOW = new Date("2026-12-11T06:30:00Z"); // 12:00 IST

let n = 0;
function booking(status: BookingStatus, startsAt: string, over: Partial<CustomerBookingFacts> = {}): CustomerBookingFacts {
  n += 1;
  return {
    id: `b${n}`,
    status,
    startsAt,
    date: startsAt.slice(0, 10),
    startMin: 720,
    staffId: "asha",
    staffName: "Asha",
    totalPaise: 100000,
    items: [{ name: "Gel" }],
    ...over,
  };
}

describe("customerStats", () => {
  it("is empty for someone who hasn't visited", () => {
    expect(customerStats([], NOW)).toEqual({
      visits: 0,
      spentPaise: 0,
      noShows: 0,
      cancelled: 0,
      firstVisit: null,
      lastVisit: null,
      next: null,
      favouriteArtist: null,
      usualServices: [],
    });
  });

  it("counts only bookings marked done as visits and spend", () => {
    const stats = customerStats(
      [
        booking("completed", "2026-10-01T06:30:00Z", { totalPaise: 150000 }),
        booking("completed", "2026-11-20T06:30:00Z", { totalPaise: 80000 }),
        booking("no_show", "2026-11-05T06:30:00Z"),
        booking("cancelled", "2026-11-10T06:30:00Z"),
        booking("confirmed", "2026-12-01T06:30:00Z"), // past but never marked: not a visit
      ],
      NOW,
    );
    expect(stats).toMatchObject({ visits: 2, spentPaise: 230000, noShows: 1, cancelled: 1, firstVisit: "2026-10-01", lastVisit: "2026-11-20" });
  });

  it("finds the soonest booking that hasn't started, including unpaid holds", () => {
    const stats = customerStats(
      [
        booking("confirmed", "2026-12-20T06:30:00Z", { staffName: "Mira" }),
        booking("pending", "2026-12-15T06:30:00Z", { startMin: 900, staffName: "Asha" }),
        booking("confirmed", "2026-12-11T05:30:00Z"), // started an hour ago
        booking("cancelled", "2026-12-12T06:30:00Z"),
      ],
      NOW,
    );
    expect(stats.next).toMatchObject({ date: "2026-12-15", startMin: 900, staffName: "Asha" });
  });

  it("picks the artist seen most, and the most recent one on a tie", () => {
    const visits = [
      booking("completed", "2026-09-01T06:30:00Z", { staffId: "mira", staffName: "Mira" }),
      booking("completed", "2026-10-01T06:30:00Z", { staffId: "asha", staffName: "Asha" }),
      booking("completed", "2026-11-01T06:30:00Z", { staffId: "mira", staffName: "Mira" }),
      booking("completed", "2026-11-15T06:30:00Z", { staffId: "asha", staffName: "Asha" }),
    ];
    expect(customerStats(visits, NOW).favouriteArtist).toEqual({ name: "Asha", visits: 2 });
    const more = [...visits, booking("completed", "2026-08-01T06:30:00Z", { staffId: "mira", staffName: "Mira" })];
    expect(customerStats(more, NOW).favouriteArtist).toEqual({ name: "Mira", visits: 3 });
    // No-shows don't make someone a favourite.
    expect(customerStats([booking("no_show", "2026-11-01T06:30:00Z")], NOW).favouriteArtist).toBeNull();
  });

  it("lists the top three services by visits, once per booking", () => {
    const stats = customerStats(
      [
        booking("completed", "2026-09-01T06:30:00Z", { items: [{ name: "Gel" }, { name: "Nail art" }, { name: "Nail art" }] }),
        booking("completed", "2026-10-01T06:30:00Z", { items: [{ name: "Gel" }, { name: "Removal" }] }),
        booking("completed", "2026-11-01T06:30:00Z", { items: [{ name: "Gel" }, { name: "Pedicure" }] }),
        booking("cancelled", "2026-11-02T06:30:00Z", { items: [{ name: "Extensions" }] }),
      ],
      NOW,
    );
    expect(stats.usualServices).toEqual([
      { name: "Gel", count: 3 },
      { name: "Nail art", count: 1 },
      { name: "Pedicure", count: 1 },
    ]);
  });
});
