"use client";

import { Armchair, CalendarOff, Check, ChevronDown, Gauge, Hourglass, RotateCcw } from "lucide-react";
import { useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, Stat, StatEm } from "@/components/ui/card";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import {
  fillShare, freeLeft, isFilledNow, isOpenNow, liveSeat, SEAT_STATUS_LABEL, SEAT_STATUSES, seatBadge, seatDay, spanMinutes,
  type LiveSeat, type SeatDay, type SeatStatus, type Span,
} from "@/lib/seats";
import { formatDuration, formatInstantTime, formatTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import type { SeatRow } from "@/server/seats";
import { adminFetch, useMutation } from "./admin-kit";
import { useLiveSchedule } from "./use-live-schedule";
import { useNowMinutes } from "./use-now-minutes";

/**
 * The Seats page (rules in lib/seats.ts): one row per artist working here that day, with how full
 * their day is and, today, who is in the chair now. The front desk can set a seat's status by hand
 * for today; it's only shown, never changes bookings. Updates live, like the calendar.
 */

type Props = {
  date: string;
  isToday: boolean;
  locationId: string;
  version: string;
  opening: Span | null;
  closureReason: string | null;
  seats: SeatRow[];
  notWorking: string[];
};

type Seat = { row: SeatRow; day: SeatDay; live: LiveSeat | null };

export function SeatBoard({ date, isToday, locationId, version, opening, closureReason, seats: rows, notWorking }: Props) {
  const now = useNowMinutes(date);
  const [menuOpen, setMenuOpen] = useState(false);
  // Never refresh under an open menu: the row could move away from the pointer.
  useLiveSchedule({ date, locationId, version, paused: menuOpen });

  const seats: Seat[] = rows.map((row) => {
    const day = seatDay({ shifts: row.shifts, leave: row.leave, booked: row.bookings, closed: closureReason !== null });
    return { row, day, live: now === null ? null : liveSeat({ open: day.open, leave: row.leave, bookings: row.bookings, now }) };
  });

  if (seats.length === 0) {
    return (
      <EmptyState icon={closureReason ? CalendarOff : Armchair} title={closureReason ?? "No seats on this day"}>
        {closureReason ? "The studio is closed." : "Nobody has hours here on this day."}
      </EmptyState>
    );
  }

  const capacity = seats.reduce((t, s) => t + s.day.capacityMin, 0);
  const booked = seats.reduce((t, s) => t + s.day.bookedMin, 0);
  const free = seats.reduce((t, s) => t + (now === null ? spanMinutes(s.day.gaps) : freeLeft(s.day.gaps, now)), 0);
  const filledNow = seats.filter((s) => isFilledNow(s.row.mark?.status ?? null, s.live)).length;
  const openNow = seats.filter((s) => isOpenNow(s.row.mark?.status ?? null, s.live)).length;
  const share = fillShare(booked, capacity);
  const axis = axisFor(opening, rows);

  return (
    <>
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-3">
        {isToday ? (
          <Stat
            icon={Armchair}
            label="Filled now"
            description="Someone in the chair"
            value={now === null ? "–" : filledNow}
            total={now === null ? undefined : openNow}
            unit="seats in use"
            footer={
              <>
                <StatEm>{now === null ? "–" : Math.max(0, openNow - filledNow)}</StatEm> free right now
              </>
            }
          />
        ) : (
          <Stat
            icon={Armchair}
            label="Seats"
            description="Artists with hours here"
            value={seats.length}
            unit="working"
            footer={
              <>
                <StatEm>{notWorking.length}</StatEm> not working here
              </>
            }
          />
        )}
        <Stat icon={Gauge} tone="blue" label="Day filled" description="Booked time against open time" value={`${Math.round(share * 100)}%`} unit={`${formatDuration(booked)} of ${formatDuration(capacity)}`}>
          <Meter share={share} />
        </Stat>
        <Stat
          icon={Hourglass}
          tone="green"
          label="Free time"
          description={isToday ? "From now until closing" : "Open time not booked"}
          value={now === null && isToday ? "–" : formatDuration(free)}
          unit={isToday ? "left today" : "not booked"}
          className="col-span-2 lg:col-span-1"
          footer={
            <>
              across <StatEm>{seats.filter((s) => (now === null ? spanMinutes(s.day.gaps) : freeLeft(s.day.gaps, now)) > 0).length}</StatEm> seats
            </>
          }
        />
      </div>

      {closureReason && <p className="mb-3 rounded-xl bg-warning/8 p-3 text-[13px]">Closed: {closureReason}. Bookings still on this day are shown.</p>}

      <section aria-label="Seats" className="card overflow-hidden">
        <div className="hidden items-center gap-4 border-b border-line px-4 py-2 text-[11px] text-muted md:flex">
          <span className="w-60 shrink-0">Artist</span>
          <Axis axis={axis} />
          <span className="w-24 shrink-0 text-right">Filled</span>
          {isToday && <span className="w-32 shrink-0" />}
        </div>
        <ul className="divide-y divide-line">
          {seats.map((seat) => (
            <SeatLine key={seat.row.staffId} seat={seat} now={now} axis={axis} isToday={isToday} locationId={locationId} onMenuChange={setMenuOpen} />
          ))}
        </ul>
      </section>

      {notWorking.length > 0 && <p className="mt-3 text-[13px] text-muted">Not working here: {notWorking.join(", ")}</p>}
    </>
  );
}

/* ---------- One seat ---------- */

function SeatLine({ seat, now, axis, isToday, locationId, onMenuChange }: { seat: Seat; now: number | null; axis: Span; isToday: boolean; locationId: string; onMenuChange: (open: boolean) => void }) {
  const { row, day, live } = seat;
  const status = row.mark?.status ?? null;
  const badge = seatBadge(status, live);
  const share = fillShare(day.bookedMin, day.capacityMin);
  const freeMin = now === null ? spanMinutes(day.gaps) : freeLeft(day.gaps, now);
  const summary = `${Math.round(share * 100)}% filled, ${formatDuration(freeMin)} free${now === null ? "" : " left"}`;

  return (
    <li className="flex flex-col gap-3 px-4 py-3.5 md:flex-row md:items-center md:gap-4">
      <div className="flex min-w-0 items-start gap-3 md:w-60 md:shrink-0">
        <Avatar name={row.name} size="md" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="truncate text-[14px] font-medium">{row.name}</p>
            {(isToday || status) && <StatusPill tone={badge.tone}>{badge.label}</StatusPill>}
          </div>
          <p className="mt-0.5 text-[13px] text-muted">{detail(row, day, live, now)}</p>
          {row.mark && (
            <p className="mt-0.5 text-[12px] text-muted">
              Set by hand{row.mark.setBy ? ` by ${row.mark.setBy}` : ""} at {formatInstantTime(new Date(row.mark.setAt))}
            </p>
          )}
          {row.elsewhere && <p className="mt-0.5 text-[12px] text-muted">Also at {row.elsewhere}</p>}
        </div>
      </div>

      <div className="flex min-w-0 flex-1 items-center gap-3">
        <Timeline day={day} row={row} now={now} axis={axis} />
        <p className="w-24 shrink-0 text-right text-[13px] tabular-nums">
          <span className="font-medium">{Math.round(share * 100)}%</span>
          <span className="block text-[12px] text-muted">{formatDuration(freeMin)} free</span>
        </p>
        <span className="sr-only">{summary}</span>
      </div>

      {isToday && (
        <div className="md:w-32 md:shrink-0 md:text-right">
          <StatusMenu row={row} status={status} locationId={locationId} onOpenChange={onMenuChange} />
        </div>
      )}
    </li>
  );
}

/** What's happening in the seat, in one line. */
function detail(row: SeatRow, day: SeatDay, live: LiveSeat | null, now: number | null): string {
  const hours = day.open.map((s) => `${formatTime(s.start)} – ${formatTime(s.end)}`).join(", ");
  const count = `${row.bookings.length} booking${row.bookings.length === 1 ? "" : "s"}`;
  if (now === null || live === null) return day.open.length ? `${hours} · ${count}` : row.leave.length ? "On leave" : count;

  const booking = (id: string | null) => row.bookings.find((b) => b.id === id);
  switch (live.kind) {
    case "busy": {
      const b = booking(live.bookingId);
      return [b?.customer, b?.services, `till ${formatTime(live.until)}`].filter(Boolean).join(" · ");
    }
    case "free": {
      const next = booking(live.nextBookingId);
      return next && next.start === live.until ? `Next: ${next.customer} at ${formatTime(next.start)}` : `Free till ${formatTime(live.until)}`;
    }
    case "leave":
      return `On leave till ${formatTime(live.until)}`;
    case "off": {
      if (live.next !== null) return `Starts at ${formatTime(live.next)}`;
      const last = day.open.at(-1);
      if (last && last.end <= now) return `Finished at ${formatTime(last.end)}`;
      return row.leave.length ? "On leave today" : "Not on shift today";
    }
  }
}

function StatusMenu({ row, status, locationId, onOpenChange }: { row: SeatRow; status: SeatStatus | null; locationId: string; onOpenChange: (open: boolean) => void }) {
  const { run, busy } = useMutation();
  const set = (next: SeatStatus | null) =>
    run(
      () => adminFetch("/api/admin/seats", { method: "PUT", body: { staffId: row.staffId, locationId, status: next } }),
      next ? `${row.name}: ${SEAT_STATUS_LABEL[next].toLowerCase()}` : `${row.name}: back to automatic`,
    );
  return (
    <Menu onOpenChange={onOpenChange}>
      <MenuTrigger asChild>
        <Button size="md" loading={busy} className="max-md:h-11 max-md:w-full" aria-label={`Set ${row.name}'s seat status`}>
          Set status <ChevronDown />
        </Button>
      </MenuTrigger>
      <MenuContent>
        <MenuLabel>Today only</MenuLabel>
        <MenuItem onSelect={() => set(null)} disabled={status === null}>
          {status === null ? <Check /> : <RotateCcw />} Automatic (follows bookings)
        </MenuItem>
        <MenuSeparator />
        {SEAT_STATUSES.map((s) => (
          <MenuItem key={s} onSelect={() => set(s)} disabled={status === s}>
            <Check className={cn(status !== s && "invisible")} /> {SEAT_STATUS_LABEL[s]}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

/* ---------- Timeline ---------- */

/** The hours the bars cover: opening hours widened to anyone's shift or booking, whole hours. */
function axisFor(opening: Span | null, rows: SeatRow[]): Span {
  const spans = [...(opening ? [opening] : []), ...rows.flatMap((r) => [...r.shifts, ...r.bookings])];
  if (spans.length === 0) return { start: 600, end: 1200 };
  const start = Math.floor(Math.min(...spans.map((s) => s.start)) / 60) * 60;
  const end = Math.ceil(Math.max(...spans.map((s) => s.end)) / 60) * 60;
  return { start, end: Math.max(end, start + 60) };
}

const pct = (minutes: number, axis: Span) => `${((Math.min(Math.max(minutes, axis.start), axis.end) - axis.start) / (axis.end - axis.start)) * 100}%`;
const place = (span: Span, axis: Span) => ({ left: pct(span.start, axis), right: `calc(100% - ${pct(span.end, axis)})` });

function Axis({ axis }: { axis: Span }) {
  const hours = axis.end - axis.start;
  const step = hours > 12 * 60 ? 180 : 120;
  const ticks: number[] = [];
  for (let m = axis.start; m < axis.end; m += step) ticks.push(m);
  return (
    <span className="relative h-4 min-w-0 flex-1">
      {ticks.map((m) => (
        <span key={m} className="absolute -translate-x-1/2 first:translate-x-0" style={{ left: pct(m, axis) }}>
          {formatTime(m).replace(":00", "")}
        </span>
      ))}
    </span>
  );
}

function Timeline({ day, row, now, axis }: { day: SeatDay; row: SeatRow; now: number | null; axis: Span }) {
  return (
    <div aria-hidden className="relative h-3 min-w-0 flex-1 overflow-hidden rounded-full bg-hover">
      {day.open.map((s) => (
        <span key={`o${s.start}`} className="absolute inset-y-0 bg-success/20" style={place(s, axis)} />
      ))}
      {row.leave.map((s) => (
        <span key={`l${s.start}`} className="absolute inset-y-0 bg-[repeating-linear-gradient(135deg,var(--color-line)_0_3px,transparent_3px_6px)]" style={place(s, axis)} />
      ))}
      {row.bookings.map((b) => (
        <span key={b.id} className={cn("absolute inset-y-0 border-x border-surface bg-accent", b.status === "pending" && "bg-accent/45")} style={place(b, axis)} />
      ))}
      {now !== null && now >= axis.start && now <= axis.end && <span className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-danger" style={{ left: pct(now, axis) }} />}
    </div>
  );
}

function Meter({ share }: { share: number }) {
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-hover">
      <div className="h-full rounded-full bg-accent" style={{ width: `${share * 100}%` }} />
    </div>
  );
}
