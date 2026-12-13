import { financialYear } from "@/lib/billing";
import { csvResponse, csvRupees, toCsv } from "@/lib/csv";
import { istToday } from "@/lib/time";
import { adminRoute, OWNER_ONLY } from "@/server/admin/http";
import { getGstSummary } from "@/server/money";

/** GET /api/admin/money/gst?fy=2026 — the year's monthly GST summary as a CSV, for the CA (owner). */
export const GET = adminRoute({ roles: OWNER_ONLY }, async ({ request }) => {
  const raw = Number(new URL(request.url).searchParams.get("fy"));
  const fy = Number.isInteger(raw) && raw >= 2000 && raw <= 2999 ? raw : financialYear(istToday());
  const months = await getGstSummary(fy);
  const rows: (string | number)[][] = [
    ["Month", "Bills", "First number", "Last number", "Voided numbers", "Taxable value (Rs)", "CGST (Rs)", "SGST (Rs)", "Total (Rs)"],
    ...months.map((m) => [
      m.month, m.bills, m.firstNumber ?? "", m.lastNumber ?? "", m.voidNumbers.join(" "),
      csvRupees(m.taxablePaise), csvRupees(m.cgstPaise), csvRupees(m.sgstPaise), csvRupees(m.totalPaise),
    ]),
  ];
  return csvResponse(toCsv(rows), `gst-${fy}-${String((fy + 1) % 100).padStart(2, "0")}.csv`);
});
