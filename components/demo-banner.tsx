import Link from "next/link";
import { DEMO_MODE } from "@/lib/demo";

/**
 * Slim strip on every page in demo mode, so nobody mistakes the demo for a live salon. The root
 * layout renders it above everything; the admin shell hides that copy (globals.css) and renders
 * its own at the top of the content column, so the sticky, full-height sidebar isn't pushed down.
 * Outside the admin it also links to the salon dashboard, so whoever is looking at the demo can
 * see the owner's side too.
 */
export function DemoBanner({ admin = false }: { admin?: boolean }) {
  if (!DEMO_MODE) return null;
  return (
    <div role="note" data-demo-banner className="bg-ink px-4 py-1.5 text-center text-[12px] leading-snug text-surface">
      Demo site with sample data. Payments are in test mode: no real money is charged.
      {!admin && (
        <>
          {" "}
          <Link href="/admin/login" className="font-medium whitespace-nowrap underline underline-offset-2 hover:no-underline">
            Open the salon dashboard →
          </Link>
        </>
      )}
    </div>
  );
}
