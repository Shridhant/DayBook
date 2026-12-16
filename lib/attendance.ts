import { addDays, isDateKey, toIst, type DateKey } from "./time";

/**
 * Attendance rules (AGENTS.md §7 "Attendance"). Pure, shared by the server and the screens.
 * Location is a hint, not proof: it never stops anyone from clocking in, it only tells the owner.
 */

/** An artist is their staff profile; the front desk is their login. The owner isn't tracked. */
export const PERSON_KINDS = ["artist", "desk"] as const;
export type PersonKind = (typeof PERSON_KINDS)[number];
export type PersonRef = { kind: PersonKind; id: string };

export const personKey = (p: PersonRef) => `${p.kind}-${p.id}`;

export function parsePersonKey(key: string | undefined): PersonRef | null {
  const m = /^(artist|desk)-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(key ?? "");
  return m ? { kind: m[1] as PersonKind, id: m[2] } : null;
}

/* ---------- The working day ---------- */

/** A late evening still belongs to the day it started: the next one begins at 4 am. */
const DAY_STARTS_AT = 4 * 60;

/** The working day right now, and minutes since its midnight (past 1440 after midnight). */
export function clockDay(now: Date): { date: DateKey; minutes: number } {
  const ist = toIst(now);
  return ist.minutes >= DAY_STARTS_AT ? { date: ist.date, minutes: ist.minutes } : { date: addDays(ist.date, -1), minutes: ist.minutes + 1440 };
}

/* ---------- Where they were ---------- */

export type LatLng = { lat: number; lng: number };
/** What the phone reports; `accuracy` is its own guess of how wrong it may be, in metres. */
export type Fix = LatLng & { accuracy: number };

/**
 * near: at the studio. away: not there, even allowing for the phone's error. unsure: too rough to
 * say. off: they didn't share a location. unset: the studio has no map pin to compare with.
 */
export type Place = "near" | "away" | "unsure" | "off" | "unset";

const EARTH_M = 6_371_000;
const rad = (deg: number) => (deg * Math.PI) / 180;

export function distanceM(a: LatLng, b: LatLng): number {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return Math.round(2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(h))));
}

/** Indoors a phone is often this far off, so that much is forgiven. More than this proves nothing. */
const FORGIVEN_M = 100;

export function judgePlace(pin: LatLng | null, fix: Fix | null, radiusM: number): { place: Place; distanceM: number | null } {
  if (!pin) return { place: "unset", distanceM: null };
  if (!fix) return { place: "off", distanceM: null };
  const distance = distanceM(pin, fix);
  if (distance - Math.min(fix.accuracy, FORGIVEN_M) <= radiusM) return { place: "near", distanceM: distance };
  return { place: distance - fix.accuracy > radiusM ? "away" : "unsure", distanceM: distance };
}

/**
 * A studio's map pin from what an owner can copy: "28.5672, 77.2100" or a full Google Maps link.
 * Short links (maps.app.goo.gl) don't contain the position. Null if there's none, or it's outside
 * India (usually the two numbers swapped).
 */
export function parseMapPin(text: string): LatLng | null {
  const number = String.raw`(-?\d{1,3}\.\d+)`;
  let t = text.trim();
  try {
    t = decodeURIComponent(t);
  } catch {
    // Not a link, or a broken one: use it as typed.
  }
  // In a place link, !3d…!4d is the place itself; @… is only the middle of the screen.
  const patterns = [`!3d${number}!4d${number}`, String.raw`[?&](?:q|query|ll|destination)=(?:loc:)?${number},\s*\+?${number}`, `@${number},${number}`, String.raw`^\(?${number}[,\s]\s*${number}\)?$`];
  for (const pattern of patterns) {
    const m = new RegExp(pattern).exec(t);
    if (!m) continue;
    const pin = { lat: Number(m[1]), lng: Number(m[2]) };
    return isInIndia(pin) ? pin : null;
  }
  return null;
}

export const isInIndia = ({ lat, lng }: LatLng) => lat >= 6 && lat <= 38 && lng >= 68 && lng <= 98;

/* ---------- One person's day ---------- */

type Range = { start: number; end: number };
export type Stretch = { in: number; out: number | null };

export type DayStatus =
  | "off" // not planned to work, and didn't
  | "leave" // approved leave for the whole shift
  | "expected" // today, not due yet (or only just)
  | "missing" // today, late and still not in
  | "in" // working now
  | "done" // clocked out
  | "no_out" // a past day they never clocked out of: hours unknown
  | "absent"; // planned to work, never came

export type DayState = {
  status: DayStatus;
  /** When they were due, after any leave that covers the start of the shift. */
  dueAt: number | null;
  /** Minutes late, once past the allowed minutes; 0 = on time. */
  lateBy: number;
  /** Minutes worked in finished stretches. */
  workedMin: number;
};

/** All times are minutes since the day's midnight. `now` is null for a day that's over. */
export function dayState(day: { shift: Range | null; leave: Range[]; stretches: Stretch[]; lateMin: number; now: number | null }): DayState {
  const stretches = [...day.stretches].sort((a, b) => a.in - b.in);
  const workedMin = stretches.reduce((sum, s) => sum + (s.out === null ? 0 : s.out - s.in), 0);

  let dueAt = day.shift?.start ?? null;
  for (const l of [...day.leave].sort((a, b) => a.start - b.start)) if (dueAt !== null && l.start <= dueAt && l.end > dueAt) dueAt = l.end;
  const onLeave = day.shift !== null && dueAt !== null && dueAt >= day.shift.end;
  if (onLeave) dueAt = null;

  const lateness = (at: number) => (dueAt !== null && at - dueAt > day.lateMin ? at - dueAt : 0);
  if (stretches.length) {
    const open = stretches.some((s) => s.out === null);
    return { status: open ? (day.now === null ? "no_out" : "in") : "done", dueAt, lateBy: lateness(stretches[0].in), workedMin };
  }
  const state = (status: DayStatus, lateBy = 0): DayState => ({ status, dueAt, lateBy, workedMin });
  if (!day.shift) return state("off");
  if (onLeave) return state("leave");
  if (day.now === null || day.now >= day.shift.end) return state("absent");
  const lateBy = lateness(day.now);
  return lateBy ? state("missing", lateBy) : state("expected");
}

/* ---------- A month ---------- */

export type MonthSummary = { scheduled: number; worked: number; absent: number; leave: number; late: number; workedMin: number; noOut: number; away: number };

/** Adds up a person's days for the salary sheet. `away`: taps made away from the studio. */
export function summarise(days: { shift: Range | null; state: DayState; away: number }[]): MonthSummary {
  const count = (test: (s: DayState) => boolean) => days.filter((d) => test(d.state)).length;
  return {
    scheduled: days.filter((d) => d.shift).length,
    worked: count((s) => ["in", "done", "no_out"].includes(s.status)),
    absent: count((s) => s.status === "absent"),
    leave: count((s) => s.status === "leave"),
    late: count((s) => s.lateBy > 0 && ["in", "done", "no_out"].includes(s.status)),
    workedMin: days.reduce((sum, d) => sum + d.state.workedMin, 0),
    noOut: count((s) => s.status === "no_out"),
    away: days.reduce((sum, d) => sum + d.away, 0),
  };
}

/** "YYYY-MM". */
export type MonthKey = string;
export const isMonthKey = (value: unknown): value is MonthKey => typeof value === "string" && isDateKey(`${value}-01`);
export const monthOf = (date: DateKey): MonthKey => date.slice(0, 7);

export function shiftMonth(month: MonthKey, by: number): MonthKey {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1 + by;
  return `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}`;
}

/** First and last day. */
export const monthRange = (month: MonthKey): { from: DateKey; to: DateKey } => ({ from: `${month}-01`, to: addDays(`${shiftMonth(month, 1)}-01`, -1) });

/** "December 2026" */
export function formatMonth(month: MonthKey): string {
  const names = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${names[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
}
