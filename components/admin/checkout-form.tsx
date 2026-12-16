"use client";

import { Check, ExternalLink, MessageCircle, Percent, Plus, ReceiptText, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Section } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { Select } from "@/components/ui/menu";
import {
  BILL_TITLE,
  computeBill,
  COUNTER_METHODS,
  GST_RATE_PERCENT,
  maxDiscountPaise,
  PAYMENT_LABEL,
  type BillDiscount,
  type CounterMethod,
  type GstMode,
} from "@/lib/billing";
import { formatINR, paiseToRupeesInput, rupeesToPaise } from "@/lib/money";
import { toE164 } from "@/lib/phone";
import { cn } from "@/lib/utils";
import type { AdminBooking } from "@/server/admin/bookings";
import { adminFetch } from "./admin-kit";

export type CheckoutMenuItem = { id: string; name: string; pricePaise: number; category: string };

type Line =
  | { key: string; kind: "booked"; position: number; name: string; pricePaise: number }
  | { key: string; kind: "service"; serviceId: string; name: string; pricePaise: number }
  | { key: string; kind: "custom"; name: string; pricePaise: number };

type Closed = { id: string; number: string; totalPaise: number; receiptPath: string };

let nextKey = 0;
const key = () => `l${++nextKey}`;

/** Paise typed as rupees, 0 when empty; null when it isn't an amount. */
function paise(text: string): number | null {
  return text.trim() === "" ? 0 : rupeesToPaise(text);
}

/**
 * The front desk checks a visit out: what was done, any discount, tip and how it was paid. The
 * totals here are a preview from lib/billing.ts; the server recomputes them from the database.
 */
export function CheckoutForm({
  booking,
  role,
  gstMode,
  pricesIncludeGst,
  frontDeskMaxDiscountPercent,
  menu,
  artists,
}: {
  booking: AdminBooking;
  role: "owner" | "receptionist";
  gstMode: GstMode;
  pricesIncludeGst: boolean;
  frontDeskMaxDiscountPercent: number;
  menu: CheckoutMenuItem[];
  artists: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [lines, setLines] = useState<Line[]>(() =>
    booking.items.map((item, position) => ({ key: key(), kind: "booked", position, name: item.name, pricePaise: item.pricePaise })),
  );
  const [custom, setCustom] = useState<{ name: string; price: string } | null>(null);
  const [discountType, setDiscountType] = useState<"amount" | "percent">("amount");
  const [discountText, setDiscountText] = useState("");
  const [discountReason, setDiscountReason] = useState("");
  const [tipText, setTipText] = useState("");
  const [tipStaffId, setTipStaffId] = useState(booking.staffId);
  const [pay, setPay] = useState<Record<CounterMethod, string>>({ upi: "", cash: "", card: "" });
  const [cashReceived, setCashReceived] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [closed, setClosed] = useState<Closed | null>(null);
  // Remounts the "Add a service" picker after each pick, so it shows its placeholder again.
  const [picker, setPicker] = useState(0);

  const discountValue = discountType === "amount" ? paise(discountText) : /^\d{0,3}$/.test(discountText.trim()) ? Number(discountText || 0) : null;
  const discount: BillDiscount | null =
    !discountValue ? null : discountType === "amount" ? { type: "amount", paise: discountValue } : { type: "percent", percent: Math.min(discountValue, 100) };
  const tip = paise(tipText);
  const bill = computeBill({
    lines: lines.map((l) => ({ name: l.name, pricePaise: l.pricePaise })),
    discount,
    rules: { gstMode, pricesIncludeGst },
    tipPaise: tip ?? 0,
    paidOnlinePaise: booking.paidPaise,
  });
  const maxDiscount = maxDiscountPaise(bill.subtotalPaise, role, frontDeskMaxDiscountPercent);
  const payments = COUNTER_METHODS.map((method) => ({ method, amountPaise: paise(pay[method]) }));
  const paidNow = payments.reduce((sum, p) => sum + (p.amountPaise ?? 0), 0);
  const left = bill.duePaise - paidNow;
  const cashPaise = paise(pay.cash) ?? 0;
  const received = paise(cashReceived);
  const change = cashPaise > 0 && received !== null && received > 0 ? received - cashPaise : null;

  const problems = [
    lines.length === 0 && "Add at least one service.",
    discountValue === null && "Enter the discount as a number.",
    bill.discountPaise > maxDiscount && `You can give up to ${formatINR(maxDiscount)} off. Ask the owner for more.`,
    bill.discountPaise > 0 && !discountReason.trim() && "Say why there's a discount.",
    tip === null && "Enter the tip as a number.",
    bill.duePaise < 0 && `More was paid online (${formatINR(booking.paidPaise)}) than this bill. The owner needs to refund the difference first.`,
    payments.some((p) => p.amountPaise === null) && "Enter payments as numbers.",
    bill.duePaise >= 0 && left !== 0 && (left > 0 ? `${formatINR(left)} still to take.` : `Payments are ${formatINR(-left)} more than what's due.`),
  ].filter((p): p is string => Boolean(p));

  const addService = (id: string) => {
    const item = menu.find((m) => m.id === id);
    if (item) setLines((ls) => [...ls, { key: key(), kind: "service", serviceId: item.id, name: item.name, pricePaise: item.pricePaise }]);
    setPicker((n) => n + 1);
  };
  const addCustom = () => {
    const price = custom ? rupeesToPaise(custom.price) : null;
    if (!custom || custom.name.trim().length < 2 || price === null) return;
    setLines((ls) => [...ls, { key: key(), kind: "custom", name: custom.name.trim(), pricePaise: price }]);
    setCustom(null);
  };
  /** Puts what's still due on one method. */
  const rest = (method: CounterMethod) => {
    const others = payments.filter((p) => p.method !== method).reduce((sum, p) => sum + (p.amountPaise ?? 0), 0);
    setPay((p) => ({ ...p, [method]: paiseToRupeesInput(Math.max(0, bill.duePaise - others)) }));
  };

  async function close() {
    if (problems.length || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await adminFetch<Closed>(`/api/admin/bookings/${booking.id}/checkout`, {
        method: "POST",
        body: {
          items: lines.map((l) =>
            l.kind === "booked"
              ? { kind: "booked", position: l.position }
              : l.kind === "service"
                ? { kind: "service", serviceId: l.serviceId }
                : { kind: "custom", name: l.name, price: paiseToRupeesInput(l.pricePaise) },
          ),
          discount: discount && (discount.type === "amount" ? { type: "amount", amount: paiseToRupeesInput(discount.paise) } : discount),
          discountReason: discountReason.trim() || null,
          tip: paiseToRupeesInput(tip ?? 0),
          tipStaffId: (tip ?? 0) > 0 ? tipStaffId : null,
          payments: payments.filter((p) => (p.amountPaise ?? 0) > 0).map((p) => ({ method: p.method, amount: paiseToRupeesInput(p.amountPaise ?? 0) })),
        },
      });
      setClosed(result);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't close the bill.");
    } finally {
      setBusy(false);
    }
  }

  if (closed) return <ClosedCard closed={closed} booking={booking} />;

  const taxNote =
    gstMode === "regular"
      ? pricesIncludeGst
        ? `Prices include ${GST_RATE_PERCENT}% GST`
        : `${GST_RATE_PERCENT}% GST is added to prices`
      : gstMode === "composition"
        ? "Composition scheme: no GST charged"
        : "Not registered for GST";

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
      <div className="min-w-0">
        <Section icon={ReceiptText} title="Services" description="What was done. Booked prices stay as agreed; added services use today's menu price." className="mb-4">
          <ul className="-mx-2 divide-y divide-line">
            {lines.map((l) => (
              <li key={l.key} className="flex min-h-11 items-center gap-3 px-2 py-1.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{l.name}</span>
                  <span className="block text-[12px] text-muted">
                    {l.kind === "booked" ? "Booked" : l.kind === "service" ? "Added at the counter" : "Custom item"} · {booking.staffName}
                  </span>
                </span>
                <span className="text-[13px] tabular-nums">{formatINR(l.pricePaise)}</span>
                <Button size="icon" variant="ghost" aria-label={`Remove ${l.name}`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                  <X />
                </Button>
              </li>
            ))}
            {lines.length === 0 && <li className="px-2 py-3 text-[13px] text-muted">No services. Add what was done.</li>}
          </ul>
          <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
            <Select
              key={picker}
              aria-label="Add a service"
              placeholder="Add a service from the menu…"
              onValueChange={addService}
              options={menu.map((m) => ({ value: m.id, label: `${m.name} · ${formatINR(m.pricePaise)}`, hint: m.category, textValue: m.name }))}
            />
            <Button size="md" onClick={() => setCustom({ name: "", price: "" })} disabled={custom !== null}>
              <Plus /> Custom item
            </Button>
          </div>
          {custom && (
            <div className="mt-2 grid gap-2 rounded-xl bg-hover/50 p-3 sm:grid-cols-[minmax(0,1fr)_8rem_auto]">
              <Input aria-label="Item name" placeholder="e.g. Gel removal" value={custom.name} onChange={(e) => setCustom({ ...custom, name: e.target.value })} autoFocus />
              <Input
                aria-label="Price in rupees"
                prefix="₹"
                inputMode="decimal"
                placeholder="0"
                value={custom.price}
                onChange={(e) => setCustom({ ...custom, price: e.target.value })}
                onKeyDown={(e) => e.key === "Enter" && addCustom()}
              />
              <div className="flex gap-1.5">
                <Button size="md" variant="primary" onClick={addCustom} disabled={custom.name.trim().length < 2 || rupeesToPaise(custom.price) === null}>
                  Add
                </Button>
                <Button size="md" variant="ghost" onClick={() => setCustom(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </Section>

        <Section icon={Percent} title="Discount" description={role === "owner" ? "Any amount." : `Up to ${frontDeskMaxDiscountPercent}% at the front desk.`} className="mb-4">
          <div className="grid gap-2 sm:grid-cols-[auto_10rem_minmax(0,1fr)]">
            <div className="flex rounded-lg border border-line p-0.5" role="group" aria-label="Discount type">
              {(["amount", "percent"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  aria-pressed={discountType === t}
                  onClick={() => {
                    setDiscountType(t);
                    setDiscountText("");
                  }}
                  className={cn("h-8 min-w-11 rounded-md px-3 text-[13px] font-medium text-muted", discountType === t && "bg-hover text-ink")}
                >
                  {t === "amount" ? "₹" : "%"}
                </button>
              ))}
            </div>
            <Input
              aria-label={discountType === "amount" ? "Discount in rupees" : "Discount percent"}
              prefix={discountType === "amount" ? "₹" : undefined}
              inputMode="decimal"
              placeholder="0"
              value={discountText}
              onChange={(e) => setDiscountText(e.target.value)}
            />
            <Input aria-label="Reason for the discount" placeholder="Reason (e.g. regular, touch-up)" value={discountReason} maxLength={120} onChange={(e) => setDiscountReason(e.target.value)} />
          </div>
        </Section>

        <Section icon={Check} title="Tip" description="Goes to the artist. Not part of the bill's value." className="mb-4">
          <div className="grid gap-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
            <Input aria-label="Tip in rupees" prefix="₹" inputMode="decimal" placeholder="0" value={tipText} onChange={(e) => setTipText(e.target.value)} />
            <Select aria-label="Tip for" value={tipStaffId} onValueChange={setTipStaffId} options={artists.map((a) => ({ value: a.id, label: a.name }))} />
          </div>
        </Section>
      </div>

      <div className="min-w-0 lg:sticky lg:top-4">
        <section className="card p-5">
          <h2 className="text-[14px] font-semibold">{BILL_TITLE[gstMode]}</h2>
          <p className="text-[12px] text-muted">{taxNote}</p>
          <dl className="mt-4 space-y-1.5 text-[13px]">
            <Row label="Subtotal" value={formatINR(bill.subtotalPaise)} />
            {bill.discountPaise > 0 && <Row label="Discount" value={`− ${formatINR(bill.discountPaise)}`} />}
            {gstMode === "regular" && (
              <>
                <Row label="Taxable value" value={formatINR(bill.taxablePaise)} muted />
                <Row label={`CGST ${GST_RATE_PERCENT / 2}%`} value={formatINR(bill.cgstPaise)} muted />
                <Row label={`SGST ${GST_RATE_PERCENT / 2}%`} value={formatINR(bill.sgstPaise)} muted />
              </>
            )}
            {bill.roundOffPaise !== 0 && (
              <Row label="Round off" value={`${bill.roundOffPaise > 0 ? "+" : "−"} ${formatINR(Math.abs(bill.roundOffPaise))}`} muted />
            )}
            <Row label="Bill total" value={formatINR(bill.totalPaise)} strong />
            {bill.paidOnlinePaise > 0 && <Row label="Paid online" value={`− ${formatINR(bill.paidOnlinePaise)}`} />}
            {bill.tipPaise > 0 && <Row label="Tip" value={`+ ${formatINR(bill.tipPaise)}`} />}
          </dl>
          <div className="mt-3 flex items-baseline justify-between border-t border-line pt-3">
            <span className="text-[13px] font-medium">To pay now</span>
            <span className="text-2xl font-semibold tracking-tight tabular-nums">{formatINR(Math.max(0, bill.duePaise))}</span>
          </div>

          {bill.duePaise > 0 && (
            <div className="mt-4 space-y-2">
              {COUNTER_METHODS.map((method) => (
                <div key={method} className="grid grid-cols-[3.5rem_minmax(0,1fr)_auto] items-center gap-2">
                  <span className="text-[13px] font-medium">{PAYMENT_LABEL[method]}</span>
                  <Input
                    aria-label={`${PAYMENT_LABEL[method]} amount`}
                    prefix="₹"
                    inputMode="decimal"
                    placeholder="0"
                    value={pay[method]}
                    onChange={(e) => setPay((p) => ({ ...p, [method]: e.target.value }))}
                  />
                  <Button size="sm" variant="ghost" onClick={() => rest(method)} aria-label={`Put the rest on ${PAYMENT_LABEL[method]}`}>
                    Rest
                  </Button>
                </div>
              ))}
              {cashPaise > 0 && (
                <Field label="Cash received (for change)" className="pt-1">
                  <Input prefix="₹" inputMode="decimal" placeholder={paiseToRupeesInput(cashPaise)} value={cashReceived} onChange={(e) => setCashReceived(e.target.value)} />
                </Field>
              )}
              {change !== null && (
                <p className={cn("text-[13px] font-medium tabular-nums", change < 0 ? "text-danger" : "text-success")}>
                  {change < 0 ? `${formatINR(-change)} short` : `Give back ${formatINR(change)}`}
                </p>
              )}
            </div>
          )}

          {problems.length > 0 && (
            <ul className="mt-4 space-y-1 text-[12px] text-muted">
              {problems.map((p) => (
                <li key={p}>• {p}</li>
              ))}
            </ul>
          )}
          {error && (
            <Alert size="app" tone="danger" className="mt-4">
              {error}
            </Alert>
          )}
          <Button variant="primary" size="lg" block className="mt-4" loading={busy} disabled={problems.length > 0} onClick={close}>
            Close bill · {formatINR(bill.totalPaise)}
          </Button>
          <p className="mt-2 text-center text-[12px] text-muted">The visit is marked completed. A closed bill can only be voided by the owner.</p>
        </section>
      </div>
    </div>
  );
}

function Row({ label, value, muted, strong }: { label: string; value: string; muted?: boolean; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-3", muted && "text-muted", strong && "font-semibold")}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

function ClosedCard({ closed, booking }: { closed: Closed; booking: AdminBooking }) {
  // Only shown after a click, so the browser's location is there to read.
  const url = new URL(closed.receiptPath, window.location.origin).toString();
  const phone = toE164(booking.customer.phone);
  const text = `Hi ${booking.customer.name.split(" ")[0]}, thank you for visiting! Your bill ${closed.number} (${formatINR(closed.totalPaise)}): ${url}`;
  return (
    <section className="card mx-auto max-w-md p-6 text-center">
      <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-success/10 text-success">
        <Check className="size-6" aria-hidden />
      </span>
      <h2 className="mt-3 text-[15px] font-semibold">Bill closed</h2>
      <p className="mt-1 text-[13px] text-muted">
        {closed.number} · {formatINR(closed.totalPaise)} · {booking.customer.name}
      </p>
      <div className="mt-5 grid gap-2">
        <Button asChild variant="primary" size="md">
          <a href={closed.receiptPath} target="_blank" rel="noopener">
            <ExternalLink /> Open receipt to print
          </a>
        </Button>
        {phone && (
          <Button asChild size="md">
            <a href={`https://wa.me/${phone.slice(1)}?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer">
              <MessageCircle /> Send on WhatsApp
            </a>
          </Button>
        )}
        <Button asChild size="md" variant="ghost">
          <Link href={`/admin/today?date=${booking.date}&studio=${booking.location.id}`}>Back to calendar</Link>
        </Button>
      </div>
    </section>
  );
}
