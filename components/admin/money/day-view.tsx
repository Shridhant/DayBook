import { Banknote, ChevronDown, HandCoins, ReceiptText, TriangleAlert, Wallet } from "lucide-react";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { Code } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, Section, Stat, StatEm, StatMoney } from "@/components/ui/card";
import { PAYMENT_LABEL, type PaymentMethod } from "@/lib/billing";
import { TIPS_PAYOUT_LABEL } from "@/lib/drawer";
import { formatINR } from "@/lib/money";
import { formatDate, formatInstantTime, toIst, type DateKey } from "@/lib/time";
import { cn } from "@/lib/utils";
import type { BillRow, DayMoney, NotBilled, TipsOwed } from "@/server/money";
import { CloseDayForm, PayTipsButton, RecountButton } from "./money-actions";

/** End of day: what the day's bills took, the cash drawer count, tips and the bills themselves. */
export function DayMoneyView({ day, today, canClose, tipsOwed, several }: { day: DayMoney; several: boolean; today: DateKey; canClose: boolean; tipsOwed: TipsOwed[] | null }) {
  const isToday = day.date === today;
  const counterMethods = (["upi", "cash", "card"] as const).filter((m) => day.taken[m] > 0);
  const billCount = `${day.bills.length} bill${day.bills.length === 1 ? "" : "s"}`;

  return (
    <div className="space-y-4">
      {day.notBilled.length > 0 && <NotBilledVisits visits={day.notBilled} date={day.date} />}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          icon={Banknote}
          tone="green"
          label="At the counter"
          description="Cash, UPI and card"
          value={<StatMoney paise={day.counterPaise} />}
          unit="taken"
          footer={
            counterMethods.length
              ? counterMethods.map((m, i) => (
                  <Fragment key={m}>
                    {i > 0 && " · "}
                    <StatEm>{formatINR(day.taken[m])}</StatEm> {PAYMENT_LABEL[m]}
                  </Fragment>
                ))
              : "No cash, UPI or card yet"
          }
        />
        <Stat
          icon={ReceiptText}
          label="Billed"
          description={`${billCount} closed`}
          value={<StatMoney paise={day.billedPaise} />}
          unit={isToday ? "billed today" : "billed"}
          footer={
            day.taken.online ? (
              <>
                <StatEm>{formatINR(day.taken.online)}</StatEm> paid online earlier
              </>
            ) : (
              billCount
            )
          }
        />
        <Stat
          icon={HandCoins}
          tone="purple"
          label="Tips"
          description={day.tips.length ? `For ${day.tips.length} artist${day.tips.length === 1 ? "" : "s"}` : "For the artists"}
          value={<StatMoney paise={day.tipsPaise} />}
          unit="in tips"
          footer={TIPS_PAYOUT_LABEL[day.tipsPayout]}
        />
        <Stat
          icon={Wallet}
          tone="blue"
          label="Paid online"
          description="Booking amounts"
          value={<StatMoney paise={day.onlineCapturedPaise} />}
          unit={isToday ? "paid online today" : "paid online"}
          footer="Net of refunds"
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section icon={Wallet} title="Cash drawer" description={day.close ? "Counted" : canClose ? "Count the cash at closing." : "Not counted yet."} className="mb-0">
          <Lines>
            <Line label="Opening float" value={formatINR(day.drawer.floatPaise)} />
            <Line label="Cash taken on bills" value={`+ ${formatINR(day.drawer.cashTakenPaise)}`} />
            {day.tipsPayout === "daily" && <Line label="Tips paid to artists" value={`− ${formatINR(day.drawer.tipsPaidOutPaise)}`} />}
            <Line label="Expected in the drawer" value={formatINR(day.drawer.expectedPaise)} strong />
          </Lines>
          {day.drawer.expectedPaise < 0 && (
            <p className="mt-2 text-xs text-warning">Tips paid by UPI or card are more than the cash in the drawer.</p>
          )}
          <div className="mt-4 border-t border-line pt-4">
            {day.close ? (
              <ClosedDay locationId={day.locationId} close={day.close} date={day.date} canClose={canClose} expectedNow={day.drawer.expectedPaise} />
            ) : canClose ? (
              <div data-print-hide>
                <CloseDayForm locationId={day.locationId} date={day.date} expectedPaise={day.drawer.expectedPaise} />
              </div>
            ) : (
              <p className="text-[13px] text-muted">{day.date > today ? "This day hasn't happened yet." : "Nobody counted the drawer this day."}</p>
            )}
          </div>
        </Section>

        <Section icon={ReceiptText} title="Taken by method" className="mb-0">
          <Lines>
            {(["upi", "cash", "card", "online"] as PaymentMethod[]).map((m) => (
              <Line key={m} label={m === "online" ? "Paid online earlier" : PAYMENT_LABEL[m]} value={formatINR(day.taken[m])} muted={day.taken[m] === 0} />
            ))}
            <Line label="Bills plus tips" value={formatINR(day.billedPaise + day.tipsPaise)} strong />
          </Lines>
          <Lines className="mt-4 border-t border-line pt-3">
            <Line label="Value before GST" value={formatINR(day.taxablePaise)} />
            <Line label="GST on the bills" value={formatINR(day.gstPaise)} muted={day.gstPaise === 0} />
            <Line label="Discounts given" value={formatINR(day.discountPaise)} muted={day.discountPaise === 0} />
          </Lines>
          {day.tips.length > 0 && (
            <>
              <h3 className="mt-4 border-t border-line pt-3 text-xs font-medium text-muted">Tips by artist</h3>
              <Lines className="mt-1">
                {day.tips.map((t) => (
                  <Line key={t.staffId} label={t.name} value={formatINR(t.tipsPaise)} />
                ))}
              </Lines>
            </>
          )}
        </Section>
      </div>

      {tipsOwed && (
        <Section icon={HandCoins} title="Tips owed" description={`Tips are paid later. Everything since each artist was last paid${several ? ", at every studio" : ""}.`} className="mb-0">
          {tipsOwed.length === 0 ? (
            <p className="text-[13px] text-muted">No tips owed.</p>
          ) : (
            <ul className="divide-y divide-line">
              {tipsOwed.map((t) => (
                <li key={t.staffId} className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
                  <span className="min-w-0">
                    <span className="block text-[13px] font-medium">{t.name}</span>
                    <span className="block text-xs text-muted">{t.since ? `Since ${formatDate(toIst(t.since).date)}` : "Never paid out"}</span>
                  </span>
                  <span className="flex items-center gap-3">
                    <span className="text-[13px] font-semibold tabular-nums">{formatINR(t.owedPaise)}</span>
                    <span data-print-hide>
                      <PayTipsButton staffId={t.staffId} name={t.name} owedPaise={t.owedPaise} />
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      <section>
        <h2 className="mb-2 text-[14px] font-semibold">Bills</h2>
        {day.bills.length === 0 ? (
          <EmptyState icon={ReceiptText} title="No bills">
            {isToday ? "Bills appear here as visits are checked out." : "Nothing was billed this day."}
          </EmptyState>
        ) : (
          <BillsTable rows={day.bills} timeOnly />
        )}
      </section>

      {day.voided.length > 0 && (
        <section>
          <h2 className="mb-2 text-[14px] font-semibold">Voided</h2>
          <BillsTable rows={day.voided} timeOnly />
        </section>
      )}
    </div>
  );
}

/**
 * Visits still to check out: one line until opened, so a busy day's list never pushes the figures
 * off the screen. The name opens the booking (to mark a no-show); the button goes to checkout.
 */
function NotBilledVisits({ visits, date }: { visits: NotBilled[]; date: DateKey }) {
  const one = visits.length === 1;
  return (
    <details className="group card overflow-hidden" data-print-hide>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 bg-warning/8 px-4 py-3 text-[13px] outline-none focus-visible:ring-3 focus-visible:ring-accent/25 focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
        <TriangleAlert aria-hidden className="size-4 shrink-0 text-warning" />
        <span className="min-w-0 flex-1">
          <span className="block font-medium">
            {visits.length} visit{one ? "" : "s"} not checked out yet
          </span>
          <span className="block text-muted">{one ? "It has" : "They have"} no bill, so the figures below leave {one ? "it" : "them"} out.</span>
        </span>
        <span className="flex shrink-0 items-center gap-1 font-medium">
          <span className="group-open:hidden">Show</span>
          <span className="hidden group-open:inline">Hide</span>
          <ChevronDown aria-hidden className="size-4 text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none" />
        </span>
      </summary>
      <p className="border-t border-line px-4 py-2.5 text-xs text-muted">
        Check out takes the payment and makes the bill. If the customer didn&apos;t come, open the booking by their name and mark a no-show.
      </p>
      <ul className="thin-scroll max-h-96 divide-y divide-line overflow-y-auto border-t border-line">
        {visits.map((v) => (
          <li key={v.id} className="flex items-center gap-3 px-4 py-2 text-[13px]">
            <span className="w-16 shrink-0 text-muted tabular-nums">{formatInstantTime(v.startsAt)}</span>
            <span className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-3">
              <Link href={`/admin/today?date=${date}&booking=${v.id}`} className="block truncate font-medium hover:underline sm:w-44 sm:shrink-0">
                {v.customerName}
              </Link>
              <span className="block text-muted">
                with {v.staffName}
                {v.status === "completed" && " · marked done"}
              </span>
            </span>
            <Button asChild>
              <Link href={`/admin/bookings/${v.id}/checkout`} aria-label={`Check out ${v.customerName}`}>
                Check out
              </Link>
            </Button>
          </li>
        ))}
      </ul>
    </details>
  );
}

function ClosedDay({ locationId, close, date, canClose, expectedNow }: { locationId: string; close: NonNullable<DayMoney["close"]>; date: DateKey; canClose: boolean; expectedNow: number }) {
  const diff = close.overShortPaise;
  return (
    <div className="space-y-2">
      <Lines>
        <Line label="Counted" value={formatINR(close.countedPaise)} strong />
        <Line
          label={diff === 0 ? "Difference" : diff > 0 ? "Over" : "Short"}
          value={<span className={cn(diff === 0 ? "text-success" : "text-warning")}>{diff === 0 ? "None" : formatINR(Math.abs(diff))}</span>}
        />
      </Lines>
      {close.note && <p className="rounded-lg bg-hover px-3 py-2 text-[13px]">{close.note}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted">
          {close.closedByName ?? "Someone"} at {formatInstantTime(close.closedAt)}
          {close.expectedPaise !== expectedNow && ` · bills changed since: ${formatINR(expectedNow)} expected now`}
        </p>
        {canClose && (
          <span data-print-hide>
            <RecountButton locationId={locationId} date={date} expectedPaise={expectedNow} initial={{ countedPaise: close.countedPaise, note: close.note }} />
          </span>
        )}
      </div>
    </div>
  );
}

function Lines({ children, className }: { children: ReactNode; className?: string }) {
  return <dl className={cn("space-y-1.5 text-[13px]", className)}>{children}</dl>;
}

function Line({ label, value, strong, muted }: { label: ReactNode; value: ReactNode; strong?: boolean; muted?: boolean }) {
  return (
    <div className={cn("flex items-baseline justify-between gap-3", strong && "font-semibold", muted && "text-muted")}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

/** Bills as a table: number, customer, how it was paid, total and tip. `timeOnly` for a single day. */
export function BillsTable({ rows, timeOnly, showStudio }: { rows: BillRow[]; timeOnly?: boolean; showStudio?: boolean }) {
  return (
    <div className="card thin-scroll relative overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr>
            <th className="th">{timeOnly ? "Time" : "Date"}</th>
            <th className="th">Bill</th>
            <th className="th">Customer</th>
            <th className="th">Paid by</th>
            <th className="th text-right">Total</th>
            <th className="th text-right">Tip</th>
            <th className="th print:hidden">
              <span className="sr-only">Receipt</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((b) => (
            <tr key={b.id} className={cn(b.status === "void" && "text-muted")}>
              <td className="td whitespace-nowrap tabular-nums">
                {timeOnly ? formatInstantTime(b.closedAt) : `${formatDate(toIst(b.closedAt).date)}, ${formatInstantTime(b.closedAt)}`}
              </td>
              <td className="td whitespace-nowrap">
                <Code className={cn(b.status === "void" && "line-through")}>{b.number}</Code>
                {showStudio && <span className="block text-xs text-muted">{b.locationName}</span>}
                {b.status === "void" && b.voidReason && <span className="block max-w-48 truncate text-xs">{b.voidReason}</span>}
              </td>
              <td className="td min-w-32">
                <Link href={`/admin/customers/${b.customerId}`} className="font-medium hover:underline">
                  {b.customerName}
                </Link>
              </td>
              <td className="td whitespace-nowrap text-[13px]">
                {b.payments.map((p) => `${PAYMENT_LABEL[p.method]} ${formatINR(p.amountPaise)}`).join(" · ") || "–"}
              </td>
              <td className="td text-right tabular-nums">{formatINR(b.totalPaise)}</td>
              <td className="td text-right whitespace-nowrap tabular-nums">
                {b.tipPaise > 0 ? (
                  <>
                    {formatINR(b.tipPaise)}
                    {b.tipStaffName && <span className="block text-xs text-muted">{b.tipStaffName}</span>}
                  </>
                ) : (
                  "–"
                )}
              </td>
              <td className="td text-right print:hidden">
                <a href={b.receiptPath} target="_blank" rel="noreferrer" className="text-[13px] font-medium text-accent-hover hover:underline">
                  Receipt
                </a>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
