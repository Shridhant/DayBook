"use client";

import { Clock, ExternalLink, LocateFixed } from "lucide-react";
import { useState } from "react";
import { adminFetch, useMutation } from "@/components/admin/admin-kit";
import { EditDialog, Row, Rows } from "@/components/admin/settings-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Section } from "@/components/ui/card";
import { SlotChip } from "@/components/ui/choice";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { parseMapPin, type LatLng } from "@/lib/attendance";
import { currentFix } from "@/lib/geolocation";
import type { AttendanceSettings } from "@/server/attendance";
import { formatDistance } from "./attendance-ui";

type Studio = AttendanceSettings["studios"][number];
type Panel = { kind: "radius" } | { kind: "late" } | { kind: "pin"; studio: Studio };

const RADIUS = [50, 100, 150, 200, 300, 500, 1000];
const LATE = [0, 5, 10, 15, 20, 30, 45, 60];
const lateText = (minutes: number) => (minutes === 0 ? "Straight away" : `${minutes} minutes after the shift starts`);

/** Owner only, for salons with attendance switched on. */
export function AttendanceSettingsSection({ settings }: { settings: AttendanceSettings }) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState(0);
  const show = (p: Panel) => {
    setPanel(p);
    setSession((s) => s + 1);
    setOpen(true);
  };
  const close = () => setOpen(false);
  const several = settings.studios.length > 1;

  return (
    <div id="attendance" className="scroll-mt-4">
      <Section
        icon={Clock}
        title="Attendance"
        description="Artists and the front desk clock in on their phones. Tell them their location is checked when they tap."
        className="overflow-hidden"
      >
        <Rows>
          {settings.studios.map((s) => (
            <Row
              key={s.id}
              label={several ? `${s.name} on the map` : "Studio on the map"}
              hint="To check people are there"
              value={s.pin ? `${s.pin.lat}, ${s.pin.lng}` : <span className="font-medium text-warning">Not set: locations aren&apos;t checked</span>}
              onClick={() => show({ kind: "pin", studio: s })}
            />
          ))}
          <Row label="Distance allowed" hint="From the studio" value={formatDistance(settings.radiusM)} onClick={() => show({ kind: "radius" })} />
          <Row label="Counts as late" value={lateText(settings.lateMin)} onClick={() => show({ kind: "late" })} />
        </Rows>
      </Section>
      <Dialog open={open} onOpenChange={setOpen}>
        {panel?.kind === "pin" && <PinDialog key={session} studio={panel.studio} several={several} onDone={close} />}
        {panel?.kind === "radius" && (
          <NumberDialog
            key={session}
            title="Distance allowed"
            description="How far from the studio still counts as being there."
            options={RADIUS}
            format={formatDistance}
            saved={settings.radiusM}
            note="Phones can be wrong by 50 m or more indoors, so very short distances flag people who are really there. Nobody is stopped from clocking in."
            toBody={(radiusM) => ({ radiusM, lateMin: settings.lateMin })}
            onDone={close}
          />
        )}
        {panel?.kind === "late" && (
          <NumberDialog
            key={session}
            title="Counts as late"
            description="Minutes after their shift starts."
            options={LATE}
            format={(n) => (n === 0 ? "None" : `${n} min`)}
            saved={settings.lateMin}
            note="Also applies to the days already recorded. Being late never changes or blocks a booking."
            toBody={(lateMin) => ({ lateMin, radiusM: settings.radiusM })}
            onDone={close}
          />
        )}
      </Dialog>
    </div>
  );
}

function NumberDialog({
  title,
  description,
  options,
  format,
  saved,
  note,
  toBody,
  onDone,
}: {
  title: string;
  description: string;
  options: number[];
  format: (n: number) => string;
  saved: number;
  note: string;
  toBody: (n: number) => { radiusM: number; lateMin: number };
  onDone: () => void;
}) {
  const { run, busy } = useMutation();
  const [value, setValue] = useState(saved);
  const save = async () => {
    if (await run(() => adminFetch("/api/admin/settings/attendance", { method: "PUT", body: toBody(value) }), "Attendance settings saved")) onDone();
  };
  return (
    <EditDialog title={title} description={description} busy={busy} canSave={value !== saved} onSave={save} onDone={onDone}>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4" role="group" aria-label={title}>
        {options.map((n) => (
          <SlotChip key={n} selected={n === value} onClick={() => setValue(n)} className="h-10 text-[13px]">
            {format(n)}
          </SlotChip>
        ))}
      </div>
      <p className="text-xs text-muted">{note}</p>
    </EditDialog>
  );
}

const toText = (pin: LatLng | null) => (pin ? `${pin.lat}, ${pin.lng}` : "");

function PinDialog({ studio, several, onDone }: { studio: Studio; several: boolean; onDone: () => void }) {
  const { run, busy } = useMutation();
  const [text, setText] = useState(toText(studio.pin));
  const [locating, setLocating] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const pin = parseMapPin(text);
  const empty = text.trim() === "";

  async function useHere() {
    setLocating(true);
    setNote(null);
    const fix = await currentFix();
    setLocating(false);
    if (!fix) return setNote("We couldn't get your location. Allow it for this site, or paste it from Google Maps.");
    setText(toText({ lat: Number(fix.lat.toFixed(6)), lng: Number(fix.lng.toFixed(6)) }));
    if (fix.accuracy > 50) setNote(`This could be wrong by ${formatDistance(Math.round(fix.accuracy))}. Check it on the map, or paste it from Google Maps instead.`);
  }
  const save = async () => {
    if (await run(() => adminFetch(`/api/admin/locations/${studio.id}/pin`, { method: "PUT", body: { pin: empty ? null : pin } }), "Saved")) onDone();
  };

  return (
    <EditDialog
      title={several ? `${studio.name} on the map` : "Studio on the map"}
      description="Clock-ins are compared with this spot."
      busy={busy}
      canSave={empty ? studio.pin !== null : pin !== null && toText(pin) !== toText(studio.pin)}
      onSave={save}
      onDone={onDone}
    >
      <Button size="md" onClick={useHere} loading={locating}>
        <LocateFixed /> I&apos;m at the studio now: use my location
      </Button>
      <Field
        label="Or paste it from Google Maps"
        hint="On a computer, right-click the studio in Google Maps and click the two numbers to copy them"
        error={!empty && !pin ? "Paste two numbers like 28.5672, 77.2100. Short maps.app.goo.gl links don't work here." : undefined}
      >
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="28.5672, 77.2100" autoComplete="off" spellCheck={false} />
      </Field>
      {note && (
        <Alert size="app" tone="warning">
          {note}
        </Alert>
      )}
      {pin && (
        <a
          href={`https://www.google.com/maps?q=${pin.lat},${pin.lng}`}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 text-[13px] font-medium underline-offset-2 hover:underline"
        >
          <ExternalLink aria-hidden className="size-4" /> Check it on the map
        </a>
      )}
    </EditDialog>
  );
}
