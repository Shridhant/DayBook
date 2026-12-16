"use client";

import { CalendarOff, Check } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { Checkbox } from "@/components/ui/toggle";
import { canMove, type BookingStatus } from "@/lib/booking-status";
import { newlyConfirmed } from "@/lib/calendar-live";
import { dropProblem, snapToInterval } from "@/lib/calendar-move";
import { formatDate, formatTime, istToday, toIst } from "@/lib/time";
import { useIsClient } from "@/lib/use-is-client";
import { cn } from "@/lib/utils";
import type { AdminBooking, DaySchedule } from "@/server/admin/bookings";
import { BookingSheet } from "./booking-sheet";
import { STATUS_LABEL } from "./booking-ui";
import { useAdminScope } from "./location-switcher";
import { movedToast, postMove } from "./move-booking-dialog";
import { useBookingDrag, type DragTarget } from "./use-booking-drag";
import { useLiveSchedule, type LiveStatus } from "./use-live-schedule";

const PX_PER_MIN = 1.6; // 30 min = 48px: room for time + name + service at 13px
const COLUMN_MIN_WIDTH = 168;

const TONES = 6;

/** Colour comes from the service category; status changes the treatment, not the hue. */
function blockTone(b: AdminBooking): string {
  if (b.status === "cancelled" || b.status === "no_show" || b.status === "expired") return "cal-tone-muted";
  return `cal-tone-${(b.category?.tone ?? 0) % TONES}`;
}

const STATUS_TREATMENT: Partial<Record<AdminBooking["status"], string>> = {
  // Awaiting payment: outlined and striped, like a tentative event.
  pending:
    "bg-[repeating-linear-gradient(135deg,var(--tone-bg)_0_6px,transparent_6px_12px)] outline-[1.5px] -outline-offset-[1.5px] outline-dashed outline-(--tone-bar)",
  no_show: "line-through decoration-1",
  cancelled: "line-through decoration-1",
};

/** "4:30 pm" → "4:30pm", "6:00 am" → "6am": compact, like a phone calendar. */
function shortTime(min: number) {
  return formatTime(min).replace(":00", "").replace(" ", "");
}

function useNowMinutes(date: string) {
  const isClient = useIsClient();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  if (!isClient) return null;
  const ist = toIst(now);
  return ist.date === date && date === istToday(now) ? ist.minutes : null;
}

/** Minutes a booking really lasts (its end is clipped to midnight on the calendar). */
function durationOf(b: AdminBooking) {
  return Math.round((Date.parse(b.endsAt) - Date.parse(b.startsAt)) / 60_000);
}

type PendingMove = { booking: AdminBooking; staffId: string; startMin: number };

const NO_OVERRIDES: Record<string, AdminBooking> = {};
/** How long a booking that just arrived stays highlighted. */
const FRESH_MS = 10_000;

function LiveBadge({ status }: { status: LiveStatus }) {
  const live = status === "live";
  return (
    <span
      className="inline-flex items-center gap-1.5 text-[12px] text-muted"
      title={live ? "New bookings and changes appear here on their own" : "Can't reach the server; retrying"}
    >
      <span aria-hidden className={cn("size-1.5 rounded-full", live ? "bg-success" : "bg-warning")} />
      {live ? "Live" : "Reconnecting…"}
    </span>
  );
}

/** `initialSelectedId` opens that booking's panel straight away (a ⌘K search result links here). */
export function DayCalendar({ schedule, initialSelectedId = null }: { schedule: DaySchedule; initialSelectedId?: string | null }) {
  const router = useRouter();
  const toast = useToast();
  const [showCancelled, setShowCancelled] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId);
  // Local copies after an action, shown until the refreshed server data arrives. Tied to the data
  // they were made against, so a later refresh (a colleague's change) is never hidden behind them.
  const [local, setLocal] = useState<{ base: DaySchedule; map: Record<string, AdminBooking> }>({ base: schedule, map: {} });
  const overrides = local.base === schedule ? local.map : NO_OVERRIDES;
  const setOverride = (b: AdminBooking) =>
    setLocal((l) => ({ base: schedule, map: { ...(l.base === schedule ? l.map : {}), [b.id]: b } }));
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
  const seen = useRef<Map<string, BookingStatus> | null>(null);
  const freshTimers = useRef(new Set<ReturnType<typeof setTimeout>>());
  // Kept after the dialog closes, so its text doesn't blank out while it animates away.
  const [pendingMove, setPendingMove] = useState<PendingMove | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const nowMin = useNowMinutes(schedule.date);
  const scroller = useRef<HTMLDivElement>(null);
  const columnEls = useRef(new Map<string, HTMLDivElement>());

  // Moved bookings may have left this day (or arrived from it): `date` keeps only today's.
  const allBookings = useMemo(
    () => schedule.bookings.map((b) => overrides[b.id] ?? b).filter((b) => b.date === schedule.date),
    [schedule.bookings, schedule.date, overrides],
  );
  const bookings = useMemo(() => allBookings.filter((b) => showCancelled || b.status !== "cancelled"), [allBookings, showCancelled]);
  const artists = useMemo(
    () => schedule.staff.filter((s) => s.active).map(({ id, name, serviceIds }) => ({ id, name, serviceIds })),
    [schedule.staff],
  );
  const selected = selectedId ? (overrides[selectedId] ?? schedule.bookings.find((b) => b.id === selectedId) ?? null) : null;

  // Visible range: opening hours widened to fit any shift or booking, snapped to whole hours.
  const range = useMemo(() => {
    const points = [
      ...(schedule.opening ? [schedule.opening.start, schedule.opening.end] : []),
      ...schedule.staff.flatMap((s) => s.shifts.flatMap((sh) => [sh.start, sh.end])),
      ...schedule.bookings.flatMap((b) => [b.startMin, b.endMin]),
    ];
    if (points.length === 0) return null;
    return { start: Math.floor(Math.min(...points) / 60) * 60, end: Math.ceil(Math.max(...points) / 60) * 60 };
  }, [schedule]);

  const legend = useMemo(() => {
    const seen = new Map<string, number>();
    for (const b of schedule.bookings) if (b.category) seen.set(b.category.name, b.category.tone);
    return [...seen].map(([name, tone]) => ({ name, tone })).sort((a, b) => a.tone - b.tone);
  }, [schedule.bookings]);

  const columns = schedule.staff.filter((s) => s.shifts.length > 0 || bookings.some((b) => b.staffId === s.id));

  const { drag, onPointerDown, wasJustDragged } = useBookingDrag({
    canDrag: (b) => canMove(b.status),
    scroller,
    columnAt: (x) => {
      for (const [id, el] of columnEls.current) {
        const r = el.getBoundingClientRect();
        if (x >= r.left && x < r.right) return id;
      }
      return null;
    },
    target: (b, staffId, topY): DragTarget => {
      const column = schedule.staff.find((s) => s.id === staffId);
      const el = columnEls.current.get(staffId);
      if (!range || !column || !el) return { staffId: b.staffId, startMin: b.startMin, problem: null };
      const duration = durationOf(b);
      const raw = range.start + (topY - el.getBoundingClientRect().top) / PX_PER_MIN;
      const startMin = Math.min(Math.max(snapToInterval(raw, schedule.slotIntervalMin), range.start), range.end - duration);
      // Checked here at drop time, so "now" is the browser's clock, never the server render's.
      const today = istToday();
      const earliestMin = schedule.date < today ? Infinity : schedule.date === today ? toIst(new Date()).minutes : 0;
      const problem = dropProblem({
        booking: { id: b.id, durationMin: duration, items: b.items },
        column,
        startMin,
        opening: schedule.opening,
        closed: schedule.closureReason !== null,
        earliestMin,
        others: allBookings.map((o) => ({ ...o, customerName: o.customer.name })),
        now: new Date(),
      });
      return { staffId, startMin, problem };
    },
    onDrop: (b, t) => {
      if (t.staffId === b.staffId && t.startMin === b.startMin) return;
      if (t.problem) toast({ title: "Can't move there", description: t.problem, tone: "error" });
      else {
        setPendingMove({ booking: b, staffId: t.staffId, startMin: t.startMin });
        setConfirmOpen(true);
      }
    },
  });

  const live = useLiveSchedule({ date: schedule.date, locationId: schedule.locationId, version: schedule.version, paused: Boolean(drag) || confirmOpen });

  // A refresh brought in bookings nobody here made (online, or a colleague's): say so, and mark them.
  useEffect(() => {
    const before = seen.current;
    seen.current = new Map(schedule.bookings.map((b) => [b.id, b.status]));
    if (!before) return;
    const arrived = newlyConfirmed(before, schedule.bookings).filter((b) => b.date === schedule.date);
    if (arrived.length === 0) return;
    const [first] = arrived;
    const single = arrived.length === 1;
    toast({
      title: !single ? `${arrived.length} new bookings` : first.source === "online" ? "New online booking" : "New booking",
      description: single ? (
        <>
          {first.customer.name} · {formatTime(first.startMin)} with {first.staffName}
          <button type="button" className="ml-2 font-medium text-accent underline-offset-2 hover:underline" onClick={() => setSelectedId(first.id)}>
            View
          </button>
        </>
      ) : (
        arrived.map((b) => `${b.customer.name}, ${formatTime(b.startMin)}`).join(" · ")
      ),
      tone: "success",
      duration: 8000,
    });
    const ids = new Set(arrived.map((b) => b.id));
    setFresh((f) => new Set([...f, ...ids]));
    // Not cleared by the next refresh, or the highlight would never go away.
    const timer = setTimeout(() => {
      freshTimers.current.delete(timer);
      setFresh((f) => new Set([...f].filter((id) => !ids.has(id))));
    }, FRESH_MS);
    freshTimers.current.add(timer);
  }, [schedule.bookings, schedule.date, toast]);

  useEffect(() => {
    const timers = freshTimers.current;
    return () => timers.forEach(clearTimeout);
  }, []);

  const scope = useAdminScope();

  async function confirmMove(move: PendingMove) {
    try {
      const moved = await postMove(move.booking.id, { date: schedule.date, startMinutes: move.startMin, staffId: move.staffId });
      setOverride(moved);
      toast(movedToast(moved));
      router.refresh();
    } catch (error) {
      toast({ title: "Couldn't move the booking", description: error instanceof Error ? error.message : undefined, tone: "error" });
    }
  }

  if (!range || columns.length === 0) {
    return (
      <EmptyState
        icon={CalendarOff}
        title={schedule.closureReason ? `Closed: ${schedule.closureReason}` : "Nobody is working this day"}
        action={
          !schedule.closureReason && (
            <Button asChild>
              <Link href="/admin/staff">See artists and their days</Link>
            </Button>
          )
        }
      >
        No shifts or bookings for this date{scope.several && ` at ${scope.current.name}`}.
      </EmptyState>
    );
  }

  const height = (range.end - range.start) * PX_PER_MIN;
  const y = (min: number) => (min - range.start) * PX_PER_MIN;
  const hours = Array.from({ length: (range.end - range.start) / 60 + 1 }, (_, i) => range.start + i * 60);

  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="flex flex-wrap items-center gap-x-3 text-muted">
          <LiveBadge status={live} />
          <span>
            {schedule.closureReason ? <span className="font-medium text-danger">Closed: {schedule.closureReason} · </span> : null}
            {bookings.filter((b) => b.status !== "cancelled").length} bookings · {columns.length} artists
          </span>
        </p>
        <div className="flex items-center gap-4">
          {legend.length > 1 && (
            <ul className="hidden items-center gap-3 text-[12px] text-muted md:flex" aria-label="Colours">
              {legend.map((c) => (
                <li key={c.name} className={cn("flex items-center gap-1.5", `cal-tone-${c.tone % TONES}`)}>
                  <span className="size-2 rounded-full bg-(--tone-bar)" aria-hidden />
                  {c.name}
                </li>
              ))}
            </ul>
          )}
          <label className="flex items-center gap-2 text-muted">
            <Checkbox checked={showCancelled} onCheckedChange={(v) => setShowCancelled(v === true)} /> Show cancelled
          </label>
        </div>
      </div>

      <div
        ref={scroller}
        className={cn("card thin-scroll max-h-[calc(100dvh-200px)] min-h-[420px] overflow-auto", drag && "select-none")}
        role="region"
        aria-label="Day calendar"
      >
        <div className="relative flex" style={{ minWidth: 56 + columns.length * COLUMN_MIN_WIDTH }}>
          {/* Time gutter (sticky left) */}
          <div className="sticky left-0 z-20 w-14 shrink-0 bg-surface">
            <div className="sticky top-0 z-10 h-12 border-b border-line bg-surface" />
            <div className="relative" style={{ height }}>
              {hours.map((h) => (
                <span
                  key={h}
                  // The first label sits below its line so it isn't cut off by the header.
                  className={cn("absolute right-2.5 text-[11px] text-muted tabular-nums", h === range.start ? "translate-y-0.5" : "-translate-y-1/2")}
                  style={{ top: y(h) }}
                >
                  {h < range.end ? shortTime(h) : ""}
                </span>
              ))}
            </div>
          </div>

          {columns.map((staff) => {
            const staffBookings = bookings.filter((b) => b.staffId === staff.id);
            return (
              <div key={staff.id} className="min-w-0 flex-1" style={{ minWidth: COLUMN_MIN_WIDTH }}>
                <div className="sticky top-0 z-10 flex h-12 items-center gap-2 border-b border-line bg-surface px-3">
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-hover text-[12px] font-semibold text-muted" aria-hidden>
                    {staff.name.charAt(0)}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-medium">{staff.name}</p>
                    <p className="truncate text-[11px] text-muted tabular-nums">
                      {staff.shifts.length ? staff.shifts.map((s) => `${shortTime(s.start)}–${shortTime(s.end)}`).join(", ") : staff.elsewhere ? `At ${staff.elsewhere}` : "Not on shift"}
                    </p>
                  </div>
                </div>
                <div
                  ref={(el) => {
                    if (el) columnEls.current.set(staff.id, el);
                    else columnEls.current.delete(staff.id);
                  }}
                  className="relative border-l border-line bg-canvas"
                  style={{ height }}
                >
                  {/* Working time is plain; off-shift time is greyed. */}
                  {staff.shifts.map((s, i) => (
                    <div key={i} className="absolute inset-x-0 bg-surface" style={{ top: y(s.start), height: (s.end - s.start) * PX_PER_MIN }} />
                  ))}
                  {hours.map((h) => (
                    <div key={h} className="pointer-events-none absolute inset-x-0 border-t border-line/70" style={{ top: y(h) }} />
                  ))}
                  {staff.leave.map((l, i) => (
                    <div
                      key={`leave-${i}`}
                      className="absolute inset-x-1 flex items-start justify-center rounded-lg bg-danger/5 pt-2 text-[11px] font-medium text-danger ring-1 ring-danger/20 ring-inset"
                      style={{ top: y(Math.max(l.start, range.start)), height: (Math.min(l.end, range.end) - Math.max(l.start, range.start)) * PX_PER_MIN }}
                    >
                      On leave
                    </div>
                  ))}
                  {staffBookings.map((b) => {
                    const blockHeight = Math.max((b.endMin - b.startMin) * PX_PER_MIN - 3, 22);
                    const services = b.items.map((i) => i.name).join(", ");
                    const movable = canMove(b.status);
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onPointerDown={(e) => onPointerDown(b, e)}
                        onClick={() => !wasJustDragged() && setSelectedId(b.id)}
                        className={cn(
                          "absolute inset-x-1 overflow-hidden rounded-lg bg-(--tone-bg) py-1 pr-2 pl-3.5 text-left text-(--tone-fg) outline-none",
                          "transition-[filter,box-shadow,opacity] hover:brightness-[0.97] focus-visible:ring-3 focus-visible:ring-accent/30 dark:hover:brightness-110",
                          movable && "select-none [-webkit-touch-callout:none] [@media(pointer:fine)]:cursor-grab",
                          drag?.booking.id === b.id && "opacity-35",
                          fresh.has(b.id) && "ring-2 ring-(--tone-bar) ring-offset-1 ring-offset-surface",
                          blockTone(b),
                          STATUS_TREATMENT[b.status],
                        )}
                        style={{ top: y(b.startMin) + 1.5, height: blockHeight }}
                        aria-label={`${formatTime(b.startMin)} ${b.customer.name}, ${services}, ${STATUS_LABEL[b.status]}${b.toBill ? ", not billed yet" : ""}`}
                      >
                        <span className="absolute top-1 bottom-1 left-1 w-[3px] rounded-full bg-(--tone-bar)" aria-hidden />
                        {fresh.has(b.id) && (
                          <span className="absolute top-1 right-1 rounded bg-(--tone-bar) px-1 text-[10px] leading-4 font-semibold text-white">New</span>
                        )}
                        <span className="flex items-center gap-1 truncate text-[13px] leading-[18px] font-semibold">
                          {b.status === "completed" && <Check className="size-3.5 shrink-0" strokeWidth={2.5} aria-hidden />}
                          <span className="truncate">{b.customer.name}</span>
                        </span>
                        <span className="block truncate text-[12px] leading-4 opacity-80 tabular-nums">
                          {b.status === "pending" ? "Awaiting payment · " : ""}
                          {shortTime(b.startMin)} – {shortTime(b.endMin)}
                          {b.refundDue && <span className="font-semibold text-warning"> · refund due</span>}
                          {b.toBill && <span className="font-semibold text-warning"> · to bill</span>}
                        </span>
                        {blockHeight >= 56 && <span className="mt-0.5 block truncate text-[12px] leading-4 opacity-70">{services}</span>}
                      </button>
                    );
                  })}
                  {drag?.staffId === staff.id && (
                    <div
                      aria-hidden
                      className={cn(
                        "pointer-events-none absolute inset-x-1 z-20 overflow-hidden rounded-lg border-2 px-2 py-1 shadow-(--shadow-layer)",
                        drag.problem ? "border-danger bg-surface text-danger" : "border-(--tone-bar) bg-(--tone-bg) text-(--tone-fg)",
                        blockTone(drag.booking),
                      )}
                      style={{ top: y(drag.startMin) + 1.5, height: Math.max(durationOf(drag.booking) * PX_PER_MIN - 3, 22) }}
                    >
                      <span className="block text-[13px] leading-[18px] font-semibold tabular-nums">
                        {shortTime(drag.startMin)} – {shortTime(drag.startMin + durationOf(drag.booking))}
                      </span>
                      <span className="block truncate text-[12px] leading-4">{drag.problem ?? drag.booking.customer.name}</span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {nowMin !== null && nowMin >= range.start && nowMin <= range.end && (
            <div className="pointer-events-none absolute right-0 left-14 z-10 flex items-center" style={{ top: 48 + y(nowMin) }} aria-hidden>
              <span className="-ml-1 size-2.5 rounded-full bg-danger ring-2 ring-surface" />
              <span className="h-[1.5px] flex-1 bg-danger" />
            </div>
          )}
        </div>
      </div>

      {/* Announces the drag for screen readers; keyboard users move bookings from the panel. */}
      <p className="sr-only" aria-live="assertive">
        {drag ? `${shortTime(drag.startMin)} with ${schedule.staff.find((s) => s.id === drag.staffId)?.name ?? ""}. ${drag.problem ?? ""}` : ""}
      </p>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={pendingMove ? `Move ${pendingMove.booking.customer.name}?` : ""}
        description={
          pendingMove
            ? `${formatDate(schedule.date)}: ${formatTime(pendingMove.booking.startMin)} with ${pendingMove.booking.staffName} → ${formatTime(pendingMove.startMin)} with ${
                schedule.staff.find((s) => s.id === pendingMove.staffId)?.name ?? ""
              }. ${pendingMove.booking.customer.email ? "They'll get the new time by email." : "No email on this booking: let them know."}`
            : undefined
        }
        confirmLabel="Move booking"
        onConfirm={() => (pendingMove ? confirmMove(pendingMove) : undefined)}
      />

      <BookingSheet
        booking={selected}
        artists={artists}
        onClose={() => setSelectedId(null)}
        onUpdated={(b) => {
          setOverride(b);
          router.refresh();
        }}
      />
    </>
  );
}
