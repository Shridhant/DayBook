"use client";

import { Printer } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Paper = "a4" | "80mm";

/**
 * Print controls around a receipt: A4 for a normal printer, or an 80mm roll for a thermal
 * receipt printer. The page size is set for printing only; on screen the receipt is a card.
 */
export function ReceiptFrame({ children }: { children: ReactNode }) {
  const [paper, setPaper] = useState<Paper>("a4");
  const page = paper === "80mm" ? "@page { size: 80mm auto; margin: 3mm; }" : "@page { size: A4; margin: 14mm; }";
  return (
    <>
      {/* Only the receipt prints: not the demo strip or these controls. */}
      <style>{`${page} @media print { [data-demo-banner], [data-receipt-controls] { display: none !important; } body { background: white; } }`}</style>
      <div data-receipt-controls className="mx-auto mb-4 flex max-w-2xl flex-wrap items-center justify-between gap-2 px-4">
        <div className="flex rounded-lg border border-line bg-surface p-0.5 text-[13px]" role="group" aria-label="Paper">
          {(["a4", "80mm"] as const).map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={paper === p}
              onClick={() => setPaper(p)}
              className={cn("h-9 rounded-md px-3 font-medium text-muted", paper === p && "bg-hover text-ink")}
            >
              {p === "a4" ? "A4 page" : "80mm receipt"}
            </button>
          ))}
        </div>
        <Button size="md" variant="primary" onClick={() => window.print()}>
          <Printer /> Print
        </Button>
      </div>
      <div
        data-paper={paper}
        className={cn(
          "mx-auto bg-surface text-ink print:shadow-none",
          paper === "80mm" ? "w-[74mm] p-2 text-[11px] leading-snug print:w-full print:p-0" : "card max-w-2xl p-6 text-[13px] sm:p-8 print:max-w-none print:border-0 print:p-0",
        )}
      >
        {children}
      </div>
    </>
  );
}
