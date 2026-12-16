"use client";

import { CirclePause, Play } from "lucide-react";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/calendar";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/input";
import { Select } from "@/components/ui/menu";
import { pauseLength } from "@/lib/pause";
import { addDays, type DateKey } from "@/lib/time";
import { cn } from "@/lib/utils";
import type { PauseInput, ScopeLocation } from "@/server/admin/locations";
import { adminFetch, useMutation } from "./admin-kit";

/**
 * Stopping online bookings for a while, from the calendar (AGENTS.md §7 "Pausing online bookings").
 * Owner and front desk. `studios`: the open ones this person may see; with one, nothing names it.
 */

const ALL = "all";

const pauseRequest = (locationId: string | null, pause: PauseInput) => adminFetch("/api/admin/locations/pause", { method: "PUT", body: { locationId, pause } });

const CHOICES = [
  { mode: "today", label: "Today only", hint: "Other days can still be booked. Turns back on by itself tomorrow." },
  { mode: "until", label: "Until a date", hint: "Days after it can still be booked. Turns back on by itself." },
  { mode: "open", label: "Until I turn it back on", hint: "Customers can't book any day online." },
] as const;

export function PauseButton({ studio, studios, today }: { studio: ScopeLocation; studios: ScopeLocation[]; today: DateKey }) {
  const { run, busy } = useMutation();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<(typeof CHOICES)[number]["mode"]>("today");
  const [date, setDate] = useState<DateKey | "">("");
  const [where, setWhere] = useState(studio.id);
  if (studio.pause) return null; // the banner has the button that ends it

  const show = () => {
    setMode("today");
    setDate("");
    setWhere(studio.id);
    setOpen(true);
  };
  async function save() {
    const pause: PauseInput = mode === "until" ? { mode, date } : { mode };
    if (await run(() => pauseRequest(where === ALL ? null : where, pause), "Online booking is paused")) setOpen(false);
  }

  return (
    <>
      <Button onClick={show} aria-label="Pause online bookings">
        <CirclePause /> <span className="sm:hidden">Pause</span>
        <span className="hidden sm:inline">Pause online bookings</span>
      </Button>
      <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <DialogContent
          title="Pause online bookings"
          description="Bookings already made stay, and you can still add walk-ins and phone bookings."
          footer={
            <>
              <Button size="md" variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
                Cancel
              </Button>
              <Button size="md" variant="primary" loading={busy} disabled={mode === "until" && !date} onClick={save}>
                Pause
              </Button>
            </>
          }
        >
          {studios.length > 1 && (
            <Field label="Studio">
              <Select value={where} onValueChange={setWhere} options={[...studios.map((l) => ({ value: l.id, label: l.name })), { value: ALL, label: "All studios" }]} />
            </Field>
          )}
          <fieldset className="space-y-1.5">
            <legend className="sr-only">For how long</legend>
            {CHOICES.map((c) => (
              <label
                key={c.mode}
                className={cn(
                  "flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 transition-colors has-focus-visible:ring-3 has-focus-visible:ring-accent/25",
                  mode === c.mode ? "border-accent bg-accent-soft/50" : "border-line hover:bg-hover",
                )}
              >
                <input type="radio" name="pause" value={c.mode} checked={mode === c.mode} onChange={() => setMode(c.mode)} className="mt-0.5 size-4 shrink-0 accent-(--accent) outline-none" />
                <span>
                  <span className="block text-[13px] font-medium">{c.label}</span>
                  <span className="block text-xs text-muted">{c.hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {mode === "until" && (
            <Field label="Last paused day">
              <DateField value={date} minDate={addDays(today, 1)} onChange={setDate} />
            </Field>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Says where online booking is paused and for how long, with the button that ends it. */
export function PauseBanner({ studios, several, today }: { studios: ScopeLocation[]; several: boolean; today: DateKey }) {
  const { run, busy } = useMutation();
  return (
    <div className="mb-5 space-y-2 empty:hidden">
      {studios.map(
        (l) =>
          l.pause && (
            <Alert
              key={l.id}
              size="app"
              tone="warning"
              title={`Online booking is paused${several ? ` at ${l.name}` : ""} ${pauseLength(l.pause, today)}`}
              action={
                <Button size="sm" loading={busy} onClick={() => run(() => pauseRequest(l.id, { mode: "off" }), "Online booking is back on")}>
                  <Play /> Turn back on
                </Button>
              }
            >
              Customers are asked to contact you instead. You can still add bookings here.
            </Alert>
          ),
      )}
    </div>
  );
}
