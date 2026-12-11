import type { BookingStatus } from "./booking-status";

/**
 * Bookings the live calendar announces after a refresh: confirmed now, and either new to this day
 * or a hold that's just been paid. Pure, so it's tested without a browser.
 */
export function newlyConfirmed<B extends { id: string; status: BookingStatus }>(before: ReadonlyMap<string, BookingStatus>, now: B[]): B[] {
  return now.filter((b) => {
    const was = before.get(b.id);
    return b.status === "confirmed" && (was === undefined || was === "pending");
  });
}
