import type { Metadata } from "next";
import { PageBody, PageHeader } from "@/components/admin/admin-shell";
import { NewBookingForm } from "@/components/admin/new-booking-form";
import { z } from "zod";
import { isDateKey, istToday } from "@/lib/time";
import { requirePageUser } from "@/server/admin/auth";
import { getCustomerContact } from "@/server/admin/customers";
import { getCatalog } from "@/server/catalog";

export const metadata: Metadata = { title: "New booking" };

export default async function NewBookingPage({ searchParams }: PageProps<"/admin/bookings/new">) {
  await requirePageUser();
  const { date, customer } = await searchParams;
  const customerId = typeof customer === "string" && z.uuid().safeParse(customer).success ? customer : null;
  const [catalog, contact] = await Promise.all([getCatalog(), customerId ? getCustomerContact(customerId) : null]);
  return (
    <>
      <PageHeader title="New booking" description={contact ? `For ${contact.name}` : "Walk-in or phone booking"} />
      <PageBody>
        <NewBookingForm
          catalog={catalog}
          initialDate={typeof date === "string" && isDateKey(date) ? date : istToday()}
          initialCustomer={contact ?? undefined}
        />
      </PageBody>
    </>
  );
}
