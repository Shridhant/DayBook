import type { Metadata } from "next";
import { PageBody, PageHeader } from "@/components/admin/admin-shell";
import { ClosuresManager } from "@/components/admin/closures-manager";
import { requirePageUser } from "@/server/admin/auth";
import { getAdminScope } from "@/server/admin/locations";
import { listClosures } from "@/server/admin/settings-admin";

export const metadata: Metadata = { title: "Closures" };

export default async function ClosuresPage() {
  const user = await requirePageUser();
  const closures = await listClosures(user.locationId);
  const { current, options, several } = await getAdminScope(user);
  return (
    <>
      <PageHeader title="Closures" description="Holidays and days the studio is shut. No bookings can be made on these days." />
      <PageBody>
        <ClosuresManager closures={closures} studios={options} current={current.id} several={several} />
      </PageBody>
    </>
  );
}
