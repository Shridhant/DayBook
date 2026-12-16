"use client";

import { ReceiptText } from "lucide-react";
import { useState } from "react";
import { Section } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { OptionCard } from "@/components/ui/choice";
import { Switch } from "@/components/ui/toggle";
import { billNumber, GST_MODE_LABEL, GST_MODES, GST_RATE_PERCENT, GSTIN_PATTERN, type GstMode } from "@/lib/billing";
import { TIPS_PAYOUT_HINT, TIPS_PAYOUT_LABEL, TIPS_PAYOUTS } from "@/lib/drawer";
import { formatINR, rupeesToPaise } from "@/lib/money";
import type { BillingSettings } from "@/server/billing";
import type { MoneySettings } from "@/server/money";
import { adminFetch, useMutation } from "./admin-kit";
import { EditDialog, Row, Rows } from "./settings-form";

type Panel = "gst" | "details" | "numbers" | "discount" | "drawer";

const MODE_HINT: Record<GstMode, string> = {
  regular: `Tax invoice with ${GST_RATE_PERCENT}% GST (CGST + SGST)`,
  composition: "Bill of supply; no GST shown or charged",
  none: "A plain bill; turnover under the GST limit",
};

/** Owner only: how bills at the counter are made (Settings → Billing and GST). `fy`: this financial year, for examples. */
export function BillingSettingsSection({ settings, drawer, fy, several }: { settings: BillingSettings; drawer: MoneySettings; fy: number; several: boolean }) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [session, setSession] = useState(0);
  const open = (p: Panel) => {
    setSession((s) => s + 1);
    setPanel(p);
  };
  const done = () => setPanel(null);
  const dialog = (p: Panel) => ({ open: panel === p, onOpenChange: (o: boolean) => !o && done() });

  return (
    <>
      <Section icon={ReceiptText} title="Billing and GST" description={`How bills are made when a visit is checked out.${several ? " Studios with their own GSTIN, address, letters or float (above) use those instead." : ""}`} className="overflow-hidden">
        <Rows>
          <Row
            label="GST"
            hint={settings.gstMode === "regular" ? (settings.pricesIncludeGst ? "Menu prices include GST" : "GST added to menu prices") : undefined}
            value={
              settings.gstMode !== "none" && !settings.gstin ? (
                <span className="font-medium text-warning">GSTIN missing: bills are blocked</span>
              ) : (
                <span>
                  {GST_MODE_LABEL[settings.gstMode]}
                  {settings.gstin && <span className="block font-mono text-[12px]">{settings.gstin}</span>}
                </span>
              )
            }
            onClick={() => open("gst")}
          />
          <Row label="Name and address" hint="Printed on every bill" value={settings.legalName || "The salon's name"} onClick={() => open("details")} />
          <Row label="Bill numbers" hint="Restart every April" value={<span className="font-mono text-[12px]">{billNumber(settings.invoicePrefix, fy, 1)}</span>} onClick={() => open("numbers")} />
          <Row label="Front desk discounts" hint="The owner can give any discount" value={`Up to ${settings.frontDeskMaxDiscountPercent}%`} onClick={() => open("discount")} />
          <Row
            label="Cash drawer"
            hint={`Tips ${TIPS_PAYOUT_LABEL[drawer.tipsPayout].toLowerCase()}`}
            value={drawer.cashFloatPaise ? `${formatINR(drawer.cashFloatPaise)} float` : "No float"}
            onClick={() => open("drawer")}
          />
        </Rows>
      </Section>

      <Dialog {...dialog("gst")}>
        <GstDialog key={session} settings={settings} onDone={done} />
      </Dialog>
      <Dialog {...dialog("details")}>
        <DetailsDialog key={session} settings={settings} onDone={done} />
      </Dialog>
      <Dialog {...dialog("numbers")}>
        <NumbersDialog key={session} settings={settings} fy={fy} onDone={done} />
      </Dialog>
      <Dialog {...dialog("discount")}>
        <DiscountDialog key={session} settings={settings} onDone={done} />
      </Dialog>
      <Dialog {...dialog("drawer")}>
        <DrawerDialog key={session} drawer={drawer} onDone={done} />
      </Dialog>
    </>
  );
}

function save(saved: BillingSettings, patch: Partial<BillingSettings>) {
  const s = { ...saved, ...patch };
  return adminFetch("/api/admin/settings/billing", {
    method: "PUT",
    body: {
      gstMode: s.gstMode,
      gstin: s.gstin,
      legalName: s.legalName,
      billingAddress: s.billingAddress,
      pricesIncludeGst: s.pricesIncludeGst,
      sacCode: s.sacCode,
      invoicePrefix: s.invoicePrefix,
      frontDeskMaxDiscountPercent: s.frontDeskMaxDiscountPercent,
    },
  });
}

type DialogProps = { settings: BillingSettings; onDone: () => void };

function GstDialog({ settings, onDone }: DialogProps) {
  const { run, busy } = useMutation();
  const [mode, setMode] = useState(settings.gstMode);
  const [gstin, setGstin] = useState(settings.gstin ?? "");
  const [inclusive, setInclusive] = useState(settings.pricesIncludeGst);
  const clean = gstin.trim().toUpperCase();
  const gstinOk = mode === "none" || GSTIN_PATTERN.test(clean);
  return (
    <EditDialog
      title="GST"
      description="Bills made from now on follow this. Bills already made keep what they were made with."
      busy={busy}
      canSave={gstinOk}
      onSave={async () => {
        if (await run(() => save(settings, { gstMode: mode, gstin: mode === "none" ? null : clean, pricesIncludeGst: inclusive }), "GST settings saved")) onDone();
      }}
      onDone={onDone}
    >
      <div className="grid gap-2" role="group" aria-label="GST registration">
        {GST_MODES.map((m) => (
          <OptionCard key={m} selected={mode === m} onClick={() => setMode(m)}>
            <span>
              <span className="block font-medium">{GST_MODE_LABEL[m]}</span>
              <span className="block text-xs text-muted">{MODE_HINT[m]}</span>
            </span>
          </OptionCard>
        ))}
      </div>
      {mode !== "none" && (
        <Field label="GSTIN" hint="15 characters, e.g. 07AAACB1234C1Z5" error={clean && !gstinOk ? "That doesn't look like a GSTIN" : undefined}>
          <Input className="font-mono uppercase" value={gstin} maxLength={15} autoComplete="off" spellCheck={false} onChange={(e) => setGstin(e.target.value)} />
        </Field>
      )}
      {mode === "regular" && (
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line p-3">
          <span className="min-w-0 flex-1">
            <span className="block font-medium">Menu prices include GST</span>
            <span className="block text-xs text-muted">
              {inclusive ? "A ₹1,180 service is billed ₹1,180 (₹1,000 + ₹180 GST)." : "A ₹1,000 service is billed ₹1,180 (GST added)."}
            </span>
          </span>
          <Switch checked={inclusive} onCheckedChange={setInclusive} />
        </label>
      )}
      <p className="text-xs text-muted">Check these with your CA before your first GST bill.</p>
    </EditDialog>
  );
}

function DetailsDialog({ settings, onDone }: DialogProps) {
  const { run, busy } = useMutation();
  const [name, setName] = useState(settings.legalName ?? "");
  const [address, setAddress] = useState(settings.billingAddress ?? "");
  return (
    <EditDialog
      title="Name and address on bills"
      description="Use the registered business name and address from your GST certificate."
      busy={busy}
      canSave
      onSave={async () => {
        if (await run(() => save(settings, { legalName: name.trim() || null, billingAddress: address.trim() || null }), "Bill details saved")) onDone();
      }}
      onDone={onDone}
    >
      <Field label="Legal name" hint="Leave empty to use the salon's name">
        <Input value={name} maxLength={120} autoComplete="organization" onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Address">
        <Textarea rows={3} value={address} maxLength={300} autoComplete="street-address" onChange={(e) => setAddress(e.target.value)} />
      </Field>
    </EditDialog>
  );
}

function NumbersDialog({ settings, fy, onDone }: DialogProps & { fy: number }) {
  const { run, busy } = useMutation();
  const [prefix, setPrefix] = useState(settings.invoicePrefix);
  const [sac, setSac] = useState(settings.sacCode);
  const p = prefix.trim().toUpperCase();
  const prefixOk = /^[A-Z0-9]{1,5}$/.test(p);
  const sacOk = /^[0-9]{6}$/.test(sac.trim());
  return (
    <EditDialog
      title="Bill numbers"
      description="Numbers run in order through the financial year (April to March) and restart in April."
      busy={busy}
      canSave={prefixOk && sacOk}
      onSave={async () => {
        if (await run(() => save(settings, { invoicePrefix: p, sacCode: sac.trim() }), "Bill numbers saved")) onDone();
      }}
      onDone={onDone}
    >
      <Field label="Prefix" hint={prefixOk ? `Bills look like ${billNumber(p, fy, 1)}` : "1–5 letters or digits"} error={prefixOk ? undefined : "1–5 letters or digits"}>
        <Input className="font-mono uppercase" value={prefix} maxLength={5} onChange={(e) => setPrefix(e.target.value)} />
      </Field>
      <Field label="SAC code" hint="999722 is beauty treatment (manicure, pedicure). Ask your CA if unsure." error={sacOk ? undefined : "6 digits"}>
        <Input className="font-mono" inputMode="numeric" value={sac} maxLength={6} onChange={(e) => setSac(e.target.value)} />
      </Field>
    </EditDialog>
  );
}

function DiscountDialog({ settings, onDone }: DialogProps) {
  const { run, busy } = useMutation();
  const [percent, setPercent] = useState(String(settings.frontDeskMaxDiscountPercent));
  const n = Number(percent);
  const ok = percent.trim() !== "" && Number.isInteger(n) && n >= 0 && n <= 100;
  return (
    <EditDialog
      title="Front desk discounts"
      description="The most the front desk can take off a bill at checkout. The owner can give any discount."
      busy={busy}
      canSave={ok}
      onSave={async () => {
        if (await run(() => save(settings, { frontDeskMaxDiscountPercent: n }), "Discount limit saved")) onDone();
      }}
      onDone={onDone}
    >
      <Field label="Up to" hint="0 means only the owner can give discounts" error={ok ? undefined : "A whole number from 0 to 100"}>
        <Input prefix="%" type="number" inputMode="numeric" min={0} max={100} value={percent} onChange={(e) => setPercent(e.target.value)} />
      </Field>
    </EditDialog>
  );
}

function DrawerDialog({ drawer, onDone }: { drawer: MoneySettings; onDone: () => void }) {
  const { run, busy } = useMutation();
  const [payout, setPayout] = useState(drawer.tipsPayout);
  const [float, setFloat] = useState(String(drawer.cashFloatPaise / 100));
  const floatPaise = float.trim() === "" ? 0 : rupeesToPaise(float);
  const ok = floatPaise !== null && floatPaise <= 10_000_000;
  return (
    <EditDialog
      title="Cash drawer"
      description="Used when the front desk counts the drawer at closing (Money → End of day)."
      busy={busy}
      canSave={ok}
      onSave={async () => {
        const body = { tipsPayout: payout, cashFloat: (floatPaise ?? 0) / 100 };
        if (await run(() => adminFetch("/api/admin/settings/drawer", { method: "PUT", body }), "Cash drawer saved")) onDone();
      }}
      onDone={onDone}
    >
      <Field label="Opening float" hint="Change left in the drawer at the start of each day" error={ok ? undefined : "Enter an amount up to ₹1,00,000"}>
        <Input prefix="₹" inputMode="decimal" value={float} onChange={(e) => setFloat(e.target.value)} />
      </Field>
      <div className="grid gap-2" role="group" aria-label="How tips are paid">
        <p className="text-[13px] font-medium">Tips</p>
        {TIPS_PAYOUTS.map((p) => (
          <OptionCard key={p} selected={payout === p} onClick={() => setPayout(p)}>
            <span>
              <span className="block font-medium">{TIPS_PAYOUT_LABEL[p]}</span>
              <span className="block text-xs text-muted">{TIPS_PAYOUT_HINT[p]}</span>
            </span>
          </OptionCard>
        ))}
      </div>
    </EditDialog>
  );
}
