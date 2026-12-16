"use client";

import Image from "next/image";
import { Alert } from "@/components/ui/alert";
import { OptionCard } from "@/components/ui/choice";
import { Eyebrow } from "@/components/ui/page-section";
import { formatINR } from "@/lib/money";
import { formatDuration } from "@/lib/time";
import type { Catalog } from "@/server/catalog";
import { StepHeading } from "./step-heading";

export function ServicesStep({
  menu,
  notice,
  selected,
  onToggle,
}: {
  /** What can be booked, with the chosen studio's prices (lib/studio-menu.ts). */
  menu: Pick<Catalog, "categories" | "services">;
  notice: string | null;
  selected: string[];
  onToggle: (serviceId: string) => void;
}) {
  return (
    <section aria-labelledby="step-services">
      <StepHeading id="step-services" title="What would you like?" hint="Pick one or more. Your artist does them back to back." />
      {notice && (
        <Alert tone="warning" className="mt-6">
          {notice}
        </Alert>
      )}
      {menu.services.length === 0 && (
        <Alert tone="warning" className="mt-6">
          There&apos;s nothing to book here right now. Please try again later, or pick another studio.
        </Alert>
      )}
      <div className="mt-6 space-y-8">
        {menu.categories.map((category) => {
          const services = menu.services.filter((s) => s.categoryId === category.id);
          return (
            <div key={category.id}>
              <Eyebrow>{category.name}</Eyebrow>
              <div className="mt-3 space-y-2">
                {services.map((s) => (
                  <OptionCard key={s.id} selected={selected.includes(s.id)} onClick={() => onToggle(s.id)}>
                    {s.imagePath && (
                      <span className="relative size-16 shrink-0 self-start overflow-hidden rounded-xl bg-canvas">
                        <Image src={s.imagePath} alt="" fill sizes="64px" className="object-cover" />
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-[16px] font-medium">{s.name}</p>
                      {s.description && <p className="mt-0.5 text-[14px] text-muted">{s.description}</p>}
                      <p className="mt-1 text-[14px] text-muted">{formatDuration(s.durationMin)}</p>
                    </div>
                    <span className="shrink-0 text-right font-semibold tabular-nums">
                      {s.priceIsFrom && <span className="block text-[12px] font-normal text-muted">from</span>}
                      {formatINR(s.pricePaise)}
                    </span>
                  </OptionCard>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
