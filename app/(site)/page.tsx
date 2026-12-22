import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { CtaBand } from "@/components/site/cta-band";
import { Hero } from "@/components/site/hero";
import { LiveSeats } from "@/components/site/live-seats";
import { PortfolioSection } from "@/components/site/portfolio-section";
import { ReelsCarousel } from "@/components/site/reels";
import { ServicesSection } from "@/components/site/services-section";
import { StickyCta } from "@/components/site/sticky-cta";
import { TeamSection } from "@/components/site/team-section";
import { TestimonialsSection } from "@/components/site/testimonials-section";
import { VisitSection } from "@/components/site/visit-section";
import { Muted, PageSection, SectionHeader } from "@/components/ui/page-section";
import { Reveal } from "@/components/ui/reveal";
import { site } from "@/lib/site";
import { minutesToTime } from "@/lib/time";
import { getCatalog, type Catalog } from "@/server/catalog";
import { getInstagramPosts, getPortfolio, getTestimonials } from "@/server/content";
import { getPublicSeats, SEATS_ON } from "@/server/seats";

export const metadata: Metadata = {
  title: { absolute: `${site.name} — ${site.tagline}` },
  description: "Gel, extensions and hand-painted nail art. See our work, meet the artists and book online in under a minute.",
};

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** schema.org NailSalon for Google, one per studio. Only facts we actually have are included. */
function jsonLd({ locations }: Catalog) {
  const several = locations.length > 1;
  return locations.map((l) => ({
    "@context": "https://schema.org",
    "@type": "NailSalon",
    name: several ? `${site.name}, ${l.name}` : site.name,
    ...(l.contact.phone && { telephone: l.contact.phone }),
    ...(l.contact.address && { address: l.contact.address }),
    ...(site.instagramUrl && { sameAs: [site.instagramUrl] }),
    openingHoursSpecification: Object.entries(l.openingHours).map(([day, hours]) => ({
      "@type": "OpeningHoursSpecification",
      dayOfWeek: DAY_NAMES[Number(day)],
      opens: minutesToTime(hours.opens),
      closes: minutesToTime(hours.closes),
    })),
    // The rating is the salon's, so it can't be pinned on one of several studios.
    ...(!several &&
      site.googleRating !== null &&
      site.googleReviewCount !== null && {
        aggregateRating: { "@type": "AggregateRating", ratingValue: site.googleRating, reviewCount: site.googleReviewCount },
      }),
  }));
}

/** Which seats are free right now; the rest of the page stays prerendered around it. */
async function LiveSeatsSection() {
  await connection();
  const seats = await getPublicSeats();
  return seats.studios.length > 0 ? <LiveSeats initial={seats} variant="section" /> : null;
}

export default async function HomePage() {
  const [catalog, portfolio, posts, testimonials] = await Promise.all([
    getCatalog(),
    getPortfolio(),
    getInstagramPosts(),
    getTestimonials(),
  ]);

  const featured = portfolio.find((p) => p.featured) ?? portfolio[0];
  const heroImage = site.heroImage ?? (featured && { src: featured.imagePath, alt: featured.alt });
  const reels = posts.filter((p) => p.placement !== "reviews");
  const reviewReels = posts.filter((p) => p.placement === "reviews");

  return (
    <main>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd(catalog)).replace(/</g, "\\u003c") }} />
      <Hero image={heroImage} staff={catalog.team} categories={catalog.categories} />
      <ServicesSection catalog={catalog} />
      {SEATS_ON && (
        <Suspense fallback={null}>
          <LiveSeatsSection />
        </Suspense>
      )}
      <PortfolioSection items={portfolio} categories={catalog.categories} />
      {reels.length > 0 && (
        <PageSection>
          <SectionHeader
            eyebrow="Instagram"
            title={
              <>
                Fresh from <Muted>the studio.</Muted>
              </>
            }
            lead="Tap a reel to watch it here."
          />
          <Reveal>
            <ReelsCarousel posts={reels} instagramUrl={site.instagramUrl} />
          </Reveal>
        </PageSection>
      )}
      <TeamSection staff={catalog.team} />
      <TestimonialsSection testimonials={testimonials} reviewReels={reviewReels} />
      <VisitSection locations={catalog.locations} />
      <CtaBand />
      <StickyCta />
    </main>
  );
}
