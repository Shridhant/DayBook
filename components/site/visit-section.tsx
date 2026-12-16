"use client";

import { CalendarPlus, MapPin, MessageCircle, Navigation, Phone } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Muted, PageSection, SectionHeader } from "@/components/ui/page-section";
import { Reveal } from "@/components/ui/reveal";
import { Tabs } from "@/components/ui/tabs";
import { telLink, whatsappLink } from "@/lib/site";
import { formatTime, istToday, weekdayOf, type Weekday } from "@/lib/time";
import { useIsClient } from "@/lib/use-is-client";
import { cn } from "@/lib/utils";
import type { CatalogLocation } from "@/server/catalog";

// Monday-first, as people read a week.
const WEEK: { day: Weekday; label: string }[] = [
  { day: 1, label: "Monday" },
  { day: 2, label: "Tuesday" },
  { day: 3, label: "Wednesday" },
  { day: 4, label: "Thursday" },
  { day: 5, label: "Friday" },
  { day: 6, label: "Saturday" },
  { day: 0, label: "Sunday" },
];

/**
 * DESIGN.md §11.3 (8): hours (today highlighted), contact buttons, lazy map. With several studios,
 * tabs pick whose details show, and each has its own booking link.
 */
export function VisitSection({ locations }: { locations: CatalogLocation[] }) {
  const several = locations.length > 1;
  const [picked, setPicked] = useState(locations[0]?.id ?? "");
  const location = locations.find((l) => l.id === picked) ?? locations[0];
  const isClient = useIsClient();
  const today = isClient ? weekdayOf(istToday()) : null; // time-dependent, so client only
  if (!location) return null;

  const { address, mapsUrl, phone, whatsapp: number } = location.contact;
  const whatsapp = whatsappLink(`Hi! I'd like to know more about booking${several ? ` at ${location.name}` : ""}.`, number);
  const tel = telLink(phone);

  return (
    <PageSection id="visit" className="scroll-mt-16">
      <SectionHeader
        eyebrow="Visit"
        title={
          several ? (
            <>
              Find your studio, <Muted>or call ahead.</Muted>
            </>
          ) : (
            <>
              Come say hi, <Muted>or call ahead.</Muted>
            </>
          )
        }
      />
      {several && (
        <Tabs
          label="Studios"
          size="public"
          className="mb-8"
          items={locations.map((l) => ({ value: l.id, label: l.name }))}
          value={location.id}
          onValueChange={setPicked}
        />
      )}
      {/* With a map: hours and contact on the left, map on the right. Without one, the hours span
          the panel (one row of days on laptops) instead of leaving the right half empty. */}
      <div className={cn("grid gap-10", address && "lg:grid-cols-2")} role={several ? "tabpanel" : undefined}>
        <Reveal>
          {address && (
            <p className="flex items-start gap-3 text-[17px]">
              <MapPin aria-hidden className="mt-1 size-5 shrink-0 text-accent-hover" />
              {address}
            </p>
          )}

          <OpeningHours openingHours={location.openingHours} today={today} across={!address} className={cn(address && "mt-6")} />

          {(several || whatsapp || tel || mapsUrl) && (
            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              {several && (
                <Button asChild variant="primary" size="pub-md">
                  <Link href={`/book?studio=${location.slug}`}>
                    <CalendarPlus /> Book at {location.name}
                  </Link>
                </Button>
              )}
              {whatsapp && (
                <Button asChild variant={several ? undefined : "primary"} size="pub-md">
                  <a href={whatsapp} target="_blank" rel="noopener noreferrer">
                    <MessageCircle /> WhatsApp us
                  </a>
                </Button>
              )}
              {mapsUrl && (
                <Button asChild size="pub-md">
                  <a href={mapsUrl} target="_blank" rel="noopener noreferrer">
                    <Navigation /> Get directions
                  </a>
                </Button>
              )}
              {tel && (
                <Button asChild size="pub-md">
                  <a href={tel}>
                    <Phone /> Call
                  </a>
                </Button>
              )}
            </div>
          )}
        </Reveal>

        {address && (
          <Reveal delay={0.15} className="lg:h-full">
            <LazyMap key={location.id} address={address} />
          </Reveal>
        )}
      </div>
    </PageSection>
  );
}

/**
 * Opening hours, today highlighted. A list with row lines on phones (and beside the map); with
 * `across`, one tile per day in a single row from lg, so the week reads left to right.
 */
function OpeningHours({
  openingHours,
  today,
  across,
  className,
}: {
  openingHours: CatalogLocation["openingHours"];
  today: Weekday | null;
  across: boolean;
  className?: string;
}) {
  return (
    <div className={className}>
      <h3 className="sr-only">Opening hours (India time)</h3>
      <dl className={cn("divide-y divide-line border-y border-line text-[15px]", across && "lg:grid lg:grid-cols-7 lg:gap-2 lg:divide-y-0 lg:border-0")}>
        {WEEK.map(({ day, label }) => {
          const hours = openingHours[day];
          const isToday = day === today;
          return (
            <div
              key={day}
              className={cn(
                "flex items-center justify-between gap-4 px-3 py-3",
                isToday && "rounded-lg bg-accent-soft",
                across && "lg:flex-col lg:items-start lg:justify-start lg:gap-1.5 lg:rounded-xl lg:border lg:border-line lg:p-4",
                across && isToday && "lg:border-accent-soft",
              )}
            >
              <dt className={cn("flex items-center gap-2", isToday && "font-medium")}>
                {label}
                {isToday && <TodayBadge className={cn(across && "lg:hidden")} />}
              </dt>
              <dd className={cn("text-right tabular-nums", across && "lg:text-left", !hours && "text-muted")}>
                {hours ? (
                  <>
                    {formatTime(hours.opens)}
                    {/* Tiles stack the times: "11:00 am" over "to 8:00 pm". */}
                    <span className={cn(across && "hidden")}> – </span>
                    {across && (
                      <>
                        <span className="lg:hidden"> – </span>
                        <span className="hidden text-muted lg:inline"> to</span>
                        <br className="hidden lg:block" />
                      </>
                    )}
                    {formatTime(hours.closes)}
                  </>
                ) : (
                  "Closed"
                )}
              </dd>
              {/* In a tile the badge sits under the hours, so every day's times line up. */}
              {isToday && across && <TodayBadge className="mt-1 hidden lg:inline-flex" />}
            </div>
          );
        })}
      </dl>
    </div>
  );
}

function TodayBadge({ className }: { className?: string }) {
  return <span className={cn("inline-flex rounded-full bg-accent px-2 py-0.5 text-[12px] font-medium text-white", className)}>Today</span>;
}

/** Loads Google Maps only when the map scrolls near the viewport (DESIGN.md §11.7). */
function LazyMap({ address }: { address: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [load, setLoad] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setLoad(true);
          observer.disconnect();
        }
      },
      { rootMargin: "300px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={ref} className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-hover md:aspect-[16/9] lg:aspect-auto lg:h-full lg:min-h-80">
      {load && (
        <iframe
          title={`Map showing ${address}`}
          src={`https://www.google.com/maps?q=${encodeURIComponent(address)}&output=embed`}
          className="absolute inset-0 h-full w-full border-0"
          loading="lazy"
          referrerPolicy="no-referrer-when-downgrade"
        />
      )}
    </div>
  );
}
