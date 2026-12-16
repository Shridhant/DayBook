import type { Metadata } from "next";
import { PageBody, PageHeader } from "@/components/admin/admin-shell";
import { NewBookingForm } from "@/components/admin/new-booking-form";
import { z } from "zod";
import { menuAt } from "@/lib/studio-menu";
import { isDateKey, istToday } from "@/lib/time";
import { requirePageUser } from "@/server/admin/auth";
import { getAdminScope } from "@/server/admin/locations";
import { getCustomerContact } from "@/server/admin/customers";
import { getCatalog } from "@/server/catalog";

export const metadata: Metadata = { title: "New booking" };

export default async function NewBookingPage({ searchParams }: PageProps<"/admin/bookings/new">) {
  const user = await requirePageUser();
  const { current, several } = await getAdminScope(user);
  const { date, customer } = await searchParams;
  const customerId = typeof customer === "string" && z.uuid().safeParse(customer).success ? customer : null;
  const [catalog, contact] = await Promise.all([getCatalog(), customerId ? getCustomerContact(customerId) : null]);
  return (
    <>
      <PageHeader title="New booking" description={[contact ? `For ${contact.name}` : "Walk-in or phone booking", several && current.name].filter(Boolean).join(" · ")} />
      <PageBody>
        <NewBookingForm
          // A studio has its own prices and artists, so switching starts the form again.
          key={current.id}
          studio={current}
          showStudio={several}
          menu={menuAt(catalog, current.id)}
          initialDate={typeof date === "string" && isDateKey(date) ? date : istToday()}
          initialCustomer={contact ?? undefined}
        />
      </PageBody>
    </>
  );
}
