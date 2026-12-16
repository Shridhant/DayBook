"use client";

import { Printer } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Tabs } from "@/components/ui/tabs";
import { overShort } from "@/lib/drawer";
import { formatINR, rupeesToPaise } from "@/lib/money";
import { cn } from "@/lib/utils";
import { adminFetch, useMutation } from "../admin-kit";

export type MoneyTab = "day" | "bills" | "gst";

const TAB_LABEL: Record<MoneyTab, string> = { day: "End of day", bills: "Bills", gst: "GST" };

/** Switches ?tab=, keeping nothing else: each tab has its own filters. */
export function MoneyTabs({ value, tabs }: { value: MoneyTab; tabs: MoneyTab[] }) {
  const router = useRouter();
  const pathname = usePathname();
  return (
    <Tabs
      label="Money"
      items={tabs.map((t) => ({ value: t, label: TAB_LABEL[t] }))}
      value={value}
      onValueChange={(t) => router.push(t === "day" ? pathname : `${pathname}?tab=${t}`)}
    />
  );
}

/** Prints the page without the sidebar, tabs and buttons. */
export function PrintButton({ label = "Print" }: { label?: string }) {
  return (
    <>
      <style>{`@media print { [data-rail], [data-demo-banner], [data-print-hide] { display: none !important; } body { background: white; } }`}</style>
      <Button size="sm" onClick={() => window.print()}>
        <Printer /> {label}
      </Button>
    </>
  );
}

/** Count the drawer: shows over/short as you type; a difference needs a note. */
export function CloseDayForm({ locationId, date, expectedPaise, initial }: { locationId: string; date: string; expectedPaise: number; initial?: { countedPaise: number; note: string | null } }) {
  const { run, busy } = useMutation();
  const [counted, setCounted] = useState(initial ? String(initial.countedPaise / 100) : "");
  const [note, setNote] = useState(initial?.note ?? "");
  const paise = counted.trim() === "" ? null : rupeesToPaise(counted);
  const diff = paise === null ? null : overShort(paise, expectedPaise);
  const needsNote = diff !== null && diff !== 0 && !note.trim();

  return (
    <form
      className="grid gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (paise === null || needsNote) return;
        await run(
          () => adminFetch("/api/admin/money/close", { method: "POST", body: { locationId, date, counted: paise / 100, note: note.trim() || null } }),
          "Drawer counted",
        );
      }}
    >
      <Field label="Cash counted in the drawer" error={counted.trim() !== "" && paise === null ? "Enter an amount in rupees" : undefined}>
        <Input prefix="₹" inputMode="decimal" autoComplete="off" value={counted} onChange={(e) => setCounted(e.target.value)} />
      </Field>
      {diff !== null && (
        <p className={cn("text-[13px] font-medium", diff === 0 ? "text-success" : "text-warning")} aria-live="polite">
          {diff === 0 ? "Matches what's expected." : `${formatINR(Math.abs(diff))} ${diff > 0 ? "over" : "short"}`}
        </p>
      )}
      <Field label="Note" hint={diff ? "Say why the count is different" : "Optional"}>
        <Textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <div>
        <Button type="submit" variant="primary" size="md" disabled={busy || paise === null || needsNote}>
          {initial ? "Save new count" : "Close the day"}
        </Button>
      </div>
    </form>
  );
}

/** "Count again" for a day already closed: the same form in a dialog. */
export function RecountButton(props: { locationId: string; date: string; expectedPaise: number; initial: { countedPaise: number; note: string | null } }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        Count again
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Count the drawer again" description={`${formatINR(props.expectedPaise)} expected. The new count replaces the old one.`}>
          <CloseDayForm key={String(open)} {...props} />
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Owner, when tips are paid later: settle what an artist is owed. */
export function PayTipsButton({ staffId, name, owedPaise }: { staffId: string; name: string; owedPaise: number }) {
  const { run, busy } = useMutation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        Mark paid
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title={`Pay ${name}'s tips`}
          description={`Mark ${formatINR(owedPaise)} as paid to ${name}. Tips from now on start a new total.`}
          footer={
            <>
              <Button variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                disabled={busy}
                onClick={async () => {
                  if (await run(() => adminFetch("/api/admin/money/tips", { method: "POST", body: { staffId, amountPaise: owedPaise } }), `Tips paid to ${name}`)) {
                    setOpen(false);
                  }
                }}
              >
                Mark {formatINR(owedPaise)} paid
              </Button>
            </>
          }
        />
      </Dialog>
    </>
  );
}
