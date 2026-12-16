"use client";

import { Check, Store } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Section } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { LocationOption, StudioSetup } from "@/server/admin/locations";
import { adminFetch, useMutation } from "./admin-kit";

/** On the calendar of a studio that isn't open: what's left to do, and the button that opens it. */
export function StudioSetupCard({ studio, setup, canEdit }: { studio: LocationOption; setup: StudioSetup; canEdit: boolean }) {
  const { run, busy } = useMutation();
  if (!canEdit) {
    return (
      <Alert size="app" className="mb-5" title={`${studio.name} isn't open to customers yet`}>
        The owner opens it once it&apos;s ready.
      </Alert>
    );
  }
  const open = () =>
    run(() => adminFetch(`/api/admin/locations/${studio.id}/active`, { method: "PUT", body: { active: true } }), `${studio.name} is open. Customers can choose it now.`);

  return (
    <Section
      icon={Store}
      title={`Get ${studio.name} ready`}
      description="Customers don't see this studio until you open it."
      actions={
        <Button variant="primary" loading={busy} disabled={setup.artists === 0} onClick={open}>
          Open for bookings
        </Button>
      }
    >
      <ol className="divide-y divide-line border-t border-line">
        <Step
          done={setup.artists > 0}
          title="Who works here"
          hint={setup.artists > 0 ? `${setup.artists} artist${setup.artists === 1 ? "" : "s"} customers can book` : "Pick from your artists, or add new ones. Needed before you can open."}
          href="/admin/staff"
          action={setup.artists > 0 ? "Change" : "Choose artists"}
        />
        <Step
          done={setup.openDays > 0}
          title="Opening hours"
          hint={setup.openDays > 0 ? `Open ${setup.openDays} day${setup.openDays === 1 ? "" : "s"} a week. New studios start with your first studio's hours.` : "It's closed every day."}
          href="/admin/settings"
          action="Check hours"
        />
        <Step
          done={Boolean(setup.address)}
          title="Address"
          hint={setup.address ?? "So customers know where to come."}
          href="/admin/settings#studios"
          action={setup.address ? "Change" : "Add address"}
        />
        <Step done title="Prices" hint="Same as your other studios, unless you set a different price for one here." href="/admin/services" action="See prices" />
      </ol>
    </Section>
  );
}

function Step({ done, title, hint, href, action }: { done: boolean; title: string; hint: ReactNode; href: string; action: string }) {
  return (
    <li className="flex items-center gap-3 py-3 last:pb-0">
      <span
        className={cn("grid size-6 shrink-0 place-items-center rounded-full border", done ? "border-success/30 bg-success/10 text-success" : "border-line text-transparent")}
      >
        <Check aria-hidden className="size-3.5" strokeWidth={3} />
        <span className="sr-only">{done ? "Done" : "To do"}</span>
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-medium">{title}</p>
        <p className="text-xs text-muted">{hint}</p>
      </div>
      <Button asChild size="sm" variant={done ? "ghost" : undefined}>
        <Link href={href}>{action}</Link>
      </Button>
    </li>
  );
}
