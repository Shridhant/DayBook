import { ChevronRight, Contact } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageBody, PageHeader } from "@/components/admin/admin-shell";
import { Pager, toQuery } from "@/components/admin/pager";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/menu";
import { formatINR } from "@/lib/money";
import { formatIndianMobile } from "@/lib/phone";
import { formatDate, istToday, type DateKey } from "@/lib/time";
import { requirePageUser } from "@/server/admin/auth";
import { CUSTOMER_SORTS, CUSTOMERS_PAGE_SIZE, listCustomers, type CustomerSort } from "@/server/admin/customers";

export const metadata: Metadata = { title: "Customers" };

const SORT_LABEL: Record<CustomerSort, string> = {
  recent: "Recently booked",
  visits: "Most visits",
  spent: "Most spent",
  name: "Name A–Z",
};

function one(value: string | string[] | undefined) {
  return typeof value === "string" ? value : undefined;
}

export default async function CustomersPage({ searchParams }: PageProps<"/admin/customers">) {
  await requirePageUser();
  const sp = await searchParams;
  const sortParam = one(sp.sort);
  const filters = {
    q: one(sp.q)?.trim().slice(0, 80) || undefined,
    sort: CUSTOMER_SORTS.includes(sortParam as CustomerSort) ? (sortParam as CustomerSort) : undefined,
  };
  const page = Math.max(1, Number(one(sp.page)) || 1);
  const { rows, total } = await listCustomers({ ...filters, page });

  const today = istToday();
  const dateLabel = (date: DateKey) => (date === today ? "Today" : formatDate(date, { year: !date.startsWith(today.slice(0, 4)) }));

  return (
    <>
      <PageHeader
        title="Customers"
        description={`${total} customer${total === 1 ? "" : "s"}${filters.q ? " found" : ""}`}
        actions={
          <Button asChild variant="primary">
            <Link href="/admin/bookings/new">New booking</Link>
          </Button>
        }
      />
      <PageBody>
        <form method="get" className="mb-4 grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto] lg:max-w-3xl">
          <Input name="q" defaultValue={filters.q} placeholder="Name or phone" aria-label="Search customers" type="search" />
          <Select
            name="sort"
            defaultValue={filters.sort ?? "recent"}
            aria-label="Sort"
            options={CUSTOMER_SORTS.map((s) => ({ value: s, label: SORT_LABEL[s] }))}
          />
          <div className="flex gap-1.5">
            <Button type="submit" size="md">
              Search
            </Button>
            {(filters.q || filters.sort) && (
              <Button asChild size="md" variant="ghost">
                <Link href="/admin/customers">Clear</Link>
              </Button>
            )}
          </div>
        </form>

        {rows.length === 0 ? (
          <EmptyState icon={Contact} title={filters.q ? "No customers match" : "No customers yet"}>
            {filters.q ? "Try part of their name, or 4 or more digits of their phone." : "Everyone who books, online or at the desk, appears here."}
          </EmptyState>
        ) : (
          <div className="card overflow-hidden">
            <div className="hidden h-9 grid-cols-[minmax(0,2fr)_repeat(4,minmax(0,1fr))_1rem] items-center gap-x-4 border-b border-line px-3 text-xs font-medium whitespace-nowrap text-muted md:grid">
              <span>Customer</span>
              <span className="text-right">Visits</span>
              <span className="text-right">Spent</span>
              <span>Last visit</span>
              <span>Next booking</span>
              <span aria-hidden />
            </div>
            <ul className="divide-y divide-line">
              {rows.map((c) => (
                <li key={c.id}>
                  <Link
                    href={`/admin/customers/${c.id}`}
                    className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 px-4 py-3 text-[13px] outline-none transition-colors hover:bg-canvas/60 focus-visible:bg-canvas md:grid-cols-[minmax(0,2fr)_repeat(4,minmax(0,1fr))_1rem] md:px-3 md:py-2.5"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <Avatar name={c.name} size="md" />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{c.name}</span>
                        <span className="block text-[12px] text-muted tabular-nums">{formatIndianMobile(c.phone)}</span>
                      </span>
                    </span>
                    {/* Phones: visits and the most useful date on the right. */}
                    <span className="text-right text-[12px] text-muted md:hidden">
                      <span className="block font-medium text-ink tabular-nums">
                        {c.visits} {c.visits === 1 ? "visit" : "visits"}
                      </span>
                      {c.next ? `Next ${dateLabel(c.next)}` : c.lastVisit ? `Last ${dateLabel(c.lastVisit)}` : "No visits yet"}
                    </span>
                    <span className="hidden text-right tabular-nums md:block">{c.visits}</span>
                    <span className="hidden text-right tabular-nums md:block">{formatINR(c.spentPaise)}</span>
                    <span className="hidden text-muted md:block">{c.lastVisit ? dateLabel(c.lastVisit) : "—"}</span>
                    <span className="hidden md:block">{c.next ? dateLabel(c.next) : <span className="text-muted">—</span>}</span>
                    <ChevronRight
                      aria-hidden
                      className="hidden size-4 text-muted transition-transform duration-300 ease-site group-hover:translate-x-1 md:block"
                    />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}

        <Pager page={page} pageSize={CUSTOMERS_PAGE_SIZE} total={total} href={(p) => `/admin/customers${toQuery({ ...filters, page: p })}`} />
      </PageBody>
    </>
  );
}
