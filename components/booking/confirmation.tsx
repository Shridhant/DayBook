"use client";

import { CalendarPlus, Check, Hourglass, MessageCircle, Navigation, TriangleAlert } from "lucide-react";
import { motion } from "motion/react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Code } from "@/components/ui/badge";
import { buildIcs, downloadIcs } from "@/lib/ics";
import { ICON_SPRING } from "@/lib/motion";
import { formatINR } from "@/lib/money";
import { formatDate, formatInstantTime, toIst } from "@/lib/time";
import { site, whatsappLink } from "@/lib/site";
import { useMotionSafe } from "@/lib/use-motion-safe";
import { cn } from "@/lib/utils";
import type { CatalogLocation } from "@/server/catalog";
import type { HoldDto } from "./api";

export type Outcome = "confirmed" | "processing" | "needs_review";

const copy: Record<Outcome, { title: string; body: string }> = {
  confirmed: { title: "You're booked!", body: "We can't wait to see you. Your booking details are below." },
  processing: {
    title: "Payment received",
    body: "We're confirming your booking with the bank. This usually takes under a minute; you don't need to pay again.",
  },
  needs_review: {
    title: "We've got your payment",
    body: "But we couldn't confirm the slot automatically. The studio will contact you shortly, and you'll be refunded if needed.",
  },
};

export function Confirmation({
  outcome,
  hold,
  location,
  several,
  onBookAnother,
}: {
  outcome: Outcome;
  hold: HoldDto;
  /** Where it is; named only when the salon has several studios. */
  location: CatalogLocation;
  several: boolean;
  onBookAnother: () => void;
}) {
  const { address, mapsUrl } = location.contact;
  const m = useMotionSafe({ initial: { scale: 0.6, opacity: 0 }, animate: { scale: 1, opacity: 1 } }, ICON_SPRING);
  const start = new Date(hold.startsAt);
  const when = `${formatDate(toIst(start).date)}, ${formatInstantTime(start)}`;
  const services = hold.items.map((i) => i.name).join(", ");
  const Icon = outcome === "confirmed" ? Check : outcome === "processing" ? Hourglass : TriangleAlert;
  const whatsapp = whatsappLink(`Hi! My booking ${hold.code} is on ${when}${several ? ` at ${location.name}` : ""} (${services}).`, location.contact.whatsapp);
  const manageHref = `/booking/${hold.code}?k=${hold.manageKey}`;

  function addToCalendar() {
    downloadIcs(
      `${hold.code}.ics`,
      buildIcs({
        uid: `${hold.bookingId}@daybook`,
        title: `${several ? `${site.name}, ${location.name}` : site.name}: ${services}`,
        start,
        end: new Date(hold.endsAt),
        description: `Booking ${hold.code} with ${hold.staff.name}. Manage it: ${window.location.origin}${manageHref}`,
        location: address || (several ? `${site.name}, ${location.name}` : undefined),
      }),
    );
  }

  return (
    <section aria-labelledby="confirmation-title" className="mx-auto max-w-xl py-4 text-center">
      <motion.span
        className={cn(
          "mx-auto flex size-16 items-center justify-center rounded-full",
          outcome === "needs_review" ? "bg-warning/10 text-warning" : "bg-accent-soft text-accent-hover",
        )}
        {...m}
      >
        <Icon aria-hidden className="size-8" strokeWidth={2.5} />
      </motion.span>
      <h2 id="confirmation-title" tabIndex={-1} className="mt-5 text-[28px] font-semibold tracking-[-0.025em] outline-none">
        {copy[outcome].title}
      </h2>
      <p className="mx-auto mt-2 max-w-md text-[16px] text-muted">{copy[outcome].body}</p>

      <div className="card mt-8 p-5 text-left">
        <div className="flex items-center justify-between gap-4">
          <span className="text-[14px] text-muted">Booking reference</span>
          <Code className="text-[15px]">{hold.code}</Code>
        </div>
        <dl className="mt-4 space-y-2 border-t border-line pt-4 text-[15px]">
          <Row label="When" value={when} />
          {several && <Row label="Studio" value={location.name} />}
          {address && <Row label="Address" value={address} />}
          <Row label="Artist" value={hold.staff.name} />
          <Row label="Services" value={services} />
          {hold.amountDueNowPaise > 0 && <Row label="Paid online" value={formatINR(hold.amountDueNowPaise)} />}
          <Row label="Pay at the studio" value={formatINR(hold.totalPaise - hold.amountDueNowPaise)} />
        </dl>
        {outcome === "confirmed" && (
          <p className="mt-4 border-t border-line pt-4 text-[14px] text-muted">
            Need to change plans?{" "}
            <Link href={manageHref} className="font-medium text-accent-hover underline decoration-brand/40 underline-offset-4 hover:decoration-brand">
              Manage or cancel your booking
            </Link>
            . Bookmark it, or find it in your confirmation email.
          </p>
        )}
      </div>

      <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-center">
        {outcome !== "needs_review" && (
          <Button size="pub-md" onClick={addToCalendar}>
            <CalendarPlus /> Add to calendar
          </Button>
        )}
        {mapsUrl && (
          <Button asChild size="pub-md">
            <a href={mapsUrl} target="_blank" rel="noopener noreferrer">
              <Navigation /> Get directions
            </a>
          </Button>
        )}
        {whatsapp && (
          <Button asChild size="pub-md">
            <a href={whatsapp} target="_blank" rel="noopener noreferrer">
              <MessageCircle /> WhatsApp us
            </a>
          </Button>
        )}
        <Button variant="ghost" size="pub-md" onClick={onBookAnother}>
          Book another appointment
        </Button>
      </div>
    </section>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="text-right">{value}</dd>
    </div>
  );
}
