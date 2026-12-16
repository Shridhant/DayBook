"use client";

import { CalendarX } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Calendar } from "@/components/ui/calendar";
import { SlotChip } from "@/components/ui/choice";
import { Skeleton } from "@/components/ui/skeleton";
import { addDays, formatDate, istToday, weekdayOf } from "@/lib/time";
import { isPausedOn } from "@/lib/pause";
import { useIsClient } from "@/lib/use-is-client";
import type { CatalogLocation } from "@/server/catalog";
import { ApiError, type AvailabilityDto, type SlotDto } from "./api";
import { PausedNotice } from "./paused-notice";
import { StepHeading } from "./step-heading";

const GROUPS = [
  { label: "Morning", test: (m: number) => m < 720 },
  { label: "Afternoon", test: (m: number) => m >= 720 && m < 1020 },
  { label: "Evening", test: (m: number) => m >= 1020 },
] as const;

const closedMessages: Record<NonNullable<AvailabilityDto["closedReason"]>, string> = {
  past: "That day has passed. Pick another date.",
  outside_window: "We don't take bookings that far ahead yet.",
  closed: "The studio is closed that day.",
  paused: "Online booking is paused that day. Pick another day, or call or WhatsApp us.",
  no_staff: "No artist can do this combination of services.",
};

type Result = { key: string; data?: AvailabilityDto; error?: string };

export function TimeStep({
  location,
  studio,
  bookingWindowDays,
  serviceIds,
  staffId,
  date,
  slotMinutes,
  refreshKey,
  notice,
  onPick,
  onDate,
  fetcher,
  title = "When suits you?",
}: {
  /** The studio, for its closed days. Without one every day is offered and the server decides. */
  location: CatalogLocation | undefined;
  /** Its name, when the salon has several. */
  studio?: string;
  bookingWindowDays: number;
  serviceIds: string[];
  staffId: string | null;
  date: string | null;
  slotMinutes: number | null;
  /** Bump to refetch (e.g. after "someone just booked that time"). */
  refreshKey: number;
  notice: string | null;
  onPick: (date: string, slot: SlotDto) => void;
  onDate: (date: string) => void;
  /** Where times come from: a new booking, or an existing one being moved. */
  fetcher: (params: { date: string; serviceIds: string[]; staffId: string | null }, signal?: AbortSignal) => Promise<AvailabilityDto>;
  title?: string;
}) {
  const isClient = useIsClient();

  // Dates depend on "today", so they're only computed in the browser.
  const days = useMemo(() => {
    if (!isClient) return [];
    const today = istToday();
    const closures = new Set(location?.closures);
    return Array.from({ length: bookingWindowDays }, (_, i) => {
      const key = addDays(today, i);
      return { key, closed: location !== undefined && (!location.openingHours[weekdayOf(key)] || closures.has(key) || isPausedOn(location.pause, key)) };
    });
  }, [isClient, location, bookingWindowDays]);

  const activeDate = date ?? days.find((d) => !d.closed)?.key ?? null;
  const closedDays = useMemo(() => new Set(days.filter((d) => d.closed).map((d) => d.key)), [days]);
  const requestKey = activeDate ? JSON.stringify([activeDate, serviceIds, staffId, refreshKey]) : null;
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    if (!activeDate || !requestKey) return;
    const controller = new AbortController();
    fetcher({ date: activeDate, serviceIds, staffId }, controller.signal)
      .then((data) => setResult({ key: requestKey, data }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setResult({ key: requestKey, error: error instanceof ApiError ? error.message : "Couldn't load times. Please try again." });
      });
    return () => controller.abort();
    // serviceIds/staffId/refreshKey are captured in requestKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey]);

  const loading = !result || result.key !== requestKey;
  const data = loading ? undefined : result.data;
  const error = loading ? undefined : result.error;

  return (
    <section aria-labelledby="step-time">
      <StepHeading id="step-time" title={title} hint="Times are shown in India time (IST)." />

      {location?.pause && days.length > 0 && isPausedOn(location.pause, days[0].key) && (
        <PausedNotice pause={location.pause} contact={location.contact} studio={studio} today={days[0].key} className="mt-6" />
      )}

      {notice && (
        <Alert tone="warning" className="mt-6">
          {notice}
        </Alert>
      )}

      {/* Stacked: the summary card already takes the side column, so times get the full width. */}
      <div className="mt-6 space-y-6">
        <div className="min-w-0">
          {days.length === 0 ? (
            <Skeleton className="aspect-[7/7.4] w-full max-w-[360px] rounded-xl" />
          ) : (
            <Calendar
              size="public"
              value={activeDate}
              onChange={onDate}
              minDate={days[0].key}
              maxDate={days[days.length - 1].key}
              disabledDates={(d) => closedDays.has(d)}
            />
          )}
        </div>

        <div className="min-w-0">
          {activeDate && <p className="mb-3 border-t border-line pt-5 text-[15px] font-medium">Times on {formatDate(activeDate)}</p>}
          <div className="min-h-48" aria-live="polite" aria-busy={loading && activeDate !== null}>
            {days.length > 0 && !activeDate ? (
              <EmptyDay message="There are no days to book online right now. Please contact us instead." />
            ) : loading ? (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {Array.from({ length: 8 }, (_, i) => (
                  <Skeleton key={i} className="h-11 rounded-full" />
                ))}
              </div>
            ) : error ? (
              <Alert tone="danger">{error}</Alert>
            ) : data?.closedReason ? (
              <EmptyDay message={closedMessages[data.closedReason]} />
            ) : !data || data.slots.length === 0 ? (
              <EmptyDay
                message={
                  activeDate === istToday()
                    ? "No more times left today. Pick another date."
                    : `Fully booked on ${activeDate ? formatDate(activeDate) : "this day"}. Try another date${staffId ? " or 'Any available'" : ""}.`
                }
              />
            ) : (
              <div className="space-y-5">
                {GROUPS.map((group) => {
                  const slots = data.slots.filter((s) => group.test(s.minutes));
                  if (slots.length === 0) return null;
                  return (
                    <div key={group.label}>
                      <p className="text-[12px] font-medium tracking-[0.12em] text-accent-hover uppercase">{group.label}</p>
                      <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4">
                        {slots.map((slot) => (
                          <SlotChip
                            key={slot.minutes}
                            selected={date === activeDate && slotMinutes === slot.minutes}
                            onClick={() => activeDate && onPick(activeDate, slot)}
                          >
                            {slot.label}
                          </SlotChip>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function EmptyDay({ message }: { message: string }) {
  return (
    <div className="flex flex-col items-center rounded-xl border border-dashed border-line px-6 py-10 text-center text-muted">
      <CalendarX aria-hidden className="size-6" />
      <p className="mt-2 max-w-sm text-[15px]">{message}</p>
    </div>
  );
}
