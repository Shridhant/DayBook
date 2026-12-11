import type { BookingStatus } from "./booking-status";
import type { DateKey } from "./time";

/**
 * What the customer profile (/admin/customers/[id]) says about someone, from their bookings.
 * Same rule as Reports: a visit is a booking marked done, and money counts at its service value
 * (cash taken at the counter isn't recorded). Pure, so it's tested without a database.
 */

export type CustomerBookingFacts = {
  id: string;
  status: BookingStatus;
  startsAt: string;
  date: DateKey;
  startMin: number;
  staffId: string;
  staffName: string;
  totalPaise: number;
  items: { name: string }[];
};

export type CustomerStats = {
  visits: number;
  spentPaise: number;
  noShows: number;
  cancelled: number;
  firstVisit: DateKey | null;
  lastVisit: DateKey | null;
  /** Their soonest booking that hasn't started (confirmed, or awaiting payment). */
  next: { id: string; date: DateKey; startMin: number; staffName: string } | null;
  /** Most visits; a tie goes to the one they saw most recently. Null before a first visit. */
  favouriteArtist: { name: string; visits: number } | null;
  /** Up to 3 services they've had most often (by visit), most frequent first. */
  usualServices: { name: string; count: number }[];
};

const USUAL_SERVICES = 3;

export function customerStats(bookings: CustomerBookingFacts[], now: Date): CustomerStats {
  const done = bookings.filter((b) => b.status === "completed").sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const upcoming = bookings
    .filter((b) => (b.status === "confirmed" || b.status === "pending") && new Date(b.startsAt) > now)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));

  const artists = new Map<string, { name: string; visits: number; last: string }>();
  const services = new Map<string, number>();
  for (const b of done) {
    const artist = artists.get(b.staffId);
    artists.set(b.staffId, { name: b.staffName, visits: (artist?.visits ?? 0) + 1, last: b.startsAt });
    // Twice in one booking (e.g. two "Nail art" items) is still one visit for it.
    for (const name of new Set(b.items.map((i) => i.name))) services.set(name, (services.get(name) ?? 0) + 1);
  }
  const favourite = [...artists.values()].sort((a, b) => b.visits - a.visits || b.last.localeCompare(a.last))[0];
  const first = upcoming[0];

  return {
    visits: done.length,
    spentPaise: done.reduce((sum, b) => sum + b.totalPaise, 0),
    noShows: bookings.filter((b) => b.status === "no_show").length,
    cancelled: bookings.filter((b) => b.status === "cancelled").length,
    firstVisit: done[0]?.date ?? null,
    lastVisit: done.at(-1)?.date ?? null,
    next: first ? { id: first.id, date: first.date, startMin: first.startMin, staffName: first.staffName } : null,
    favouriteArtist: favourite ? { name: favourite.name, visits: favourite.visits } : null,
    usualServices: [...services]
      .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
      .slice(0, USUAL_SERVICES)
      .map(([name, count]) => ({ name, count })),
  };
}
