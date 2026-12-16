import { Download, ReceiptText } from "lucide-react";
import Link from "next/link";
import { StudioFilter } from "@/components/admin/location-switcher";
import { Pager, toQuery } from "@/components/admin/pager";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/calendar";
import { EmptyState } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/menu";
import { PAYMENT_LABEL } from "@/lib/billing";
import { BILL_METHOD_FILTERS, type BillFilters } from "@/lib/drawer";
import { formatINR } from "@/lib/money";
import { cn } from "@/lib/utils";
import { BILLS_PAGE_SIZE, type BillRow, type BillTotals } from "@/server/money";
import { BillsTable } from "./day-view";

/** Owner: every bill, filtered by date, status, payment method or a search, with a CSV export. */
export function BillsView({ several, filters, page, rows, total, totals }: { several: boolean; filters: BillFilters; page: number; rows: BillRow[]; total: number; totals: BillTotals }) {
  const query = { from: filters.from, to: filters.to, studio: filters.locationId ?? undefined, status: filters.status ?? undefined, method: filters.method ?? undefined, q: filters.q ?? undefined };
  return (
    <div className="space-y-3">
      <form method="get" className={cn("grid gap-2 sm:grid-cols-2", several ? "lg:grid-cols-3 xl:grid-cols-[repeat(6,minmax(0,1fr))_auto]" : "lg:grid-cols-[repeat(5,minmax(0,1fr))_auto]")} data-print-hide>
        <input type="hidden" name="tab" value="bills" />
        <DateField name="from" defaultValue={filters.from} aria-label="From date" />
        <DateField name="to" defaultValue={filters.to} aria-label="To date" />
        <StudioFilter value={filters.locationId} />
        <Select
          name="status"
          defaultValue={filters.status ?? ""}
          aria-label="Status"
          options={[
            { value: "", label: "Closed and void" },
            { value: "closed", label: "Closed only" },
            { value: "void", label: "Void only" },
          ]}
        />
        <Select
          name="method"
          defaultValue={filters.method ?? ""}
          aria-label="Paid by"
          options={[{ value: "", label: "Any payment" }, ...BILL_METHOD_FILTERS.map((m) => ({ value: m, label: PAYMENT_LABEL[m] }))]}
        />
        <Input name="q" type="search" defaultValue={filters.q ?? ""} placeholder="Bill number, name, phone" aria-label="Search bills" />
        <div className="flex gap-1.5">
          <Button type="submit" size="md">
            Filter
          </Button>
          <Button asChild size="md" variant="ghost">
            <a href={`/api/admin/money/bills${toQuery(query)}`} download>
              <Download /> CSV
            </a>
          </Button>
        </div>
      </form>

      {total === 0 ? (
        <EmptyState icon={ReceiptText} title="No bills match">
          Try other dates or clear the search.
        </EmptyState>
      ) : (
        <>
          <p className="text-[13px] text-muted">
            <span className="tabular-nums">{totals.bills}</span> bill{totals.bills === 1 ? "" : "s"}
            {totals.voided > 0 && <> · {totals.voided} void</>} · <span className="font-medium text-ink tabular-nums">{formatINR(totals.totalPaise)}</span> billed
            {totals.gstPaise > 0 && <> · {formatINR(totals.gstPaise)} GST</>}
            {totals.tipsPaise > 0 && <> · {formatINR(totals.tipsPaise)} tips</>}
          </p>
          <BillsTable rows={rows} showStudio={several} />
          <Pager page={page} pageSize={BILLS_PAGE_SIZE} total={total} href={(p) => `/admin/money${toQuery({ tab: "bills", ...query, page: p })}`} />
        </>
      )}
      <p className="text-xs text-muted">
        Void bills keep their number and aren&apos;t counted in totals. To fix a bill, void it from its booking and check the visit out again.{" "}
        <Link href="/admin/settings" className="underline-offset-2 hover:underline">
          Billing settings
        </Link>
      </p>
    </div>
  );
}
