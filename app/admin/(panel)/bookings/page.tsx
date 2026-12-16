import type { Metadata } from "next";
import Link from "next/link";
import { PageBody, PageHeader } from "@/components/admin/admin-shell";
import { BookingsTable } from "@/components/admin/bookings-table";
import { StudioFilter } from "@/components/admin/location-switcher";
import { Pager, toQuery } from "@/components/admin/pager";
import { DateField } from "@/components/ui/calendar";
import { STATUS_LABEL } from "@/components/admin/booking-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/menu";
import type { BookingStatus } from "@/lib/booking-status";
import { isDateKey } from "@/lib/time";
import { cn } from "@/lib/utils";
import { requirePageUser } from "@/server/admin/auth";
import { BOOKING_SORTS, listBookings, PAGE_SIZE, type BookingFilters, type BookingSort } from "@/server/admin/bookings";
import { getAdminScope, pickLocation } from "@/server/admin/locations";
import { getCatalog } from "@/server/catalog";

export const metadata: Metadata = { title: "Bookings" };

const STATUSES: BookingStatus[] = ["pending", "confirmed", "completed", "no_show", "cancelled"];

const SORT_LABEL: Record<BookingSort, string> = {
  upcoming: "Upcoming first",
  newest: "Newest booked",
  latest: "All, latest date",
  oldest: "All, earliest date",
};

function one(value: string | string[] | undefined) {
  return typeof value === "string" ? value : undefined;
}

export default async function BookingsPage({ searchParams }: PageProps<"/admin/bookings">) {
  const user = await requirePageUser();
  const sp = await searchParams;
  const scope = await getAdminScope(user);
  const studio = pickLocation(scope, one(sp.studio));
  const status = one(sp.status);
  const q = one(sp.q)?.slice(0, 80);
  const sort = one(sp.sort);
  const filters: BookingFilters = {
    q,
    locationId: studio ?? undefined,
    // A search looks across all dates unless a sort is picked.
    sort: BOOKING_SORTS.includes(sort as BookingSort) ? (sort as BookingSort) : q ? "newest" : "upcoming",
    status: status === "active" || STATUSES.includes(status as BookingStatus) ? (status as BookingFilters["status"]) : undefined,
    from: isDateKey(one(sp.from)) ? one(sp.from) : undefined,
    to: isDateKey(one(sp.to)) ? one(sp.to) : undefined,
    page: Math.max(1, Number(one(sp.page)) || 1),
  };
  const [{ rows, total }, catalog] = await Promise.all([listBookings(filters), getCatalog()]);
  const artists = catalog.staff.map(({ id, name, serviceIds, locationIds }) => ({ id, name, serviceIds, locationIds }));
  const pageHref = (page: number) => `/admin/bookings${toQuery({ ...filters, locationId: undefined, studio: studio ?? undefined, page })}`;

  return (
    <>
      <PageHeader
        title="Bookings"
        description={`${total} booking${total === 1 ? "" : "s"}`}
        actions={
          <Button asChild variant="primary">
            <Link href="/admin/bookings/new">New booking</Link>
          </Button>
        }
      />
      <PageBody>
        <form
          method="get"
          className={cn(
            "mb-4 grid gap-2 sm:grid-cols-2",
            scope.options.length > 1
              ? "lg:grid-cols-3 xl:grid-cols-[minmax(0,2fr)_repeat(5,minmax(0,1fr))_auto]"
              : "lg:grid-cols-[minmax(0,2fr)_repeat(4,minmax(0,1fr))_auto]",
          )}
        >
          <Input name="q" defaultValue={filters.q} placeholder="Name, phone or booking code" aria-label="Search" type="search" />
          <StudioFilter value={studio} />
          <Select
            name="status"
            defaultValue={filters.status ?? ""}
            aria-label="Status"
            options={[
              { value: "", label: "All statuses" },
              { value: "active", label: "Upcoming", hint: "Confirmed + awaiting payment" },
              ...STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] })),
            ]}
          />
          <Select name="sort" defaultValue={filters.sort} aria-label="Sort" options={BOOKING_SORTS.map((s) => ({ value: s, label: SORT_LABEL[s] }))} />
          <DateField name="from" defaultValue={filters.from ?? ""} aria-label="From date" placeholder="From date" clearable />
          <DateField name="to" defaultValue={filters.to ?? ""} aria-label="To date" placeholder="To date" clearable />
          <div className="flex gap-1.5">
            <Button type="submit" size="md">
              Filter
            </Button>
            <Button asChild size="md" variant="ghost">
              <Link href="/admin/bookings">Clear</Link>
            </Button>
          </div>
        </form>

        <BookingsTable rows={rows} artists={artists} />

        <Pager page={filters.page ?? 1} pageSize={PAGE_SIZE} total={total} href={pageHref} />
      </PageBody>
    </>
  );
}
