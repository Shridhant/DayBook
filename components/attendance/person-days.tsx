"use client";

import { CalendarX2, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { adminFetch, useMutation } from "@/components/admin/admin-kit";
import { TimeSelect } from "@/components/admin/time-select";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/calendar";
import { EmptyState } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/input";
import { Select } from "@/components/ui/menu";
import { Switch } from "@/components/ui/toggle";
import type { PersonRef } from "@/lib/attendance";
import { formatDate, formatDuration, formatTime, minutesToTime, type DateKey } from "@/lib/time";
import type { AttendanceDay, Stretch } from "@/server/attendance";
import { StatusChips, StretchText } from "./attendance-ui";

type Editing = { date: DateKey; stretch: Stretch | null };
export type DayEditor = { today: DateKey; studios: { id: string; name: string }[]; defaultStudio: string };

/**
 * One person's month, newest day first. With `editor` (the owner) times can be corrected or added;
 * without it, it's read-only (someone looking at their own).
 */
export function PersonDays({ person, days, several, editor }: { person: PersonRef; days: AttendanceDay[]; several: boolean; editor?: DayEditor }) {
  const [editing, setEditing] = useState<Editing | null>(null);
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState(0);
  const edit = (e: Editing) => {
    setEditing(e);
    setSession((n) => n + 1);
    setOpen(true);
  };

  return (
    <div className="space-y-3">
      {editor && (
        <Button onClick={() => edit({ date: editor.today, stretch: null })}>
          <Plus /> Add a time
        </Button>
      )}
      {days.length === 0 ? (
        <EmptyState icon={CalendarX2} title="Nothing this month">
          Days show up here once there&apos;s a clock-in or a planned shift.
        </EmptyState>
      ) : (
        <ul className="card divide-y divide-line">
          {days.toReversed().map((d) => (
            <li key={d.date} className="grid gap-x-4 gap-y-1 px-4 py-3 text-[13px] sm:grid-cols-[11.5rem_1fr_auto] sm:items-start">
              <div className="flex items-baseline justify-between gap-3 sm:block">
                <p className="font-medium">{formatDate(d.date)}</p>
                {d.shift && (
                  <p className="text-xs whitespace-nowrap text-muted tabular-nums">
                    Planned {formatTime(d.shift.start)} – {formatTime(d.shift.end % 1440)}
                  </p>
                )}
              </div>
              <div className="min-w-0 space-y-1">
                {d.stretches.map((s) => (
                  <div key={s.id} className="flex items-start justify-between gap-2">
                    <StretchText stretch={s} showStudio={several} />
                    {editor && (
                      <Button variant="ghost" size="icon" aria-label={`Correct ${formatDate(d.date)}, ${formatTime(s.in.minutes % 1440)}`} onClick={() => edit({ date: d.date, stretch: s })}>
                        <Pencil />
                      </Button>
                    )}
                  </div>
                ))}
                {d.stretches.length === 0 && <span className="text-muted">No clock-in</span>}
              </div>
              <div className="flex items-center justify-between gap-3 sm:w-52 sm:justify-end">
                <StatusChips state={d.state} kind={person.kind} hideFinished />
                <span className="min-w-14 text-right font-medium tabular-nums">{d.state.workedMin > 0 ? formatDuration(d.state.workedMin) : ""}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {editor && (
        <Dialog open={open} onOpenChange={setOpen}>
          {editing && <StretchDialog key={session} person={person} editing={editing} editor={editor} onDone={() => setOpen(false)} />}
        </Dialog>
      )}
    </div>
  );
}

/** Saved times are to the minute; a late night past midnight is shown as midnight here. */
const toField = (minutes: number) => minutesToTime(Math.min(minutes, 1440));

function StretchDialog({ person, editing, editor, onDone }: { person: PersonRef; editing: Editing; editor: DayEditor; onDone: () => void }) {
  const { run, busy } = useMutation();
  const { stretch } = editing;
  const [date, setDate] = useState<DateKey | "">(editing.date);
  const [studio, setStudio] = useState(editor.defaultStudio);
  const [from, setFrom] = useState(stretch ? toField(stretch.in.minutes) : "11:00");
  const [to, setTo] = useState(stretch?.out ? toField(stretch.out.minutes) : "20:00");
  const [working, setWorking] = useState(stretch !== null && stretch.out === null && editing.date === editor.today);
  const isToday = date === editor.today;
  const stillIn = isToday && working;

  async function save() {
    const times = { in: from, out: stillIn ? null : to };
    const ok = await run(
      () =>
        stretch
          ? adminFetch(`/api/admin/attendance/${stretch.id}`, { method: "PUT", body: times })
          : adminFetch("/api/admin/attendance", { method: "POST", body: { person, date, locationId: studio, ...times } }),
      "Attendance saved",
    );
    if (ok) onDone();
  }
  async function remove() {
    if (stretch && (await run(() => adminFetch(`/api/admin/attendance/${stretch.id}`, { method: "DELETE" }), "Entry removed"))) onDone();
  }

  return (
    <DialogContent
      size="sm"
      title={stretch ? `Correct ${formatDate(editing.date)}` : "Add a time"}
      description="Your name is shown next to a time you change."
      footer={
        <>
          {stretch && (
            <Button size="md" variant="danger" className="mr-auto" onClick={remove} disabled={busy}>
              Remove
            </Button>
          )}
          <Button size="md" onClick={onDone} disabled={busy}>
            Cancel
          </Button>
          <Button size="md" variant="primary" loading={busy} disabled={!date} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      {!stretch && (
        <Field label="Day">
          <DateField value={date} maxDate={editor.today} onChange={setDate} />
        </Field>
      )}
      {!stretch && editor.studios.length > 1 && (
        <Field label="Studio">
          <Select value={studio} onValueChange={setStudio} options={editor.studios.map((s) => ({ value: s.id, label: s.name }))} />
        </Field>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Clocked in">
          <TimeSelect step={5} value={from} onChange={setFrom} />
        </Field>
        {!stillIn && (
          <Field label="Clocked out">
            <TimeSelect step={5} value={to} min={from} onChange={setTo} />
          </Field>
        )}
      </div>
      {isToday && (
        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-line p-3 text-[13px]">
          <span className="font-medium">Still at work</span>
          <Switch checked={working} onCheckedChange={setWorking} />
        </label>
      )}
    </DialogContent>
  );
}
