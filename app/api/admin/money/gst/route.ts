import { z } from "zod";
import { financialYear } from "@/lib/billing";
import { csvResponse, csvRupees, toCsv } from "@/lib/csv";
import { istToday } from "@/lib/time";
import { adminRoute, OWNER_ONLY } from "@/server/admin/http";
import { getGstSummary } from "@/server/money";

/**
 * GET /api/admin/money/gst?fy=2026[&studio=] — the year's monthly GST summary as a CSV, for the CA
 * (owner). One row per month and number series; returns are filed per GSTIN, so each row has it.
 */
export const GET = adminRoute({ roles: OWNER_ONLY }, async ({ request }) => {
  const params = new URL(request.url).searchParams;
  const raw = Number(params.get("fy"));
  const fy = Number.isInteger(raw) && raw >= 2000 && raw <= 2999 ? raw : financialYear(istToday());
  const studio = z.uuid().safeParse(params.get("studio"));
  const months = await getGstSummary(fy, studio.success ? studio.data : null);
  const rows: (string | number)[][] = [
    ["Month", "Studio", "GSTIN", "Bills", "First number", "Last number", "Voided numbers", "Taxable value (Rs)", "CGST (Rs)", "SGST (Rs)", "Total (Rs)"],
    ...months.flatMap((m) =>
      m.series.length
        ? m.series.map((s) => [
            m.month, s.studio, s.gstin ?? "", s.bills, s.firstNumber, s.lastNumber, s.voidNumbers.join(" "),
            csvRupees(s.taxablePaise), csvRupees(s.cgstPaise), csvRupees(s.sgstPaise), csvRupees(s.totalPaise),
          ])
        : [[m.month, "", "", 0, "", "", "", csvRupees(0), csvRupees(0), csvRupees(0), csvRupees(0)]],
    ),
  ];
  return csvResponse(toCsv(rows), `gst-${fy}-${String((fy + 1) % 100).padStart(2, "0")}.csv`);
});
