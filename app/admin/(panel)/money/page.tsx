import type { Metadata } from "next";
import { PageBody, PageHeader } from "@/components/admin/admin-shell";
import { DayNav } from "@/components/admin/day-nav";
import { BillsView } from "@/components/admin/money/bills-view";
import { DayMoneyView } from "@/components/admin/money/day-view";
import { GstView } from "@/components/admin/money/gst-view";
import { MoneyTabs, PrintButton, type MoneyTab } from "@/components/admin/money/money-actions";
import { financialYear } from "@/lib/billing";
import { canCloseDay, parseBillFilters } from "@/lib/drawer";
import { formatDate, isDateKey, istToday } from "@/lib/time";
import { requirePageUser } from "@/server/admin/auth";
import { FRONT_DESK } from "@/server/admin/http";
import { getBillingSettings } from "@/server/billing";
import { billYears, getDayMoney, getGstSummary, getTipsOwed, listBills } from "@/server/money";

export const metadata: Metadata = { title: "Money" };

function one(value: string | string[] | undefined) {
  return typeof value === "string" ? value : undefined;
}

/**
 * The counter's money (AGENTS.md §7). The front desk sees and closes today only; the owner sees any
 * day, every bill and the GST summary.
 */
export default async function MoneyPage({ searchParams }: PageProps<"/admin/money">) {
  const user = await requirePageUser(FRONT_DESK);
  const sp = await searchParams;
  const owner = user.role === "owner";
  const today = istToday();
  const tabs: MoneyTab[] = owner ? ["day", "bills", "gst"] : ["day"];
  const tab = tabs.find((t) => t === one(sp.tab)) ?? "day";

  return (
    <>
      <PageHeader title="Money" description={owner ? "Takings, the cash drawer, bills and GST" : "Today's takings and the cash drawer"} />
      <PageBody>
        <div className="mx-auto max-w-6xl">
          {tabs.length > 1 && (
            <div className="mb-4" data-print-hide>
              <MoneyTabs value={tab} tabs={tabs} />
            </div>
          )}
          {tab === "day" && <DayTab date={owner && isDateKey(one(sp.date)) ? (one(sp.date) as string) : today} today={today} role={user.role} />}
          {tab === "bills" && <BillsTab params={{ from: one(sp.from), to: one(sp.to), status: one(sp.status), method: one(sp.method), q: one(sp.q) }} page={Math.max(1, Number(one(sp.page)) || 1)} today={today} />}
          {tab === "gst" && <GstTab fy={Number(one(sp.fy))} today={today} />}
        </div>
      </PageBody>
    </>
  );
}

async function DayTab({ date, today, role }: { date: string; today: string; role: "owner" | "receptionist" | "staff" }) {
  const owner = role === "owner";
  const day = await getDayMoney(date);
  const tipsOwed = owner && day.tipsPayout === "later" ? await getTipsOwed() : null;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold tracking-tight">{date === today ? `Today, ${formatDate(date)}` : formatDate(date, { year: true })}</h2>
        <div className="flex flex-wrap items-center gap-1.5" data-print-hide>
          {owner && <DayNav date={date} today={today} basePath="/admin/money" />}
          <PrintButton />
        </div>
      </div>
      <DayMoneyView day={day} today={today} canClose={canCloseDay(role, date, today)} tipsOwed={tipsOwed} />
    </>
  );
}

async function BillsTab({ params, page, today }: { params: Record<string, string | undefined>; page: number; today: string }) {
  const filters = parseBillFilters(params, today);
  const { rows, total, totals } = await listBills(filters, page);
  return <BillsView filters={filters} page={page} rows={rows} total={total} totals={totals} />;
}

async function GstTab({ fy: raw, today }: { fy: number; today: string }) {
  const current = financialYear(today);
  const years = await billYears(current);
  const fy = years.includes(raw) ? raw : current;
  const [months, settings] = await Promise.all([getGstSummary(fy), getBillingSettings()]);
  return <GstView fy={fy} years={years} months={months} registered={settings.gstMode === "regular"} />;
}
