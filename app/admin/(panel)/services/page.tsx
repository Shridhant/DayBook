import type { Metadata } from "next";
import { PageBody, PageHeader } from "@/components/admin/admin-shell";
import { ServicesManager } from "@/components/admin/services-manager";
import { requirePageUser } from "@/server/admin/auth";
import { OWNER_ONLY } from "@/server/admin/http";
import { listLocations } from "@/server/admin/locations";
import { listServicesAdmin } from "@/server/admin/services-admin";
import { listStaffAdmin } from "@/server/admin/staff-admin";

export const metadata: Metadata = { title: "Services & prices" };

export default async function ServicesPage() {
  await requirePageUser(OWNER_ONLY);
  const [{ categories, services }, staff, studios] = await Promise.all([listServicesAdmin(), listStaffAdmin(), listLocations()]);
  return (
    <>
      <PageHeader title="Services & prices" description="Changes show on the website immediately. Existing bookings keep their price." />
      <PageBody>
        <ServicesManager categories={categories} services={services} staff={staff.filter((s) => s.active)} studios={studios.length > 1 ? studios.map(({ id, name, active }) => ({ id, name, active })) : []} />
      </PageBody>
    </>
  );
}
