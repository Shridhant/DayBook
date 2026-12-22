import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { CtaBand } from "@/components/site/cta-band";
import { LiveSeats } from "@/components/site/live-seats";
import { PageSection } from "@/components/ui/page-section";
import { Skeleton } from "@/components/ui/skeleton";
import { site } from "@/lib/site";
import { getPublicSeats, SEATS_ON } from "@/server/seats";

export const metadata: Metadata = {
  title: "Live seats",
  description: `Which seats are free right now at ${site.name}, updated live by the front desk.`,
};

/** /live — every seat the front desk shows on the website, as it is right now (AGENTS.md §7 "Seats"). */
export default function LivePage() {
  if (!SEATS_ON) notFound();
  return (
    <main>
      <Suspense fallback={<LiveSkeleton />}>
        <Live />
      </Suspense>
      <CtaBand />
    </main>
  );
}

async function Live() {
  // Live by definition: rendered per request, never from the build.
  await connection();
  return <LiveSeats initial={await getPublicSeats()} variant="page" />;
}

function LiveSkeleton() {
  return (
    <PageSection aria-busy>
      <Skeleton className="h-5 w-16" />
      <Skeleton className="mt-4 h-10 w-full max-w-md" />
      <div className="mt-10 grid gap-3 lg:grid-cols-2">
        <Skeleton className="h-64 rounded-[20px]" />
        <Skeleton className="h-64 rounded-[20px]" />
      </div>
    </PageSection>
  );
}
