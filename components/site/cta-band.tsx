import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Accent, PageSection } from "@/components/ui/page-section";
import { MaskLine, Reveal } from "@/components/ui/reveal";

/** DESIGN.md §11.3 (9): the page's one dark moment. */
export function CtaBand() {
  return (
    <PageSection tone="ink">
      <div className="flex flex-col items-start gap-8 md:flex-row md:items-end md:justify-between">
        <h2 className="max-w-[18ch] text-[clamp(1.75rem,4.5vw,2.75rem)] leading-[1.1] font-semibold tracking-[-0.025em] text-balance">
          <MaskLine>
            Your next set is <Accent>one tap</Accent> away.
          </MaskLine>
        </h2>
        <Reveal delay={0.25}>
          <Button asChild variant="inverse" size="pub-lg" className="group">
            <Link href="/book">
              Book an appointment <ArrowRight aria-hidden className="transition-transform duration-300 ease-site group-hover:translate-x-1" />
            </Link>
          </Button>
        </Reveal>
      </div>
    </PageSection>
  );
}
