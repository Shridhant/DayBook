import { Download, Landmark } from "lucide-react";
import Link from "next/link";
import { toQuery } from "@/components/admin/pager";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Code } from "@/components/ui/badge";
import { formatINR } from "@/lib/money";
import { formatMonthShort } from "@/lib/time";
import type { LocationOption } from "@/server/admin/locations";
import type { GstMonth } from "@/server/money";
import { PrintButton } from "./money-actions";

const fyLabel = (fy: number) => `${fy}–${String((fy + 1) % 100).padStart(2, "0")}`;

/**
 * Owner: the financial year month by month, the figures a CA files GSTR-1 and GSTR-3B from, plus
 * the document series (first and last number, voided numbers).
 */
export function GstView({
  fy,
  years,
  months,
  registered,
  studios,
  studio,
}: {
  fy: number;
  years: number[];
  months: GstMonth[];
  registered: boolean;
  /** Empty for a one-studio salon. */
  studios: LocationOption[];
  studio: string | null;
}) {
  const sum = (pick: (m: GstMonth) => number) => months.reduce((t, m) => t + pick(m), 0);
  // Returns are filed per GSTIN, so a total across registrations is no use to the CA.
  const gstins = new Set(months.flatMap((m) => m.series.flatMap((s) => (s.gstin ? [s.gstin] : []))));
  const href = (next: { fy?: number; studio?: string | null }) =>
    `/admin/money${toQuery({ tab: "gst", fy: next.fy ?? fy, studio: (next.studio === undefined ? studio : next.studio) ?? undefined })}`;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2" data-print-hide>
        <nav aria-label="Financial year" className="flex flex-wrap gap-1">
          {years.map((y) => (
            <Button key={y} asChild size="sm" variant={y === fy ? "muted" : "ghost"}>
              <Link href={href({ fy: y })} aria-current={y === fy ? "page" : undefined}>
                FY {fyLabel(y)}
              </Link>
            </Button>
          ))}
        </nav>
        <div className="flex gap-1.5">
          <PrintButton />
          <Button asChild size="sm">
            <a href={`/api/admin/money/gst${toQuery({ fy, studio: studio ?? undefined })}`} download>
              <Download /> CSV for your CA
            </a>
          </Button>
        </div>
      </div>

      {studios.length > 0 && (
        <nav aria-label="Studio" className="flex flex-wrap gap-1" data-print-hide>
          {[{ id: null, name: "All studios" }, ...studios].map((l) => (
            <Button key={l.id ?? "all"} asChild size="sm" variant={l.id === studio ? "muted" : "ghost"}>
              <Link href={href({ studio: l.id })} aria-current={l.id === studio ? "page" : undefined}>
                {l.name}
              </Link>
            </Button>
          ))}
        </nav>
      )}

      {gstins.size > 1 && (
        <Alert size="app" tone="info" title="These studios have different GSTINs">
          GST returns are filed separately for each GSTIN. Pick a studio for its own figures; the CSV shows the GSTIN on every row.
        </Alert>
      )}

      {!registered && (
        <Alert size="app" tone="info" title="The salon isn't billing as a regular GST business">
          Bills of supply and plain bills carry no GST, so only the bill counts and values apply.{" "}
          <Link href="/admin/settings" className="font-medium underline-offset-2 hover:underline">
            GST settings
          </Link>
        </Alert>
      )}

      <div className="card thin-scroll overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">GST by month, FY {fyLabel(fy)}</caption>
          <thead>
            <tr>
              <th className="th">Month</th>
              <th className="th text-right">Bills</th>
              <th className="th">Numbers</th>
              <th className="th text-right">Taxable value</th>
              <th className="th text-right">CGST</th>
              <th className="th text-right">SGST</th>
              <th className="th text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month} className={m.series.length === 0 ? "text-muted" : undefined}>
                <td className="td whitespace-nowrap">{formatMonthShort(`${m.month}-01`)} {m.month.slice(0, 4)}</td>
                <td className="td text-right tabular-nums">{m.bills}</td>
                <td className="td py-2.5 text-[13px] whitespace-nowrap">
                  {m.series.length
                    ? m.series.map((n) => (
                        <span key={n.firstNumber} className="block [&+&]:mt-1.5">
                          {studios.length > 0 && !studio && <span className="block text-xs text-muted">{n.studio}</span>}
                          <Code>{n.firstNumber}</Code> – <Code>{n.lastNumber}</Code>
                          {n.voidNumbers.length > 0 && <span className="block text-xs text-muted">Void: {n.voidNumbers.join(", ")}</span>}
                        </span>
                      ))
                    : "–"}
                </td>
                <td className="td text-right tabular-nums">{formatINR(m.taxablePaise)}</td>
                <td className="td text-right tabular-nums">{formatINR(m.cgstPaise)}</td>
                <td className="td text-right tabular-nums">{formatINR(m.sgstPaise)}</td>
                <td className="td text-right tabular-nums">{formatINR(m.totalPaise)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-semibold">
              <td className="td">Year</td>
              <td className="td text-right tabular-nums">{sum((m) => m.bills)}</td>
              <td className="td" />
              <td className="td text-right tabular-nums">{formatINR(sum((m) => m.taxablePaise))}</td>
              <td className="td text-right tabular-nums">{formatINR(sum((m) => m.cgstPaise))}</td>
              <td className="td text-right tabular-nums">{formatINR(sum((m) => m.sgstPaise))}</td>
              <td className="td text-right tabular-nums">{formatINR(sum((m) => m.totalPaise))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="flex items-start gap-1.5 text-xs text-muted">
        <Landmark className="mt-px size-3.5 shrink-0" aria-hidden />
        Months follow the day each bill was closed. Void bills aren&apos;t counted but keep their numbers, as GST requires. Have your CA check these before filing.
      </p>
    </div>
  );
}
