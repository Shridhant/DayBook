"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { indianMobileSchema } from "@/lib/phone";
import { isFullyPaused } from "@/lib/pause";
import { openCheckout } from "@/lib/razorpay-checkout";
import { site } from "@/lib/site";
import { menuAt } from "@/lib/studio-menu";
import { istToday } from "@/lib/time";
import { useIsClient } from "@/lib/use-is-client";
import type { Catalog } from "@/server/catalog";
import { ApiError, createHold, fetchAvailability, startPayment, verifyPayment, type HoldDto, type SlotDto } from "./api";
import { Confirmation, type Outcome } from "./confirmation";
import { PausedNotice } from "./paused-notice";
import { BookingProgress } from "./progress";
import { ArtistStep } from "./step-artist";
import { DetailsStep, type DetailErrors, type Details } from "./step-details";
import { PayStep, type PayError } from "./step-pay";
import { ServicesStep } from "./step-services";
import { StudioStep } from "./step-studio";
import { TimeStep } from "./step-time";
import { SummaryBar, SummaryCard } from "./summary";

/** In order. `next` labels the button that leads to the step. "studio" only shows for a salon with several. */
const ALL_STEPS = [
  { key: "studio", label: "Studio", next: null },
  { key: "services", label: "Services", next: "Choose services" },
  { key: "artist", label: "Artist", next: "Choose artist" },
  { key: "time", label: "Time", next: "Choose time" },
  { key: "details", label: "Details", next: "Your details" },
  { key: "pay", label: "Pay", next: "Review & pay" },
] as const;
type StepKey = (typeof ALL_STEPS)[number]["key"];

const EMPTY_DETAILS: Details = { name: "", phone: "", email: "", notes: "" };

const detailsSchema = z.object({
  name: z.string().trim().min(2, "Please enter your name").max(60, "That's a bit long"),
  phone: indianMobileSchema,
  email: z.union([z.literal(""), z.email("Enter a valid email, or leave it empty")]),
  notes: z.string().max(500, "Please keep notes under 500 characters"),
});

function validateDetails(details: Details): DetailErrors {
  const result = detailsSchema.safeParse({ ...details, email: details.email.trim() });
  if (result.success) return {};
  const errors: DetailErrors = {};
  for (const issue of result.error.issues) {
    const key = issue.path[0] as keyof Details;
    errors[key] ??= issue.message;
  }
  return errors;
}

/**
 * Reads ?studio=slug&service=slug[,slug]&staff=slug, so links from the site and each studio's own
 * booking link can preselect choices. An artist who works at one studio picks the studio too.
 */
function initialSelection(params: URLSearchParams, catalog: Catalog) {
  const { locations } = catalog;
  const staff = catalog.staff.find((s) => s.slug === params.get("staff"));
  const places = locations.filter((l) => staff?.locationIds.includes(l.id) && !staff.onlineOffAt.includes(l.id));
  const location =
    locations.length === 1 ? locations[0] : (locations.find((l) => l.slug === params.get("studio")) ?? (places.length === 1 ? places[0] : null));
  const slugs = (params.get("service") ?? "").split(",").filter(Boolean);
  const services = location ? menuAt(catalog, location.id, { online: true }).services : catalog.services;
  const serviceIds = slugs.flatMap((slug) => services.find((s) => s.slug === slug)?.id ?? []);
  const step: StepKey = !location ? "studio" : serviceIds.length > 0 ? "artist" : "services";
  return { locationId: location?.id ?? null, serviceIds, staffId: staff?.id ?? null, step };
}

export function BookingFlow({ catalog }: { catalog: Catalog }) {
  const params = useSearchParams();
  const reduce = useReducedMotion();
  const [initial] = useState(() => initialSelection(params, catalog));

  const several = catalog.locations.length > 1;
  const steps = useMemo(() => (several ? ALL_STEPS : ALL_STEPS.filter((s) => s.key !== "studio")), [several]);

  const [chosenStep, setStep] = useState<StepKey>(initial.step);
  const [direction, setDirection] = useState(1);
  const [locationId, setLocationId] = useState<string | null>(initial.locationId);
  const [servicesNotice, setServicesNotice] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>(initial.serviceIds);
  const [staffChoice, setStaffChoice] = useState<string | null>(initial.staffId);
  const [date, setDate] = useState<string | null>(null);
  const [slot, setSlot] = useState<SlotDto | null>(null);
  const [timeNotice, setTimeNotice] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [details, setDetails] = useState<Details>(EMPTY_DETAILS);
  const [errors, setErrors] = useState<DetailErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [hold, setHold] = useState<HoldDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [payError, setPayError] = useState<PayError | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const location = catalog.locations.find((l) => l.id === locationId) ?? null;
  // Online booking is paused there for every day on offer ("today" is only known in the browser).
  // Someone already holding a slot can still pay for it.
  const today = useIsClient() ? istToday() : null;
  const paused = location?.pause && today && !hold && isFullyPaused(location.pause, today, catalog.bookingWindowDays) ? location.pause : null;
  const step = paused && several ? "studio" : chosenStep;
  // What this studio offers, at its prices. Nothing until one is picked.
  const menu = useMemo(() => (locationId ? menuAt(catalog, locationId, { online: true }) : { categories: [], services: [], staff: [] }), [catalog, locationId]);
  const chosen = useMemo(
    () => selected.flatMap((id) => menu.services.find((s) => s.id === id) ?? []),
    [selected, menu.services],
  );
  const qualified = useMemo(
    () => menu.staff.filter((s) => selected.every((id) => s.serviceIds.includes(id))),
    [selected, menu.staff],
  );
  // A chosen artist who can't do the new service mix falls back to "Any available".
  const staffId = staffChoice && qualified.some((s) => s.id === staffChoice) ? staffChoice : null;
  const artistName = menu.staff.find((s) => s.id === staffId)?.name ?? null;

  // Move focus to the new step's heading (screen readers) and scroll to the top on step change.
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
    const id = outcome ? "confirmation-title" : `step-${step}`;
    const timer = setTimeout(() => document.getElementById(id)?.focus({ preventScroll: true }), 250);
    return () => clearTimeout(timer);
  }, [step, outcome, reduce]);

  const stepIndex = steps.findIndex((s) => s.key === step);

  function go(next: StepKey) {
    setDirection(steps.findIndex((s) => s.key === next) > stepIndex ? 1 : -1);
    setStep(next);
  }

  /** Any change before payment invalidates the hold; the next hold replaces it server-side. */
  function clearFrom(level: "slot" | "hold") {
    if (level === "slot") setSlot(null);
    setHold(null);
    setPayError(null);
  }

  /** Keeps the services the new studio also offers, and says which ones it doesn't. */
  function chooseStudio(id: string) {
    if (id === locationId) return;
    const offered = new Set(menuAt(catalog, id, { online: true }).services.map((s) => s.id));
    const dropped = catalog.services.filter((s) => selected.includes(s.id) && !offered.has(s.id)).map((s) => s.name);
    const name = catalog.locations.find((l) => l.id === id)?.name;
    setServicesNotice(dropped.length > 0 ? `${name} doesn't offer ${dropped.join(", ")}, so we took ${dropped.length > 1 ? "them" : "it"} off your booking.` : null);
    setSelected(selected.filter((s) => offered.has(s)));
    setLocationId(id);
    setDate(null);
    setTimeNotice(null);
    clearFrom("slot");
  }

  function toggleService(id: string) {
    setServicesNotice(null);
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
    clearFrom("slot");
  }

  async function placeHold() {
    const found = validateDetails(details);
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0 || !locationId || !date || !slot) return;

    setBusy(true);
    try {
      const created = await createHold({
        locationId,
        serviceIds: selected,
        staffId,
        date,
        startMinutes: slot.minutes,
        customer: { name: details.name.trim(), phone: details.phone, email: details.email.trim() },
        notes: details.notes.trim(),
      });
      setHold(created);
      setPayError(null);
      go("pay");
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        setTimeNotice(error.message);
        setSlot(null);
        setRefreshKey((k) => k + 1);
        go("time");
      } else if (error instanceof ApiError && error.field?.startsWith("customer.")) {
        const key = error.field.slice("customer.".length) as keyof Details;
        setErrors({ [key]: error.message });
      } else {
        setFormError(error instanceof ApiError ? error.message : "Something went wrong. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function pay() {
    if (!hold) return;
    setBusy(true);
    setPayError(null);
    let paid = false;
    try {
      const start = await startPayment(hold.bookingId);
      if (start.kind === "confirmed") {
        setOutcome("confirmed");
        return;
      }
      const result = await openCheckout({
        keyId: start.keyId,
        orderId: start.orderId,
        amountPaise: start.amountPaise,
        name: site.name,
        description: `Booking ${start.code}`,
        prefill: start.prefill,
      });
      if (result.kind === "dismissed") {
        if (result.lastError) setPayError({ tone: "danger", message: `${result.lastError} No money was taken. You can try again.` });
        return;
      }
      paid = true;
      const verified = await verifyPayment(result);
      if (verified.status === "confirmed" || verified.status === "already_confirmed") setOutcome("confirmed");
      else if (verified.status === "needs_review") setOutcome("needs_review");
      else if (verified.status === "failed") setPayError({ tone: "danger", message: verified.message });
      else setOutcome("processing");
    } catch (error) {
      if (paid) {
        // Money has moved; never tell the customer it failed. The webhook will confirm the booking.
        setOutcome("processing");
      } else if (error instanceof ApiError && error.code === "hold_expired") {
        setPayError({ tone: "warning", message: error.message, action: "pick_time" });
      } else if (error instanceof ApiError && error.status === 503) {
        setPayError({
          tone: "warning",
          message: "Online payments aren't available right now. Your slot is held for a few minutes; please call or WhatsApp the studio to confirm.",
        });
      } else {
        setPayError({
          tone: "danger",
          message: `${error instanceof Error ? error.message : "Couldn't start the payment."} No money was taken.`,
        });
      }
    } finally {
      setBusy(false);
    }
  }

  function backToTime() {
    setTimeNotice(null);
    clearFrom("slot");
    setRefreshKey((k) => k + 1);
    go("time");
  }

  function reset() {
    setSelected([]);
    setStaffChoice(null);
    setDate(null);
    setSlot(null);
    setDetails((d) => ({ ...EMPTY_DETAILS, name: d.name, phone: d.phone, email: d.email }));
    setHold(null);
    setOutcome(null);
    setPayError(null);
    setTimeNotice(null);
    setServicesNotice(null);
    go(steps[0].key);
  }

  const ready: Record<StepKey, boolean> = {
    studio: location !== null && !paused,
    services: chosen.length > 0,
    artist: qualified.length > 0,
    time: slot !== null,
    details: true,
    pay: false,
  };
  const canContinue = ready[step];
  const next = steps.at(stepIndex + 1);
  const onContinue = () => (step === "details" ? placeHold() : canContinue && next && go(next.key));
  const summary = {
    studio: several ? (location?.name ?? null) : undefined,
    services: chosen,
    artistName,
    date: slot ? date : null,
    slotMinutes: slot?.minutes ?? null,
    continueLabel: next?.next ?? null,
    canContinue,
    busy: busy && step === "details",
    onContinue,
  };

  const variants = {
    enter: (dir: number) => (reduce ? { opacity: 0 } : { opacity: 0, x: 12 * dir }),
    center: { opacity: 1, x: 0, transition: { duration: reduce ? 0 : 0.22, ease: "easeOut" as const } },
    exit: (dir: number) => (reduce ? { opacity: 0 } : { opacity: 0, x: -12 * dir, transition: { duration: 0.14 } }),
  };

  if (outcome && hold && location) {
    return (
      <div className="container-page pt-8 pb-16">
        <Confirmation outcome={outcome} hold={hold} location={location} several={several} onBookAnother={reset} />
      </div>
    );
  }

  if (paused && today && location && !several) {
    return (
      <div className="container-page max-w-2xl pt-8 pb-16">
        <h1 className="sr-only">Book an appointment</h1>
        <PausedNotice pause={paused} contact={location.contact} today={today} />
      </div>
    );
  }

  return (
    <div className="container-page pt-6 pb-36 lg:pb-16">
      <BookingProgress labels={steps.map((s) => s.label)} step={stepIndex} onJump={(i) => go(steps[i].key)} />

      <div className="mt-8 lg:grid lg:grid-cols-12 lg:gap-10">
        <div className="min-w-0 lg:col-span-7">
          <AnimatePresence mode="wait" custom={direction} initial={false}>
            <motion.div key={step} custom={direction} variants={variants} initial="enter" animate="center" exit="exit">
              {step === "studio" && (
                <>
                  <StudioStep locations={catalog.locations} locationId={locationId} onSelect={chooseStudio} />
                  {paused && today && location && (
                    <PausedNotice pause={paused} contact={location.contact} studio={location.name} today={today} className="mt-4" />
                  )}
                </>
              )}
              {step === "services" && <ServicesStep menu={menu} notice={servicesNotice} selected={selected} onToggle={toggleService} />}
              {step === "artist" && (
                <ArtistStep
                  qualified={qualified}
                  staffId={staffId}
                  onSelect={(id) => {
                    setStaffChoice(id);
                    clearFrom("slot");
                  }}
                />
              )}
              {step === "time" && location && (
                <TimeStep
                  location={location}
                  studio={several ? location.name : undefined}
                  bookingWindowDays={catalog.bookingWindowDays}
                  fetcher={(params, signal) => fetchAvailability({ ...params, locationId: location.id }, signal)}
                  serviceIds={selected}
                  staffId={staffId}
                  date={date}
                  slotMinutes={slot?.minutes ?? null}
                  refreshKey={refreshKey}
                  notice={timeNotice}
                  onDate={(d) => {
                    setDate(d);
                    clearFrom("slot");
                  }}
                  onPick={(d, s) => {
                    setDate(d);
                    setSlot(s);
                    setTimeNotice(null);
                    clearFrom("hold");
                  }}
                />
              )}
              {step === "details" && (
                <>
                  <DetailsStep
                    details={details}
                    errors={errors}
                    onChange={(patch) => {
                      setDetails((d) => ({ ...d, ...patch }));
                      setErrors((e) => {
                        const next = { ...e };
                        for (const key of Object.keys(patch)) delete next[key as keyof Details];
                        return next;
                      });
                      clearFrom("hold");
                    }}
                  />
                  {formError && (
                    <Alert tone="danger" className="mt-4 max-w-xl">
                      {formError}
                    </Alert>
                  )}
                </>
              )}
              {step === "pay" && hold && (
                <PayStep
                  hold={hold}
                  studio={several ? location?.name : undefined}
                  cancelWindowHours={catalog.cancelWindowHours}
                  busy={busy}
                  error={payError}
                  onPay={pay}
                  onPickTime={backToTime}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="lg:col-span-5">
          <SummaryCard {...summary} />
        </div>
      </div>

      <SummaryBar {...summary} />
    </div>
  );
}
