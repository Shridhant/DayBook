import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ReceiptFrame } from "@/components/billing/receipt-frame";
import { Skeleton } from "@/components/ui/skeleton";
import { BILL_TITLE, COMPOSITION_NOTE, gstState, PAYMENT_LABEL } from "@/lib/billing";
import { formatINR } from "@/lib/money";
import { formatDate, formatInstantTime } from "@/lib/time";
import { site } from "@/lib/site";
import { getReceipt, isValidReceiptKey, type Receipt } from "@/server/billing";

// Private to whoever has the link: never indexed.
export const metadata: Metadata = { title: "Receipt", robots: { index: false, follow: false } };

/** /receipt/<bill id>?k=… — a customer's bill, to view, print (A4 or 80mm) or share. */
export default function ReceiptPage({ params, searchParams }: PageProps<"/receipt/[id]">) {
  return (
    <main className="min-h-dvh bg-canvas py-6 print:bg-white print:py-0">
      <Suspense fallback={<Skeleton className="mx-auto h-[600px] max-w-2xl rounded-xl" />}>
        <ReceiptLoader params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function ReceiptLoader({ params, searchParams }: Pick<PageProps<"/receipt/[id]">, "params" | "searchParams">) {
  await connection();
  const [{ id }, { k }] = await Promise.all([params, searchParams]);
  const valid = typeof k === "string" && /^[0-9a-f-]{36}$/.test(id) && isValidReceiptKey(id, k);
  const receipt = valid ? await getReceipt(id) : null;
  if (!receipt) {
    // A wrong key looks exactly like a missing bill.
    return (
      <div className="mx-auto max-w-md px-4 text-center">
        <h1 className="text-[20px] font-semibold">We couldn&apos;t open that receipt</h1>
        <p className="mt-2 text-muted">The link may be incomplete. Ask the salon to send it again.</p>
      </div>
    );
  }
  return (
    <ReceiptFrame>
      <ReceiptBody receipt={receipt} />
    </ReceiptFrame>
  );
}

function ReceiptBody({ receipt: r }: { receipt: Receipt }) {
  const name = r.legalName || site.legalName || site.name;
  const address = r.billingAddress || r.place.address;
  const state = r.gstin ? gstState(r.gstin) : null;
  const regular = r.gstMode === "regular";
  const half = r.gstRatePercent / 2;
  const phone = r.customer.phone.replace(/^(\d{2})\d{4}(\d{4})$/, "$1xxxx$2");

  return (
    <article className="relative">
      {r.status === "void" && (
        <p className="mb-4 rounded-lg border-2 border-danger px-3 py-2 text-center font-semibold tracking-widest text-danger uppercase">
          Void{r.voidReason ? ` · ${r.voidReason}` : ""}
        </p>
      )}
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
        <div className="min-w-0">
          <p className="text-[1.25em] font-semibold">{r.place.title}</p>
          {name !== site.name && <p>{name}</p>}
          {address && <p className="whitespace-pre-line text-muted">{address}</p>}
          {r.place.phone && <p className="text-muted">{r.place.phone}</p>}
          {r.gstin && <p className="mt-1">GSTIN: <span className="font-mono">{r.gstin}</span></p>}
        </div>
        <div className="text-right">
          <p className="font-semibold uppercase tracking-wide">{BILL_TITLE[r.gstMode]}</p>
          <p className="font-mono">{r.number}</p>
          <p className="text-muted">
            {formatDate(r.date, { year: true })}, {formatInstantTime(new Date(r.closedAt))}
          </p>
          <p className="text-muted">Booking {r.bookingCode}</p>
        </div>
      </header>

      <section className="flex flex-wrap justify-between gap-2 border-b border-line py-3">
        <p>
          <span className="text-muted">Billed to </span>
          <span className="font-medium">{r.customer.name}</span> <span className="text-muted tabular-nums">· {phone}</span>
        </p>
        {state && <p className="text-muted">Place of supply: {state}</p>}
      </section>

      <table className="mt-3 w-full">
        <thead>
          <tr className="text-left text-muted">
            <th className="pb-1 font-medium">Service</th>
            <th className="pb-1 text-right font-medium">Amount</th>
          </tr>
        </thead>
        <tbody>
          {r.items.map((item, i) => (
            <tr key={i} className="align-top">
              <td className="py-1 pr-3">
                {item.name}
                <span className="block text-[0.9em] text-muted">
                  {item.staffName}
                  {regular && ` · SAC ${r.sacCode}`}
                </span>
              </td>
              <td className="py-1 text-right tabular-nums">{formatINR(item.pricePaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <dl className="mt-3 space-y-1 border-t border-line pt-3">
        <Line label="Subtotal" value={formatINR(r.subtotalPaise)} />
        {r.discountPaise > 0 && <Line label={`Discount${r.discountReason ? ` (${r.discountReason})` : ""}`} value={`− ${formatINR(r.discountPaise)}`} />}
        {regular && (
          <>
            <Line label="Taxable value" value={formatINR(r.taxablePaise)} muted />
            <Line label={`CGST @ ${half}%`} value={formatINR(r.cgstPaise)} muted />
            <Line label={`SGST @ ${half}%`} value={formatINR(r.sgstPaise)} muted />
          </>
        )}
        {r.roundOffPaise !== 0 && <Line label="Round off" value={`${r.roundOffPaise > 0 ? "+" : "−"} ${formatINR(Math.abs(r.roundOffPaise))}`} muted />}
        <div className="flex justify-between border-t border-line pt-2 text-[1.15em] font-semibold">
          <dt>Total</dt>
          <dd className="tabular-nums">{formatINR(r.totalPaise)}</dd>
        </div>
        {regular && <p className="text-[0.9em] text-muted">{r.pricesIncludeGst ? "Prices include GST." : "GST added to listed prices."}</p>}
      </dl>

      {(r.payments.length > 0 || r.tipPaise > 0) && (
        <dl className="mt-4 space-y-1 border-t border-line pt-3">
          {r.payments.map((p) => (
            <Line key={p.method} label={PAYMENT_LABEL[p.method]} value={formatINR(p.amountPaise)} />
          ))}
          {r.tipPaise > 0 && <Line label={`Tip for ${r.tipStaffName ?? "the artist"} (not part of the bill)`} value={formatINR(r.tipPaise)} muted />}
        </dl>
      )}

      <footer className="mt-6 border-t border-line pt-3 text-center text-muted">
        {r.gstMode === "composition" && <p className="mb-1">{COMPOSITION_NOTE}</p>}
        <p>Thank you for visiting {site.name}!</p>
      </footer>
    </article>
  );
}

function Line({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className={muted ? "flex justify-between gap-3 text-muted" : "flex justify-between gap-3"}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
