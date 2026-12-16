"use client";

import { MapPin } from "lucide-react";
import { OptionCard } from "@/components/ui/choice";
import { isPausedOn, pauseLength } from "@/lib/pause";
import { formatTime, istToday, weekdayOf } from "@/lib/time";
import { useIsClient } from "@/lib/use-is-client";
import type { CatalogLocation } from "@/server/catalog";
import { StepHeading } from "./step-heading";

/** "Which studio?", the first step for a salon with several (AGENTS.md §7 "Locations"). */
export function StudioStep({
  locations,
  locationId,
  onSelect,
}: {
  locations: CatalogLocation[];
  locationId: string | null;
  onSelect: (locationId: string) => void;
}) {
  // "Today" depends on the clock, so today's hours appear only in the browser.
  const today = useIsClient() ? istToday() : null;

  return (
    <section aria-labelledby="step-studio">
      <StepHeading id="step-studio" title="Which studio?" hint="Artists, times and some prices differ between studios." />
      <div className="mt-6 space-y-2">
        {locations.map((l) => {
          const paused = today !== null && l.pause !== null && isPausedOn(l.pause, today) ? l.pause : null;
          const hours = today && !l.closures.includes(today) ? l.openingHours[weekdayOf(today)] : undefined;
          return (
            <OptionCard key={l.id} selected={l.id === locationId} onClick={() => onSelect(l.id)}>
              <span className="flex size-11 shrink-0 items-center justify-center self-start rounded-full bg-accent-soft text-accent-hover">
                <MapPin aria-hidden className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[16px] font-medium">{l.name}</span>
                {l.contact.address && <span className="mt-0.5 block text-[14px] text-muted">{l.contact.address}</span>}
                <span className="mt-1 block min-h-5 text-[14px] text-muted">
                  {today && !paused && (hours ? `Open today ${formatTime(hours.opens)} – ${formatTime(hours.closes)}` : "Closed today")}
                  {today && paused && `Online booking is paused ${pauseLength(paused, today)}`}
                </span>
              </span>
            </OptionCard>
          );
        })}
      </div>
    </section>
  );
}
