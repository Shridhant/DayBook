import { PAYMENT_LABEL } from "@/lib/billing";
import { csvResponse, csvRupees, toCsv } from "@/lib/csv";
import { parseBillFilters } from "@/lib/drawer";
import { istToday, toIst } from "@/lib/time";
import { adminRoute, OWNER_ONLY } from "@/server/admin/http";
import { exportBills } from "@/server/money";

/** GET /api/admin/money/bills?from&to&status&method&studio&q — the filtered bills as a CSV (owner). */
export const GET = adminRoute({ roles: OWNER_ONLY }, async ({ request }) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const filters = parseBillFilters(params, istToday());
  const bills = await exportBills(filters);
  const methods = ["online", "upi", "cash", "card"] as const;
  const rows: (string | number)[][] = [
    ["Date", "Studio", "Bill number", "Status", "Customer", "Booking", "Taxable (Rs)", "CGST (Rs)", "SGST (Rs)", "Round off (Rs)", "Total (Rs)", "Discount (Rs)",
      ...methods.map((m) => `${PAYMENT_LABEL[m]} (Rs)`), "Tip (Rs)", "Tip to", "Void reason"],
    ...bills.map((b) => {
      const paid = (m: (typeof methods)[number]) => b.payments.find((p) => p.method === m)?.amountPaise ?? 0;
      return [
        toIst(b.closedAt).date, b.locationName, b.number, b.status === "void" ? "Void" : "Closed", b.customerName, b.bookingCode,
        csvRupees(b.taxablePaise), csvRupees(b.cgstPaise), csvRupees(b.sgstPaise), csvRupees(b.roundOffPaise), csvRupees(b.totalPaise),
        csvRupees(b.discountPaise), ...methods.map((m) => csvRupees(paid(m))), csvRupees(b.tipPaise), b.tipStaffName ?? "", b.voidReason ?? "",
      ];
    }),
  ];
  return csvResponse(toCsv(rows), `bills-${filters.from}-to-${filters.to}.csv`);
});
