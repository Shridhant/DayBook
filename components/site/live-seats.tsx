"use client";

import { ArrowRight } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Muted, PageSection, SectionHeader } from "@/components/ui/page-section";
import { Tabs } from "@/components/ui/tabs";
import { SeatChair } from "@/components/seats/seat-chair";
import { upcoming, useClock } from "@/components/seats/use-clock";
import { countSeats, freeAroundLabel, inUseCount, SEAT_STATUS_LABEL } from "@/lib/seats";
import { formatTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import type { PublicSeatGroup, PublicSeats, PublicSeatStudio } from "@/server/seats";

/**
 * The website's live seats (AGENTS.md §7 "Seats"): which chairs are free right now, as the front
 * desk taps them. `section` is the home page's summary, `page` the full /live page with every
 * seat named. Polls GET /api/seats while the tab is visible.
 */

const POLL_MS = 20_000;

function useLiveSeats(initial: PublicSeats): PublicSeats {
  const [data, setData] = useState(initial);
  const inFlight = useRef(false);
  const check = useCallback(async () => {
    if (document.visibilityState !== "visible" || inFlight.current) return;
    inFlight.current = true;
    try {
      const response = await fetch("/api/seats", { cache: "no-store" });
      if (response.ok) setData((await response.json()) as PublicSeats);
    } catch {
      // Offline for a moment: keep showing the last answer, the next poll catches up.
    } finally {
      inFlight.current = false;
    }
  }, []);
  useEffect(() => {
    const timer = setInterval(() => void check(), POLL_MS);
    const onWake = () => void check();
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("online", onWake);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("online", onWake);
    };
  }, [check]);
  return data;
}

export function LiveSeats({ initial, variant }: { initial: PublicSeats; variant: "section" | "page" }) {
  const data = useLiveSeats(initial);
  const [picked, setPicked] = useState(initial.studios[0]?.id ?? "");
  const studio = data.studios.find((s) => s.id === picked) ?? data.studios[0];
  const now = useClock();
  if (!studio && variant === "section") return null;

  const header = (
    <SectionHeader
      eyebrow="Live"
      title={
        <>
          Walk in? <Muted>See who&apos;s free now.</Muted>
        </>
      }
      lead={studio ? <LiveDot /> : undefined}
      actions={
        variant === "section" &&
        studio && (
          <Button asChild variant="secondary" size="pub-md" className="group">
            <Link href="/live">
              See every seat <ArrowRight aria-hidden className="transition-transform duration-300 ease-site group-hover:translate-x-1" />
            </Link>
          </Button>
        )
      }
    />
  );

  return (
    <PageSection id="live" className="scroll-mt-16">
      {header}
      {!studio ? (
        <div className="rounded-[20px] bg-canvas px-6 py-12 text-center">
          <p className="text-[17px] font-medium">Live seats aren&apos;t shown right now.</p>
          <p className="mt-1 text-[15px] text-muted">You can still book a time that suits you.</p>
          <Button asChild variant="primary" size="pub-md" className="mt-6">
            <Link href="/book">Book an appointment</Link>
          </Button>
        </div>
      ) : (
        <>
          {data.studios.length > 1 && (
            <Tabs
              label="Studios"
              size="public"
              className="mb-8"
              items={data.studios.map((s) => ({ value: s.id, label: s.name }))}
              value={studio.id}
              onValueChange={setPicked}
            />
          )}
          <StudioSeats studio={studio} several={data.several} variant={variant} now={now} />
        </>
      )}
    </PageSection>
  );
}

function LiveDot() {
  const reduce = useReducedMotion();
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden className="relative flex size-2.5">
        {!reduce && (
          <motion.span
            className="absolute inset-0 rounded-full bg-success"
            animate={{ scale: [1, 2.2], opacity: [0.5, 0] }}
            transition={{ duration: 1.6, repeat: Infinity, ease: "easeOut" }}
          />
        )}
        <span className="relative size-2.5 rounded-full bg-success" />
      </span>
      Updated live by the front desk.
    </span>
  );
}

function StudioSeats({ studio, several, variant, now }: { studio: PublicSeatStudio; several: boolean; variant: "section" | "page"; now: number | null }) {
  const bookHref = several ? `/book?studio=${studio.slug}` : "/book";
  const closed = !studio.now.open;
  return (
    <div role={several ? "tabpanel" : undefined}>
      {closed && (
        <p className="mb-5 rounded-2xl bg-canvas px-4 py-3 text-[15px]">
          <span className="font-medium">Closed right now.</span>{" "}
          <span className="text-muted">
            {!studio.now.open && studio.now.opensAt !== null ? `We open at ${formatTime(studio.now.opensAt)} today. ` : ""}Book ahead and your seat is kept for you.
          </span>
        </p>
      )}
      <div className={cn("grid gap-3", variant === "page" ? "lg:grid-cols-2" : "sm:grid-cols-2 lg:grid-cols-3")}>
        {studio.groups.map((g) => (
          <GroupCard key={g.id} group={g} closed={closed} bookHref={bookHref} variant={variant} now={now} />
        ))}
      </div>
    </div>
  );
}

function GroupCard({ group, closed, bookHref, variant, now }: { group: PublicSeatGroup; closed: boolean; bookHref: string; variant: "section" | "page"; now: number | null }) {
  const counts = countSeats(group.seats.map((s) => s.status));
  const inUse = inUseCount(counts);
  const soonest = group.seats
    .map((s) => upcoming(s.freeAt, now))
    .filter((d): d is Date => d !== null)
    .sort((a, b) => a.getTime() - b.getTime())[0];
  const line = closed
    ? null
    : counts.free > 0
      ? counts.free === 1
        ? "One seat free now"
        : `${counts.free} seats free now`
      : soonest
        ? `All busy · ${freeAroundLabel(soonest).toLowerCase()}`
        : "All busy right now";

  return (
    <section aria-labelledby={`live-${group.id}`} className="flex flex-col rounded-[20px] bg-canvas p-5 md:p-6">
      <div className="flex items-baseline justify-between gap-3">
        <h3 id={`live-${group.id}`} className="truncate text-[20px] font-medium tracking-[-0.02em]">
          {group.name}
        </h3>
        {!closed && (
          <p className="shrink-0 text-[15px] text-muted tabular-nums">
            <span className="font-medium text-ink">{counts.free}</span> of {inUse} free
          </p>
        )}
      </div>

      {variant === "section" ? (
        <ul className="mt-4 flex flex-wrap gap-1.5" aria-label={`${group.name} seats`}>
          {group.seats.map((s) => (
            <li key={s.id} aria-label={`${s.name}: ${closed ? "closed" : SEAT_STATUS_LABEL[s.status]}`}>
              <SeatChair status={closed ? "out" : s.status} className="size-10" />
            </li>
          ))}
        </ul>
      ) : (
        <ul className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-4" aria-label={`${group.name} seats`}>
          {group.seats.map((s) => {
            const freeAt = closed ? null : upcoming(s.freeAt, now);
            return (
              <li key={s.id} className="flex flex-col items-center rounded-2xl bg-surface px-2 pt-3 pb-2.5 text-center">
                <SeatChair status={closed ? "out" : s.status} className="size-12" />
                <span className="mt-1.5 w-full truncate text-[14px] font-medium">{s.name}</span>
                <span className="w-full truncate text-[12px] text-muted">
                  {closed ? "Closed" : freeAt ? freeAroundLabel(freeAt).replace("Free around", "Free ~") : SEAT_STATUS_LABEL[s.status]}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {line && <p className="mt-4 text-[15px] text-muted">{line}</p>}
      <Button asChild variant={!closed && counts.free > 0 ? "primary" : "secondary"} size="pub-md" className="mt-5 self-start">
        <Link href={bookHref}>Book now</Link>
      </Button>
    </section>
  );
}
