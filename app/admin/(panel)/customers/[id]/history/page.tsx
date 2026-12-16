import { ChevronLeft, Inbox } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { PageBody, PageHeader } from "@/components/admin/admin-shell";
import { STATUS_LABEL } from "@/components/admin/booking-ui";
import { BookingCards, BookingsTable } from "@/components/admin/bookings-table";
import { Pager, toQuery } from "@/components/admin/pager";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/calendar";
import { EmptyState } from "@/components/ui/card";
import { Select } from "@/components/ui/menu";
import type { BookingStatus } from "@/lib/booking-status";
import { formatINR } from "@/lib/money";
import { isDateKey, istToday } from "@/lib/time";
import { requirePageUser } from "@/server/admin/auth";
import { listBookings, PAGE_SIZE } from "@/server/admin/bookings";
import { getCustomerContact, listCustomerArtists } from "@/server/admin/customers";
import { getCatalog } from "@/server/catalog";

export const metadata: Metadata = { title: "Booking history" };

const STATUSES: BookingStatus[] = ["completed", "confirmed", "pending", "no_show", "cancelled"];
const SORTS = { newest: "Latest first", oldest: "Earliest first" } as const;
type Sort = keyof typeof SORTS;

function one(value: string | string[] | undefined) {
  return typeof value === "string" ? value : undefined;
}

export default async function CustomerHistoryPage({ params, searchParams }: PageProps<"/admin/customers/[id]/history">) {
  await requirePageUser();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!z.uuid().safeParse(id).success) notFound();

  const status = one(sp.status);
  const staff = one(sp.artist);
  const sort: Sort = one(sp.sort) === "oldest" ? "oldest" : "newest";
  const filters = {
    status: STATUSES.includes(status as BookingStatus) ? (status as BookingStatus) : undefined,
    artist: staff && z.uuid().safeParse(staff).success ? staff : undefined,
    from: isDateKey(one(sp.from)) ? one(sp.from) : undefined,
    to: isDateKey(one(sp.to)) ? one(sp.to) : undefined,
    sort: sort === "newest" ? undefined : sort,
  };
  const page = Math.max(1, Number(one(sp.page)) || 1);

  const [customer, customerArtists, { rows, total, donePaise }, catalog] = await Promise.all([
    getCustomerContact(id),
    listCustomerArtists(id),
    listBookings({
      customerId: id,
      staffId: filters.artist,
      status: filters.status,
      from: filters.from,
      to: filters.to,
      sort: sort === "oldest" ? "oldest" : "latest",
      page,
    }),
    getCatalog(),
  ]);
  if (!customer) notFound();

  const base = `/admin/customers/${id}/history`;
  const filtered = Object.values(filters).some((v) => v !== undefined);
  const thisYear = istToday().slice(0, 4);
  const artists = catalog.staff.map(({ id, name, serviceIds, locationIds }) => ({ id, name, serviceIds, locationIds }));

  return (
    <>
      <PageHeader
        title="Booking history"
        description={customer.name}
        actions={
          <Button asChild variant="primary">
            <Link href={`/admin/bookings/new?customer=${id}`}>Book again</Link>
          </Button>
        }
      />
      <PageBody>
        <div className="mx-auto max-w-6xl">
          <Link href={`/admin/customers/${id}`} className="inline-flex items-center gap-1 text-xs text-muted hover:text-ink">
            <ChevronLeft className="size-3.5" aria-hidden />
            {customer.name}
          </Link>

          <form method="get" className="mt-3 mb-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-[repeat(5,minmax(0,1fr))_auto]">
            <Select
              name="status"
              defaultValue={filters.status ?? ""}
              aria-label="Status"
              options={[{ value: "", label: "All statuses" }, ...STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))]}
            />
            <Select
              name="artist"
              defaultValue={filters.artist ?? ""}
              aria-label="Artist"
              options={[{ value: "", label: "All artists" }, ...customerArtists.map((a) => ({ value: a.id, label: a.name }))]}
            />
            <DateField name="from" defaultValue={filters.from ?? ""} aria-label="From date" placeholder="From date" clearable />
            <DateField name="to" defaultValue={filters.to ?? ""} aria-label="To date" placeholder="To date" clearable />
            <Select name="sort" defaultValue={sort} aria-label="Sort" options={(Object.keys(SORTS) as Sort[]).map((s) => ({ value: s, label: SORTS[s] }))} />
            <div className="flex gap-1.5">
              <Button type="submit" size="md">
                Filter
              </Button>
              {filtered && (
                <Button asChild size="md" variant="ghost">
                  <Link href={base}>Clear</Link>
                </Button>
              )}
            </div>
          </form>

          {total === 0 ? (
            <EmptyState icon={Inbox} title={filtered ? "No bookings match" : "No bookings yet"}>
              {filtered ? "Try another status or artist, or widen the dates." : `${customer.name} hasn't booked yet.`}
            </EmptyState>
          ) : (
            <>
              <p className="mb-2 text-[13px] text-muted">
                <span className="tabular-nums">{total}</span> {total === 1 ? "booking" : "bookings"}
                {filtered && " match"}
                {donePaise > 0 && (
                  <>
                    {" · "}
                    <span className="font-medium text-ink tabular-nums">{formatINR(donePaise)}</span> from visits marked done
                  </>
                )}
              </p>
              <div className="card px-4 py-2 sm:hidden">
                <BookingCards rows={rows} artists={artists} thisYear={thisYear} />
              </div>
              <BookingsTable rows={rows} artists={artists} thisYear={thisYear} hideCustomer className="hidden sm:block" />
              <Pager page={page} pageSize={PAGE_SIZE} total={total} href={(p) => `${base}${toQuery({ ...filters, page: p })}`} />
            </>
          )}
        </div>
      </PageBody>
    </>
  );
}
