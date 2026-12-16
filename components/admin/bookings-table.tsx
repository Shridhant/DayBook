"use client";

import { ChevronRight, Inbox } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Code, StatusPill } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/card";
import { formatINR } from "@/lib/money";
import { formatIndianMobile } from "@/lib/phone";
import { cn } from "@/lib/utils";
import { formatDate, formatMonthShort, formatTime, formatWeekdayShort, parseDateKey } from "@/lib/time";
import type { AdminBooking } from "@/server/admin/bookings";
import { BookingSheet } from "./booking-sheet";
import { useAdminScope } from "./location-switcher";
import type { MoveArtist } from "./move-booking-dialog";
import { SOURCE_LABEL, STATUS_LABEL, STATUS_TONE } from "./booking-ui";

type ListProps = {
  rows: AdminBooking[];
  artists: MoveArtist[];
  /** The current IST year ("2026"), from the server: dates in other years show theirs. */
  thisYear?: string;
  className?: string;
};

/** A click opens the booking sheet; a change there refreshes the page's data. */
function useBookingSheet(artists: MoveArtist[]) {
  const router = useRouter();
  const [selected, setSelected] = useState<AdminBooking | null>(null);
  const sheet = (
    <BookingSheet
      booking={selected}
      artists={artists}
      onClose={() => setSelected(null)}
      onUpdated={(b) => {
        setSelected(b);
        router.refresh();
      }}
    />
  );
  return { open: setSelected, sheet };
}

function statusPill(b: AdminBooking) {
  return (
    <StatusPill tone={b.refundDue ? "warning" : STATUS_TONE[b.status]}>{b.refundDue ? "Refund due" : STATUS_LABEL[b.status]}</StatusPill>
  );
}

/** `hideCustomer`: every row is the same person (their profile and history). */
export function BookingsTable({ rows, artists, thisYear, className, hideCustomer = false }: ListProps & { hideCustomer?: boolean }) {
  const { open, sheet } = useBookingSheet(artists);
  const { several } = useAdminScope();

  if (rows.length === 0) {
    return (
      <EmptyState icon={Inbox} title="No bookings match" className={className}>
        Try a different search or widen the dates.
      </EmptyState>
    );
  }

  return (
    <>
      <div className={cn("card thin-scroll overflow-x-auto", className)}>
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className="th">Ref</th>
              <th className="th">When</th>
              {!hideCustomer && <th className="th">Customer</th>}
              <th className="th">Services</th>
              <th className="th">Artist</th>
              <th className="th text-right">Total</th>
              <th className="th">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((b) => (
              <tr
                key={b.id}
                tabIndex={0}
                onClick={() => open(b)}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), open(b))}
                className="cursor-pointer transition-colors outline-none hover:bg-canvas/60 focus-visible:bg-canvas"
              >
                <td className="td whitespace-nowrap">
                  <Code>{b.code}</Code>
                </td>
                <td className="td whitespace-nowrap tabular-nums">
                  {formatDate(b.date, { year: thisYear !== undefined && !b.date.startsWith(thisYear) })}, {formatTime(b.startMin)}
                </td>
                {!hideCustomer && (
                  <td className="td whitespace-nowrap">
                    <span className="block font-medium">{b.customer.name}</span>
                    <span className="block text-xs text-muted tabular-nums">{formatIndianMobile(b.customer.phone)}</span>
                  </td>
                )}
                <td className="td max-w-56 min-w-40">
                  <span className="block truncate">{b.items.map((i) => i.name).join(", ")}</span>
                  <span className="block text-xs text-muted">{SOURCE_LABEL[b.source]}</span>
                </td>
                <td className="td whitespace-nowrap">
                  {b.staffName}
                  {several && <span className="block text-xs text-muted">{b.location.name}</span>}
                </td>
                <td className="td text-right tabular-nums">{formatINR(b.totalPaise)}</td>
                <td className="td whitespace-nowrap">{statusPill(b)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sheet}
    </>
  );
}

/**
 * One customer's bookings as a list that fits a phone: a date tile, services, time and artist,
 * total and status. Rows open the booking sheet. Renders nothing when empty (callers say why).
 */
export function BookingCards({ rows, artists, thisYear, className }: ListProps) {
  const { open, sheet } = useBookingSheet(artists);
  const { several } = useAdminScope();
  if (rows.length === 0) return null;

  return (
    <>
      <ul className={cn("-mx-2", className)}>
        {rows.map((b) => (
          <li key={b.id}>
            <button
              type="button"
              onClick={() => open(b)}
              className="group flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left outline-none transition-colors hover:bg-hover/60 focus-visible:bg-hover"
            >
              <DateTile date={b.date} thisYear={thisYear} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{b.items.map((i) => i.name).join(", ") || "No services"}</span>
                <span className="block truncate text-[12px] text-muted">
                  <span className="tabular-nums">{formatTime(b.startMin)}</span> · {b.staffName} · {several ? b.location.name : SOURCE_LABEL[b.source]}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <span className="text-[13px] font-medium tabular-nums">{formatINR(b.totalPaise)}</span>
                {statusPill(b)}
              </span>
              <ChevronRight
                aria-hidden
                className="hidden size-4 shrink-0 text-muted transition-transform duration-300 ease-site group-hover:translate-x-1 sm:block"
              />
            </button>
          </li>
        ))}
      </ul>
      {sheet}
    </>
  );
}

function DateTile({ date, thisYear }: { date: string; thisYear?: string }) {
  const parsed = parseDateKey(date);
  const otherYear = thisYear !== undefined && !date.startsWith(thisYear);
  return (
    <span className="flex w-12 shrink-0 flex-col items-center rounded-lg border border-line py-1 leading-none">
      <span className="text-[10px] font-medium text-muted uppercase">{formatWeekdayShort(date)}</span>
      <span className="mt-0.5 text-[17px] font-semibold tabular-nums">{parsed?.day}</span>
      <span className="mt-0.5 text-[10px] text-muted">
        {formatMonthShort(date)}
        {otherYear && ` ’${date.slice(2, 4)}`}
      </span>
    </span>
  );
}
