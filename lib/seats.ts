/**
 * Seats (decided by the owner, 2026-12-21): each artist working at a studio on a day is one seat.
 * How full it is comes from the bookings; what's happening in it right now comes from the bookings
 * too, unless the front desk set a status by hand for today (`seat_statuses`), which wins.
 * A hand-set status is only shown: it never changes bookings or availability.
 * All times are IST minutes since midnight of the day being looked at.
 */

export type Span = { start: number; end: number };

export const SEAT_STATUSES = ["occupied", "free", "break", "closed"] as const;
export type SeatStatus = (typeof SEAT_STATUSES)[number];

export const SEAT_STATUS_LABEL: Record<SeatStatus, string> = {
  occupied: "In the chair",
  free: "Free",
  break: "On a break",
  closed: "Not taking clients",
};

/* ---------- Spans ---------- */

/** Sorted, with overlapping and touching spans joined; empty ones dropped. */
export function mergeSpans(spans: readonly Span[]): Span[] {
  const sorted = spans.filter((s) => s.end > s.start).sort((a, b) => a.start - b.start);
  const out: Span[] = [];
  for (const s of sorted) {
    const last = out.at(-1);
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else out.push({ start: s.start, end: s.end });
  }
  return out;
}

/** The parts of `from` not covered by `cut`. */
export function subtractSpans(from: readonly Span[], cut: readonly Span[]): Span[] {
  const cuts = mergeSpans(cut);
  const out: Span[] = [];
  for (const span of mergeSpans(from)) {
    let start = span.start;
    for (const c of cuts) {
      if (c.end <= start || c.start >= span.end) continue;
      if (c.start > start) out.push({ start, end: c.start });
      start = Math.max(start, c.end);
    }
    if (start < span.end) out.push({ start, end: span.end });
  }
  return out;
}

/** The parts covered by both. */
export function intersectSpans(a: readonly Span[], b: readonly Span[]): Span[] {
  const out: Span[] = [];
  for (const x of mergeSpans(a)) {
    for (const y of mergeSpans(b)) {
      const start = Math.max(x.start, y.start);
      const end = Math.min(x.end, y.end);
      if (end > start) out.push({ start, end });
    }
  }
  return out;
}

export const spanMinutes = (spans: readonly Span[]) => spans.reduce((total, s) => total + s.end - s.start, 0);

/* ---------- A seat's day ---------- */

export type SeatDay = {
  /** When the seat takes clients: shifts at this studio minus approved leave; none on a closed day. */
  open: Span[];
  capacityMin: number;
  /** Booked minutes inside the open time. */
  bookedMin: number;
  /** Open time with no booking, in order. */
  gaps: Span[];
};

export function seatDay({ shifts, leave, booked, closed }: { shifts: readonly Span[]; leave: readonly Span[]; booked: readonly Span[]; closed: boolean }): SeatDay {
  const open = closed ? [] : subtractSpans(shifts, leave);
  return {
    open,
    capacityMin: spanMinutes(open),
    bookedMin: spanMinutes(intersectSpans(open, booked)),
    gaps: subtractSpans(open, booked),
  };
}

/** Booked share of the open time, 0–1 (a booking past closing never makes it more than full). */
export const fillShare = (bookedMin: number, capacityMin: number) => (capacityMin > 0 ? Math.min(1, bookedMin / capacityMin) : 0);

/** Free minutes from `now` to the end of the day. */
export const freeLeft = (gaps: readonly Span[], now: number) => spanMinutes(gaps.map((g) => ({ start: Math.max(g.start, now), end: g.end })).filter((g) => g.end > g.start));

/* ---------- Right now ---------- */

export type SeatBooking = Span & { id: string };

export type LiveSeat =
  /** A client is booked into the chair right now (even outside the shift: they're still there). */
  | { kind: "busy"; bookingId: string; until: number }
  /** On shift with nobody booked: free until the next booking or the end of the shift. */
  | { kind: "free"; until: number; nextBookingId: string | null }
  | { kind: "leave"; until: number }
  /** Not on shift now; `next` = when they start again today, null = done for the day (or not working). */
  | { kind: "off"; next: number | null };

export function liveSeat({ open, leave, bookings, now }: { open: readonly Span[]; leave: readonly Span[]; bookings: readonly SeatBooking[]; now: number }): LiveSeat {
  const sorted = [...bookings].sort((a, b) => a.start - b.start);
  const current = sorted.find((b) => b.start <= now && now < b.end);
  if (current) return { kind: "busy", bookingId: current.id, until: Math.max(...sorted.filter((b) => b.start <= now && now < b.end).map((b) => b.end)) };

  const away = leave.find((l) => l.start <= now && now < l.end);
  if (away) return { kind: "leave", until: away.end };

  const next = sorted.find((b) => b.start > now) ?? null;
  const span = open.find((s) => s.start <= now && now < s.end);
  if (span) return { kind: "free", until: Math.min(span.end, next?.start ?? span.end), nextBookingId: next?.id ?? null };

  return { kind: "off", next: open.find((s) => s.start > now)?.start ?? null };
}

/* ---------- What the seat shows ---------- */

export type SeatTone = "accent" | "success" | "warning" | "danger" | "neutral";

/** The pill on a seat: a hand-set status wins over what the bookings say. `live` is null before the clock is known. */
export function seatBadge(status: SeatStatus | null, live: LiveSeat | null): { label: string; tone: SeatTone } {
  if (status) return { label: SEAT_STATUS_LABEL[status], tone: status === "occupied" ? "accent" : status === "free" ? "success" : status === "break" ? "warning" : "danger" };
  switch (live?.kind) {
    case "busy":
      return { label: "In the chair", tone: "accent" };
    case "free":
      return { label: "Free", tone: "success" };
    case "leave":
      return { label: "On leave", tone: "neutral" };
    case "off":
      return { label: live.next === null ? "Off" : "Not started", tone: "neutral" };
    default:
      return { label: "Automatic", tone: "neutral" };
  }
}

/** Someone is in the chair now. */
export const isFilledNow = (status: SeatStatus | null, live: LiveSeat | null) => (status ? status === "occupied" : live?.kind === "busy");

/** The seat is staffed now (in use, free or on a short break), so it counts towards "filled now". */
export const isOpenNow = (status: SeatStatus | null, live: LiveSeat | null) => (status ? status !== "closed" : live?.kind === "busy" || live?.kind === "free");
