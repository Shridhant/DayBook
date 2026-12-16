"use client";

import { useId, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/input";
import { Select } from "@/components/ui/menu";
import { Checkbox } from "@/components/ui/toggle";
import { fitShifts } from "@/lib/shifts";
import { formatTime, timeToMinutes } from "@/lib/time";
import type { LocationOption, StudioHours } from "@/server/admin/locations";
import type { StaffListItem } from "@/server/admin/staff-admin";
import { adminFetch, ClashList, useMutation, type Clash } from "./admin-kit";
import { TimeSelect } from "./time-select";

const WEEK = [1, 2, 3, 4, 5, 6, 0];
const DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const hoursLabel = (start: string, end: string) => `${formatTime(timeToMinutes(start))} – ${formatTime(timeToMinutes(end))}`;

/**
 * Puts someone already on the team at this studio on some days, all day or for part of it: whatever
 * is left of the day stays at the studio they were at. Breaks are set on the artist's page.
 */
export function AssignArtistDialog({
  studio,
  hours,
  staff,
  names,
  onDone,
}: {
  studio: LocationOption;
  hours: StudioHours;
  /** Artists who don't work here yet. */
  staff: StaffListItem[];
  /** Studio names by id. */
  names: Record<string, string>;
  onDone: () => void;
}) {
  const { run, busy } = useMutation();
  const formId = useId();
  const [artistId, setArtistId] = useState("");
  const [days, setDays] = useState<Record<number, { start: string; end: string }>>({});
  const [clashes, setClashes] = useState<Clash[] | null>(null);
  const artist = staff.find((s) => s.id === artistId);
  const openOn = (day: number) => hours.find((h) => h.weekday === day);
  const place = (locationId: string) => names[locationId] ?? "another studio";
  const here = Object.entries(days).map(([day, time]) => ({ weekday: Number(day), ...time, locationId: studio.id }));
  const week = fitShifts(artist?.shifts ?? [], here);
  const invalid = here.some((s) => s.start >= s.end);

  function toggle(day: number, on: boolean) {
    const open = openOn(day);
    setDays((current) => {
      const next = { ...current };
      delete next[day];
      if (on && open) next[day] = { start: open.opens, end: open.closes };
      return next;
    });
  }

  function pickArtist(id: string) {
    setArtistId(id);
    // Someone without hours yet most likely works every open day.
    setDays(staff.find((s) => s.id === id)?.shifts.length === 0 ? Object.fromEntries(hours.map((h) => [h.weekday, { start: h.opens, end: h.closes }])) : {});
  }

  async function save() {
    if (!artist) return;
    let saved = false;
    await run(
      () =>
        adminFetch<{ saved: boolean; clashes: Clash[] }>(`/api/admin/staff/${artist.id}/shifts`, {
          method: "PUT",
          body: { shifts: week, force: clashes !== null },
        }),
      (result) => {
        saved = result.saved;
        setClashes(result.saved ? null : result.clashes);
        return result.saved ? `${artist.name} now works at ${studio.name}` : null;
      },
    );
    if (saved) onDone();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onDone()}>
      <DialogContent
        title={`Add an artist to ${studio.name}`}
        description="Pick their days here, and the times if it's only part of the day. This repeats every week."
        footer={
          <>
            <Button size="md" variant="ghost" disabled={busy} onClick={() => (clashes ? setClashes(null) : onDone())}>
              {clashes ? "Go back" : "Cancel"}
            </Button>
            <Button size="md" variant="primary" type="submit" form={formId} loading={busy} disabled={!artist || here.length === 0 || invalid}>
              {clashes ? "Move anyway" : "Add to this studio"}
            </Button>
          </>
        }
      >
        <form
          id={formId}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {clashes ? (
            <>
              <Alert size="app" tone="warning" title={`${clashes.length} booking${clashes.length === 1 ? "" : "s"} at another studio on these days`}>
                They stay on that studio&apos;s calendar. Move them or let the customers know.
              </Alert>
              <ClashList clashes={clashes} />
            </>
          ) : (
            <>
              <Field label="Artist">
                <Select value={artistId} onValueChange={pickArtist} placeholder="Choose an artist" options={staff.map((s) => ({ value: s.id, label: s.name, hint: s.specialties ?? undefined }))} />
              </Field>
              {artist && (
                <fieldset>
                  <legend className="label">Days here</legend>
                  <ul className="divide-y divide-line rounded-xl border border-line">
                    {WEEK.map((day) => {
                      const open = openOn(day);
                      const picked = days[day];
                      const before = artist.shifts.filter((s) => s.weekday === day);
                      const left = week.filter((s) => s.weekday === day && s.locationId !== studio.id);
                      const setTime = (time: Partial<{ start: string; end: string }>) => setDays((current) => ({ ...current, [day]: { ...current[day], ...time } }));
                      return (
                        <li key={day}>
                          <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2 text-sm">
                            <Checkbox checked={Boolean(picked)} disabled={!open} onCheckedChange={(on) => toggle(day, on === true)} />
                            <span className={open ? "w-24 font-medium" : "w-24 text-muted"}>{DAY[day]}</span>
                            {!picked && (
                              <span className="min-w-0 flex-1 text-right text-xs text-muted">
                                {!open ? "Studio closed" : before.length === 0 ? "Off" : before.map((s) => <span key={s.start} className="block">{`${hoursLabel(s.start, s.end)} · ${place(s.locationId)}`}</span>)}
                              </span>
                            )}
                          </label>
                          {picked && (
                            <div className="px-3 pb-3 pl-10">
                              <div className="flex items-center gap-2">
                                <TimeSelect value={picked.start} onChange={(start) => setTime({ start })} aria-label={`${DAY[day]} start`} className="w-28" />
                                <span className="text-muted">–</span>
                                <TimeSelect value={picked.end} min={picked.start} onChange={(end) => setTime({ end })} aria-label={`${DAY[day]} end`} className="w-28" />
                              </div>
                              {picked.start >= picked.end ? (
                                <p className="mt-1.5 text-xs text-danger">The end must be after the start.</p>
                              ) : left.length > 0 ? (
                                <p className="mt-1.5 text-xs text-muted">Also {left.map((s) => `${hoursLabel(s.start, s.end)} at ${place(s.locationId)}`).join(", ")}. Leave time to travel.</p>
                              ) : (
                                before.length > 0 && <p className="mt-1.5 text-xs text-warning">Moves the whole day from {[...new Set(before.map((s) => place(s.locationId)))].join(", ")}</p>
                              )}
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </fieldset>
              )}
              {artist?.skillCount === 0 && (
                <Alert size="app" tone="warning">
                  {artist.name} has no services yet, so customers can&apos;t book them. Add some on their page.
                </Alert>
              )}
            </>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}
