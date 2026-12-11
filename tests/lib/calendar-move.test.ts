import { describe, expect, it } from "vitest";
import { dropProblem, snapToInterval, type MoveBlock, type MoveColumn } from "@/lib/calendar-move";

const NOW = new Date("2026-12-11T06:30:00Z"); // 12:00 IST

const riya: MoveColumn = {
  id: "riya",
  name: "Riya",
  active: true,
  shifts: [{ start: 660, end: 1200 }], // 11:00–20:00
  leave: [],
  serviceIds: ["gel", "art"],
};

const booking = { id: "b1", durationMin: 60, items: [{ serviceId: "gel", name: "Gel" }] };

function block(over: Partial<MoveBlock>): MoveBlock {
  return { id: "x", staffId: "riya", startMin: 900, endMin: 960, status: "confirmed", holdExpiresAt: null, customerName: "Asha", ...over };
}

function problem(over: Partial<Parameters<typeof dropProblem>[0]> = {}) {
  return dropProblem({
    booking,
    column: riya,
    startMin: 840, // 14:00
    opening: { start: 660, end: 1200 },
    closed: false,
    earliestMin: 0,
    others: [],
    now: NOW,
    ...over,
  });
}

describe("snapToInterval", () => {
  it("rounds to the nearest grid line", () => {
    expect(snapToInterval(847, 15)).toBe(840);
    expect(snapToInterval(853, 15)).toBe(855);
    expect(snapToInterval(840, 30)).toBe(840);
  });
});

describe("dropProblem", () => {
  it("accepts a free time inside the shift", () => {
    expect(problem()).toBeNull();
  });

  it("allows ending exactly at the end of the shift and at closing", () => {
    expect(problem({ startMin: 1140 })).toBeNull();
    expect(problem({ startMin: 1150 })).toBe("Outside opening hours");
  });

  it("refuses a closed day, a past time and times outside opening hours", () => {
    expect(problem({ closed: true })).toBe("The salon is closed that day");
    expect(problem({ earliestMin: 900 })).toBe("That time has passed");
    expect(problem({ startMin: 600 })).toBe("Outside opening hours");
    expect(problem({ opening: null })).toBe("Outside opening hours");
  });

  it("names the service an artist can't do", () => {
    const meera = { ...riya, id: "meera", name: "Meera", serviceIds: ["art"] };
    expect(problem({ column: meera })).toBe("Meera doesn't do Gel");
    expect(problem({ booking: { ...booking, items: [{ serviceId: null, name: "Old service" }] } })).toBe("Riya doesn't do Old service");
    expect(problem({ column: { ...riya, active: false } })).toBe("Riya no longer takes bookings");
  });

  it("needs the whole booking inside one shift", () => {
    const split = { ...riya, shifts: [{ start: 660, end: 870 }, { start: 900, end: 1200 }] };
    expect(problem({ column: split, startMin: 840 })).toBe("Riya isn't working then");
    expect(problem({ column: split, startMin: 900 })).toBeNull();
  });

  it("refuses approved leave", () => {
    expect(problem({ column: { ...riya, leave: [{ start: 870, end: 1200 }] } })).toBe("Riya is on leave then");
  });

  it("refuses an overlap with another booking for the same artist, but not back-to-back", () => {
    expect(problem({ others: [block({ startMin: 870, endMin: 930 })] })).toBe("Clashes with Asha");
    expect(problem({ others: [block({ startMin: 900, endMin: 960 })] })).toBeNull();
    expect(problem({ others: [block({ startMin: 870, endMin: 930, staffId: "meera" })] })).toBeNull();
  });

  it("ignores the booking being moved, cancelled bookings and lapsed holds", () => {
    expect(problem({ others: [block({ id: "b1", startMin: 870, endMin: 930 })] })).toBeNull();
    expect(problem({ others: [block({ status: "cancelled", startMin: 870, endMin: 930 })] })).toBeNull();
    const lapsed = block({ status: "pending", holdExpiresAt: "2026-12-11T06:00:00Z", startMin: 870, endMin: 930 });
    expect(problem({ others: [lapsed] })).toBeNull();
    const live = block({ status: "pending", holdExpiresAt: "2026-12-11T06:45:00Z", startMin: 870, endMin: 930 });
    expect(problem({ others: [live] })).toBe("Clashes with Asha");
  });
});
