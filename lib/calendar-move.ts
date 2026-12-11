import type { BookingStatus } from "./booking-status";

/**
 * Dragging a booking on the admin day calendar (components/admin/day-calendar.tsx): where it would
 * land, and why it can't, worked out in the browser so the front desk sees it before letting go.
 * The server checks the same rules again with live data (moveBookingByAdmin), so this is only
 * feedback, never the guard. Times are IST minutes since midnight.
 */

type Range = { start: number; end: number };

export type MoveColumn = {
  id: string;
  name: string;
  /** False for a former artist who still has a booking that day. */
  active: boolean;
  shifts: Range[];
  leave: Range[];
  /** Services this artist can do. */
  serviceIds: string[];
};

export type MoveBlock = {
  id: string;
  staffId: string;
  startMin: number;
  endMin: number;
  status: BookingStatus;
  holdExpiresAt: string | null;
  customerName: string;
};

/** The nearest start on the slot grid, which is aligned to the clock (:00 :15 :30 …), like computeSlots. */
export function snapToInterval(minutes: number, intervalMin: number): number {
  return Math.round(minutes / intervalMin) * intervalMin;
}

const overlaps = (a: Range, b: Range) => a.start < b.end && b.start < a.end;

/** Same as availability: confirmed and completed bookings block, and so do holds still running. */
function blocks(b: MoveBlock, now: Date): boolean {
  if (b.status === "confirmed" || b.status === "completed") return true;
  return b.status === "pending" && b.holdExpiresAt !== null && new Date(b.holdExpiresAt) > now;
}

/** Why the booking can't go to `column` at `startMin`, or null if it can. */
export function dropProblem(params: {
  booking: { id: string; durationMin: number; items: { serviceId: string | null; name: string }[] };
  column: MoveColumn;
  startMin: number;
  opening: Range | null;
  closed: boolean;
  /** Earliest allowed start: now (IST minutes) when the day is today, 0 for a future day, Infinity for a past one. */
  earliestMin: number;
  others: MoveBlock[];
  now: Date;
}): string | null {
  const { booking, column, startMin, opening, others } = params;
  const slot = { start: startMin, end: startMin + booking.durationMin };

  if (params.closed) return "The salon is closed that day";
  if (slot.start < params.earliestMin) return "That time has passed";
  if (!opening || slot.start < opening.start || slot.end > opening.end) return "Outside opening hours";

  if (!column.active) return `${column.name} no longer takes bookings`;
  const missing = booking.items.find((i) => i.serviceId === null || !column.serviceIds.includes(i.serviceId));
  if (missing) return `${column.name} doesn't do ${missing.name}`;

  if (!column.shifts.some((s) => s.start <= slot.start && slot.end <= s.end)) return `${column.name} isn't working then`;
  if (column.leave.some((l) => overlaps(l, slot))) return `${column.name} is on leave then`;

  const clash = others.find(
    (b) => b.id !== booking.id && b.staffId === column.id && blocks(b, params.now) && overlaps({ start: b.startMin, end: b.endMin }, slot),
  );
  if (clash) return `Clashes with ${clash.customerName}`;
  return null;
}
