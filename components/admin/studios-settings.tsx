"use client";

import { Copy, Plus, Store } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Section } from "@/components/ui/card";
import { SlotChip } from "@/components/ui/choice";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { Switch } from "@/components/ui/toggle";
import type { GstMode } from "@/lib/billing";
import { paiseToRupeesInput } from "@/lib/money";
import { formatDuration, formatTime } from "@/lib/time";
import type { AdminLocation } from "@/server/admin/locations";
import { AdminFetchError, adminFetch, useMutation } from "./admin-kit";
import { viewStudio } from "./location-switcher";
import { EditDialog, Row, Rows } from "./settings-form";

/**
 * Owner only: the salon's studios (Settings → Studios). A one-studio salon has one row here; adding
 * a second is what turns on the studio choice everywhere else.
 */
export function StudiosSection({ studios, gstMode, travelMin }: { studios: AdminLocation[]; gstMode: GstMode; travelMin: number }) {
  const [travelOpen, setTravelOpen] = useState(false);
  const [editing, setEditing] = useState<AdminLocation | null>(null);
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState(0);
  const toast = useToast();
  const show = (studio: AdminLocation | null) => {
    setEditing(studio);
    setSession((s) => s + 1);
    setOpen(true);
  };
  const openOnes = studios.filter((s) => s.active);
  const several = studios.length > 1;

  return (
    <div id="studios" className="scroll-mt-4">
      <Section
        icon={Store}
        title="Studios"
        description="One website, menu and customer list. Each studio has its own address, hours, artists, bills and cash drawer."
        actions={
          <Button size="sm" onClick={() => show(null)}>
            <Plus /> Add studio
          </Button>
        }
        className="overflow-hidden"
      >
        <Rows>
          {studios.map((s) => (
            <Row
              key={s.id}
              label={s.name}
              hint={several ? (s.active ? "Open for bookings" : "Not open: hidden from customers") : undefined}
              value={s.address ?? (several ? <span className="font-medium text-warning">Add its address</span> : "The salon's address")}
              onClick={() => show(s)}
            />
          ))}
          {several && (
            <Row
              label="Travel time"
              hint="For artists at two studios in one day"
              value={travelMin ? `${formatDuration(travelMin)} kept free` : "None"}
              onClick={() => {
                setSession((s) => s + 1);
                setTravelOpen(true);
              }}
            />
          )}
        </Rows>
      </Section>
      {openOnes.length > 1 && (
        <div className="-mt-2 mb-5 flex flex-wrap items-center gap-1.5 px-1 text-xs text-muted">
          <span>Booking links for each studio&apos;s Instagram or Google page:</span>
          {openOnes.map((s) => (
            <Button
              key={s.id}
              size="sm"
              variant="ghost"
              onClick={() =>
                navigator.clipboard
                  .writeText(`${window.location.origin}/book?studio=${s.slug}`)
                  .then(() => toast({ title: `${s.name} booking link copied`, tone: "success" }))
              }
            >
              <Copy /> {s.name}
            </Button>
          ))}
        </div>
      )}
      <Dialog open={travelOpen} onOpenChange={setTravelOpen}>
        <TravelDialog key={session} saved={travelMin} onDone={() => setTravelOpen(false)} />
      </Dialog>
      <Dialog open={open} onOpenChange={setOpen}>
        <StudioDialog key={session} studio={editing} several={several} gstMode={gstMode} onDone={() => setOpen(false)} />
      </Dialog>
    </div>
  );
}

const TRAVEL_PRESETS = [0, 15, 30, 45, 60, 75, 90, 120];

function TravelDialog({ saved, onDone }: { saved: number; onDone: () => void }) {
  const { run, busy } = useMutation();
  const [minutes, setMinutes] = useState(saved);
  const save = async () => {
    if (await run(() => adminFetch("/api/admin/settings/travel", { method: "PUT", body: { minutes } }), "Travel time saved")) onDone();
  };
  return (
    <EditDialog
      title="Travel time between studios"
      description="Kept free between an artist's bookings at two different studios."
      busy={busy}
      canSave={minutes !== saved}
      onSave={save}
      onDone={onDone}
    >
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4" role="group" aria-label="Travel time">
        {TRAVEL_PRESETS.map((n) => (
          <SlotChip key={n} selected={n === minutes} onClick={() => setMinutes(n)} className="h-10 text-[13px]">
            {n === 0 ? "None" : formatDuration(n)}
          </SlotChip>
        ))}
      </div>
      <p className="rounded-xl bg-hover p-3 text-[13px]">
        An artist whose booking at one studio ends at 3:00 pm can start at another from {formatTime(15 * 60 + minutes)}.
      </p>
      <p className="text-xs text-muted">Artists who stay at one studio that day aren&apos;t affected. It applies to the front desk&apos;s bookings too.</p>
    </EditDialog>
  );
}

function StudioDialog({ studio, several, gstMode, onDone }: { studio: AdminLocation | null; several: boolean; gstMode: GstMode; onDone: () => void }) {
  const router = useRouter();
  const { run, busy } = useMutation();
  const [form, setForm] = useState({
    name: studio?.name ?? "",
    address: studio?.address ?? "",
    phone: studio?.phone ?? "",
    whatsapp: studio?.whatsapp ?? "",
    mapsUrl: studio?.mapsUrl ?? "",
    gstin: studio?.gstin ?? "",
    billingAddress: studio?.billingAddress ?? "",
    invoicePrefix: studio?.invoicePrefix ?? "",
    cashFloat: studio?.cashFloatPaise == null ? "" : paiseToRupeesInput(studio.cashFloatPaise),
  });
  const [active, setActive] = useState(studio?.active ?? false);
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const errorFor = (field: string) => (error?.field === field ? error.message : undefined);
  const needsPrefix = !studio;

  async function save() {
    setError(null);
    const send = async () => {
      try {
        const saved = await adminFetch<{ id?: string } | undefined>(studio ? `/api/admin/locations/${studio.id}` : "/api/admin/locations", { method: studio ? "PUT" : "POST", body: form });
        if (!studio && saved?.id) {
          // Straight to its calendar, where a checklist shows what's left before it can open.
          viewStudio(saved.id);
          router.push("/admin/today");
        }
        if (studio && active !== studio.active) await adminFetch(`/api/admin/locations/${studio.id}/active`, { method: "PUT", body: { active } });
      } catch (e) {
        setError({ field: e instanceof AdminFetchError ? e.field : undefined, message: e instanceof Error ? e.message : "Couldn't save." });
        throw e;
      }
    };
    if (await run(send, studio ? "Studio saved" : "Studio added. Next, choose who works there.")) onDone();
  }

  return (
    <EditDialog
      title={studio ? studio.name : "Add a studio"}
      description={
        studio
          ? "What customers see, and what's printed on this studio's bills."
          : "It stays hidden from customers until you open it, so you can set its hours and its artists' shifts first."
      }
      busy={busy}
      canSave={form.name.trim().length >= 2 && (!needsPrefix || form.invoicePrefix.trim() !== "")}
      onSave={save}
      onDone={onDone}
    >
      {studio && several && (
        <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-line p-3">
          <span className="min-w-0 flex-1">
            <span className="block font-medium">Open for bookings</span>
            <span className="block text-xs text-muted">Off hides it from the website and online booking. Its past bookings and bills stay.</span>
          </span>
          <Switch checked={active} onCheckedChange={setActive} />
        </label>
      )}
      <Field label="Name" required hint="The area customers know, e.g. Safdarjung" error={errorFor("name")}>
        <Input value={form.name} maxLength={60} onChange={set("name")} />
      </Field>
      <Field label="Address" hint={several || !studio ? undefined : "Leave empty to use the website's address"} error={errorFor("address")}>
        <Textarea rows={2} maxLength={300} value={form.address} onChange={set("address")} />
      </Field>
      <Field label="Google Maps link" error={errorFor("mapsUrl")}>
        <Input type="url" inputMode="url" maxLength={500} placeholder="https://maps.app.goo.gl/…" value={form.mapsUrl} onChange={set("mapsUrl")} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Phone" hint="Empty = the salon's number" error={errorFor("phone")}>
          <Input type="tel" inputMode="tel" maxLength={30} value={form.phone} onChange={set("phone")} />
        </Field>
        <Field label="WhatsApp" hint="Empty = the salon's number" error={errorFor("whatsapp")}>
          <Input type="tel" inputMode="tel" maxLength={20} value={form.whatsapp} onChange={set("whatsapp")} />
        </Field>
      </div>

      <div className="border-t border-line pt-4">
        <p className="text-[13px] font-semibold">Bills and cash</p>
        <p className="text-xs text-muted">Every studio numbers its own bills and counts its own drawer. Empty fields use Billing and GST below.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Bill number letters" required={needsPrefix} hint={needsPrefix ? "Different for each studio, e.g. MKT" : "1–5 letters or digits"} error={errorFor("invoicePrefix")}>
          <Input className="font-mono uppercase" maxLength={5} value={form.invoicePrefix} onChange={set("invoicePrefix")} />
        </Field>
        <Field label="Opening cash float" error={errorFor("cashFloat")}>
          <Input prefix="₹" inputMode="decimal" value={form.cashFloat} onChange={set("cashFloat")} />
        </Field>
      </div>
      {gstMode !== "none" && (
        <Field label="GSTIN" hint="Only if this studio is registered separately, e.g. in another state" error={errorFor("gstin")}>
          <Input className="font-mono uppercase" maxLength={15} autoComplete="off" spellCheck={false} value={form.gstin} onChange={set("gstin")} />
        </Field>
      )}
      <Field label="Address on bills" hint="Only if it's different from the registered address" error={errorFor("billingAddress")}>
        <Textarea rows={2} maxLength={300} value={form.billingAddress} onChange={set("billingAddress")} />
      </Field>
      {error && !error.field && (
        <Alert size="app" tone="danger">
          {error.message}
        </Alert>
      )}
    </EditDialog>
  );
}
