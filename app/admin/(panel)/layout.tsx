import { Suspense } from "react";
import { AdminShell } from "@/components/admin/admin-shell";
import { DemoBanner } from "@/components/demo-banner";
import { Skeleton } from "@/components/ui/skeleton";
import { site } from "@/lib/site";
import { requirePageUser } from "@/server/admin/auth";
import { getAdminScope } from "@/server/admin/locations";

/**
 * Signed-in admin area. The session read happens inside <Suspense> (Next 16 Cache Components):
 * the skeleton shows instantly, then the gate verifies the user and streams the real page.
 */
export default function PanelLayout({ children }: LayoutProps<"/admin">) {
  return (
    <Suspense fallback={<ShellSkeleton />}>
      <AdminGate>{children}</AdminGate>
    </Suspense>
  );
}

async function AdminGate({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser();
  return (
    <AdminShell user={{ name: user.name, email: user.email, role: user.role }} brand={site.name} scope={await getAdminScope(user)}>
      {children}
    </AdminShell>
  );
}

function ShellSkeleton() {
  return (
    <div data-admin-shell className="min-h-dvh lg:flex" aria-busy="true" aria-label="Loading">
      {/* Same widths as the real sidebar (expanded or rail), so nothing shifts when it loads. */}
      <div className="sticky top-0 hidden h-dvh w-[232px] shrink-0 overflow-hidden border-r border-line bg-canvas p-3 sidebar-collapsed:w-[60px] lg:block">
        <Skeleton className="h-7 w-28 sidebar-collapsed:w-7" />
        <div className="mt-6 space-y-2">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-8" />
          ))}
        </div>
      </div>
      <div className="min-w-0 flex-1">
        <DemoBanner admin />
        <div className="p-6">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="mt-6 h-64 rounded-xl" />
        </div>
      </div>
    </div>
  );
}
