import Image from "next/image";
import Link from "next/link";
import { Muted, PageSection, SectionHeader } from "@/components/ui/page-section";
import { RevealImage, Stagger, StaggerItem } from "@/components/ui/reveal";
import type { CatalogTeamMember } from "@/server/catalog";

function initials(name: string) {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0])
    .join("");
}

/**
 * DESIGN.md §11.3 (6): artist cards. Bookable artists link to booking with them preselected;
 * artists shown but not bookable (e.g. the owner) are plain cards.
 */
export function TeamSection({ staff }: { staff: CatalogTeamMember[] }) {
  if (staff.length === 0) return null;
  return (
    <PageSection id="team" className="scroll-mt-16">
      <SectionHeader
        eyebrow="Team"
        title={
          <>
            Meet the artists <Muted>behind every set.</Muted>
          </>
        }
        lead="Book your favourite, or let us match you with whoever is free first."
      />
      <Stagger className="grid grid-cols-2 gap-4 md:gap-6 lg:grid-cols-4">
        {staff.map((s) => (
          <StaggerItem key={s.id}>
            {s.bookable ? (
              <Link
                href={`/book?staff=${s.slug}`}
                className="group block rounded-2xl outline-none focus-visible:ring-3 focus-visible:ring-brand/40"
                aria-label={`Book with ${s.name}`}
              >
                <ArtistCard artist={s} />
                <p className="mt-1 text-[14px] font-medium text-accent-hover [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:transition-opacity [@media(hover:hover)]:duration-300 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-visible:opacity-100">
                  Book with {s.name.split(" ")[0]}{" "}
                  <span aria-hidden className="inline-block transition-transform duration-300 ease-site group-hover:translate-x-1">
                    →
                  </span>
                </p>
              </Link>
            ) : (
              <ArtistCard artist={s} />
            )}
          </StaggerItem>
        ))}
      </Stagger>
    </PageSection>
  );
}

function ArtistCard({ artist }: { artist: CatalogTeamMember }) {
  return (
    <>
      <div className="relative aspect-[4/5] overflow-hidden rounded-[20px] bg-hover">
        {artist.photoPath ? (
          <RevealImage className="absolute inset-0">
            <Image
              src={artist.photoPath}
              alt={artist.name}
              fill
              sizes="(min-width: 1024px) 25vw, 50vw"
              className="object-cover transition-transform duration-700 ease-site group-hover:scale-[1.07]"
            />
          </RevealImage>
        ) : (
          <span
            aria-hidden
            className="absolute inset-0 flex items-center justify-center bg-[radial-gradient(circle_at_30%_25%,var(--accent-soft),var(--hover)_75%)] text-[40px] font-semibold tracking-[-0.03em] text-accent-hover/70"
          >
            {initials(artist.name)}
          </span>
        )}
      </div>
      <h3 className="mt-3 text-[18px] font-semibold tracking-[-0.01em]">{artist.name}</h3>
      {artist.specialties && <p className="text-[14px] text-muted">{artist.specialties}</p>}
    </>
  );
}
