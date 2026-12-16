import "server-only";
import type { TransactionSql } from "postgres";

/**
 * Travel time between studios (AGENTS.md §7 "Availability"): an artist's bookings at two studios
 * keep `settings.studio_travel_min` minutes between them. Availability leaves the gap out of the
 * offered times; this checks it again inside the transaction that books, because the database's
 * no-overlap constraint only knows about times that really overlap.
 */
export async function lacksTravelTime(
  tx: TransactionSql,
  b: { staffId: string; locationId: string; startsAt: Date; endsAt: Date; /** The booking being moved or confirmed. */ bookingId?: string },
): Promise<boolean> {
  const [rule] = await tx<{ minutes: number }[]>`
    select studio_travel_min as minutes from settings where studio_travel_min > 0 and (select count(*) from locations) > 1`;
  if (!rule) return false;
  // One booking at a time per artist, so two studios can't both pass this check at once. Released
  // with the caller's transaction or savepoint. ("no key": inserting a booking locks the row too.)
  await tx`select 1 from staff where id = ${b.staffId} for no key update`;
  const gapMs = rule.minutes * 60_000;
  const [clash] = await tx`
    select 1 from bookings
    where staff_id = ${b.staffId} and location_id <> ${b.locationId}
      and (status in ('confirmed', 'completed') or (status = 'pending' and hold_expires_at > now()))
      and starts_at < ${new Date(b.endsAt.getTime() + gapMs)} and ends_at > ${new Date(b.startsAt.getTime() - gapMs)}
      ${b.bookingId ? tx`and id <> ${b.bookingId}` : tx``}
    limit 1`;
  return Boolean(clash);
}
