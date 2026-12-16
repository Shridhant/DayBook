import { addDays, formatDate, type DateKey } from "./time";

/**
 * Online booking paused at a studio (AGENTS.md §7 "Pausing online bookings"). Pure: the server
 * refuses paused days, and the booking page and the admin explain them with the same rule.
 * A pause with a last day ends by itself; nothing has to switch it off.
 */

/** `until`: the last paused day; null = until someone turns online booking back on. */
export type OnlinePause = { until: DateKey | null };

/** From the two columns on `locations`. */
export const toPause = (paused: boolean, until: DateKey | null): OnlinePause | null => (paused ? { until } : null);

export const isPausedOn = (pause: OnlinePause | null, date: DateKey): boolean => pause !== null && (pause.until === null || date <= pause.until);

/** No day a customer could pick is left. */
export const isFullyPaused = (pause: OnlinePause | null, today: DateKey, bookingWindowDays: number): boolean =>
  isPausedOn(pause, addDays(today, bookingWindowDays - 1));

/** "for today", "until Sat, 19 Dec" (that day included), or "for now" while it's open-ended. */
export function pauseLength(pause: OnlinePause, today: DateKey): string {
  if (pause.until === null) return "for now";
  return pause.until === today ? "for today" : `until the end of ${formatDate(pause.until)}`;
}
