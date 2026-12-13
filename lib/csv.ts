/** Spreadsheet export: comma-separated, quoted where needed. Amounts are passed in already formatted. */
export function toCsv(rows: (string | number)[][]): string {
  return rows.map((r) => r.map(cell).join(",")).join("\n");
}

function cell(value: string | number): string {
  const text = String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Paise as rupees with two decimals, for spreadsheets ("1234.50"). */
export const csvRupees = (paise: number) => (paise / 100).toFixed(2);

/** A CSV download response; the BOM makes Excel read the ₹ sign and names correctly. */
export function csvResponse(csv: string, filename: string): Response {
  return new Response(`\uFEFF${csv}`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
    },
  });
}
