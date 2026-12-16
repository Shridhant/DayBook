import { ChevronLeft, ExternalLink } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { PageBody, PageHeader } from "@/components/admin/admin-shell";
import { CheckoutForm } from "@/components/admin/checkout-form";
import { Alert } from "@/components/ui/alert";
import { Code } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { tooEarly } from "@/lib/booking-status";
import { formatINR } from "@/lib/money";
import { formatDate, formatTime } from "@/lib/time";
import { requirePageUser } from "@/server/admin/auth";
import { getAdminBooking } from "@/server/admin/bookings";
import { FRONT_DESK } from "@/server/admin/http";
import { getAdminScope } from "@/server/admin/locations";
import { sql } from "@/lib/db";
import { menuAt } from "@/lib/studio-menu";
import { billingSetupProblem, getStudioBilling } from "@/server/billing";
import { getCatalog } from "@/server/catalog";

export const metadata: Metadata = { title: "Check out" };

export default async function CheckoutPage({ params }: PageProps<"/admin/bookings/[id]/checkout">) {
  const user = await requirePageUser(FRONT_DESK);
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const [booking, scope, catalog] = await Promise.all([getAdminBooking(id), getAdminScope(user), getCatalog()]);
  // Another studio's visit looks like a missing one to a login kept to its own.
  if (!booking || !scope.options.some((l) => l.id === booking.location.id)) notFound();
  const settings = await getStudioBilling(sql, booking.location.id);

  const back = `/admin/today?date=${booking.date}&booking=${booking.id}`;
  const blocked = booking.bill
    ? null
    : booking.status !== "confirmed" && booking.status !== "completed"
      ? "Only a confirmed or completed visit can be checked out."
      : booking.status === "confirmed" && tooEarly("complete", new Date(booking.startsAt), new Date())
        ? "You can check a visit out on its day."
        : billingSetupProblem(settings);

  const categories = new Map(catalog.categories.map((c) => [c.id, c.name]));
  const here = menuAt(catalog, booking.location.id);
  const menu = here.services.map((s) => ({ id: s.id, name: s.name, pricePaise: s.pricePaise, category: categories.get(s.categoryId) ?? "" }));
  // Bookable artists, plus this visit's artist if they've since left.
  const artists = here.staff.some((s) => s.id === booking.staffId)
    ? here.staff.map(({ id, name }) => ({ id, name }))
    : [{ id: booking.staffId, name: booking.staffName }, ...here.staff.map(({ id, name }) => ({ id, name }))];

  return (
    <>
      <PageHeader title="Check out" description={`${booking.customer.name} · ${booking.code}`} />
      <PageBody>
        <div className="mx-auto max-w-5xl">
          <Link href={back} className="inline-flex items-center gap-1 text-xs text-muted hover:text-ink">
            <ChevronLeft className="size-3.5" aria-hidden />
            Calendar
          </Link>
          <section className="card mt-3 mb-4 flex flex-wrap items-center gap-x-6 gap-y-1 p-4 text-[13px]">
            <span className="text-[15px] font-semibold">{booking.customer.name}</span>
            <span className="text-muted">
              {formatDate(booking.date)}, {formatTime(booking.startMin)} · with {booking.staffName}
              {scope.several && ` at ${booking.location.name}`}
            </span>
            <Code>{booking.code}</Code>
          </section>

          {booking.bill ? (
            <Alert
              size="app"
              tone="success"
              title={`Already billed: ${booking.bill.number} · ${formatINR(booking.bill.totalPaise)}`}
              action={
                <Button asChild size="sm">
                  <a href={booking.bill.receiptPath} target="_blank" rel="noopener">
                    <ExternalLink /> Open receipt
                  </a>
                </Button>
              }
            >
              To change it, the owner voids the bill from the booking panel, then it can be billed again.
            </Alert>
          ) : blocked ? (
            <Alert
              size="app"
              tone="warning"
              title="Can't check this visit out yet"
              action={
                user.role === "owner" && billingSetupProblem(settings) ? (
                  <Button asChild size="sm">
                    <Link href="/admin/settings">Open settings</Link>
                  </Button>
                ) : undefined
              }
            >
              {blocked}
            </Alert>
          ) : (
            <CheckoutForm
              booking={booking}
              role={user.role === "owner" ? "owner" : "receptionist"}
              gstMode={settings.gstMode}
              pricesIncludeGst={settings.pricesIncludeGst}
              frontDeskMaxDiscountPercent={settings.frontDeskMaxDiscountPercent}
              menu={menu}
              artists={artists}
            />
          )}
        </div>
      </PageBody>
    </>
  );
}
