import { formatInstantTime, istToday, toIst, type Weekday } from "./time";

/**
 * Seats: the studio's real chairs and stations, in groups the front desk names (AGENTS.md §7
 * "Seats"). Pure rules shared by the server, the admin board and the public live view.
 */

export const SEAT_STATUSES = ["free", "occupied", "break", "out"] as const;
export type SeatStatus = (typeof SEAT_STATUSES)[number];

export const SEAT_STATUS_LABEL: Record<SeatStatus, string> = {
  free: "Free",
  occupied: "Occupied",
  break: "On a break",
  out: "Not in use",
};

export type SeatTone = "success" | "accent" | "warning" | "neutral";
export const SEAT_TONE: Record<SeatStatus, SeatTone> = { free: "success", occupied: "accent", break: "warning", out: "neutral" };

/** "Free in about…" choices when a seat is marked occupied, in minutes; null = not sure. */
export const FREE_IN_OPTIONS = [15, 30, 45, 60, 90] as const;
export const MAX_FREE_IN_MIN = 240;

export const MAX_GROUP_SEATS = 30;
export const SEAT_NAME_MAX = 40;

/** What a seat's row says. */
export type SeatState = { status: SeatStatus; freeAt: Date | null; statusAt: Date };

/**
 * The seat as it is now. Occupied and On a break are about one day: set on an earlier day (in
 * India) they read as free, so a chair nobody reset last night doesn't look busy all morning.
 * Not in use stays until someone changes it. A "free around" time that has passed is dropped.
 */
export function seatNow(seat: SeatState, now: Date): { status: SeatStatus; freeAt: Date | null } {
  if ((seat.status === "occupied" || seat.status === "break") && istToday(seat.statusAt) !== istToday(now)) {
    return { status: "free", freeAt: null };
  }
  const freeAt = seat.status === "occupied" && seat.freeAt && seat.freeAt > now ? seat.freeAt : null;
  return { status: seat.status, freeAt };
}

/** "Free around 4:30 pm", rounded up to 5 minutes so customers aren't given false precision. */
export function freeAroundLabel(freeAt: Date): string {
  const step = 5 * 60_000;
  return `Free around ${formatInstantTime(new Date(Math.ceil(freeAt.getTime() / step) * step))}`;
}

export type SeatCounts = Record<SeatStatus, number> & { total: number };

export function countSeats(statuses: readonly SeatStatus[]): SeatCounts {
  const counts: SeatCounts = { free: 0, occupied: 0, break: 0, out: 0, total: statuses.length };
  for (const s of statuses) counts[s] += 1;
  return counts;
}

/** Seats that take clients today: everything but Not in use. */
export const inUseCount = (c: SeatCounts) => c.total - c.out;

/**
 * Names for `count` new seats in a group: "Nails 1", "Nails 2"… after the highest number already
 * used with that group name, so adding more never repeats a name.
 */
export function nextSeatNames(groupName: string, existing: readonly string[], count: number): string[] {
  const base = groupName.trim().slice(0, SEAT_NAME_MAX - 3);
  const prefix = `${base.toLowerCase()} `;
  let highest = 0;
  for (const name of existing) {
    const lower = name.trim().toLowerCase();
    if (!lower.startsWith(prefix)) continue;
    const n = Number(lower.slice(prefix.length));
    if (Number.isInteger(n) && n > highest) highest = n;
  }
  return Array.from({ length: count }, (_, i) => `${base} ${highest + i + 1}`);
}

/** Opening hours by weekday (0 = Sunday), minutes since IST midnight; missing = closed. */
export type OpeningHours = Partial<Record<Weekday, { opens: number; closes: number }>>;

export type StudioOpen = { open: true } | { open: false; opensAt: number | null };

/** Is the studio open right now? Closed: `opensAt` is today's opening time if it's still to come. */
export function studioOpenNow(hours: OpeningHours, closedToday: boolean, now: Date): StudioOpen {
  const { weekday, minutes } = toIst(now);
  const today = hours[weekday];
  if (closedToday || !today) return { open: false, opensAt: null };
  if (minutes >= today.opens && minutes < today.closes) return { open: true };
  return { open: false, opensAt: minutes < today.opens ? today.opens : null };
}
