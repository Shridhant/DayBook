"use client";

import { useMemo } from "react";
import { Select } from "@/components/ui/menu";
import { formatTime, minutesToTime, timeToMinutes } from "@/lib/time";

/**
 * A time of day as "4:30 pm" (AGENTS.md §10), every 15 minutes (or `step`) across salon hours, instead of the
 * browser's own time input. Values are "HH:MM", like the shift and leave APIs expect.
 */

const FIRST = 6 * 60;
const LAST = 24 * 60;

export function TimeSelect({
  value,
  onChange,
  min,
  step = 15,
  "aria-label": ariaLabel,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  /** Earlier times are disabled (an end that must come after a start). */
  min?: string;
  step?: number;
  "aria-label"?: string;
  className?: string;
}) {
  const options = useMemo(() => {
    const minutes = new Set<number>();
    for (let m = FIRST; m <= LAST; m += step) minutes.add(m);
    // Keep a saved time that's off the grid (e.g. 10:05) selectable.
    if (value) minutes.add(timeToMinutes(value));
    const floor = min ? timeToMinutes(min) : -1;
    return [...minutes]
      .sort((a, b) => a - b)
      .map((m) => ({ value: minutesToTime(m), label: m === LAST ? "Midnight" : formatTime(m), disabled: m <= floor }));
  }, [value, min, step]);

  return <Select options={options} value={value} onValueChange={onChange} aria-label={ariaLabel} className={className} contentClassName="thin-scroll max-h-64 overflow-y-auto" />;
}
