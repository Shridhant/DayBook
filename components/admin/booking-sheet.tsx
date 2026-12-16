"use client";

import { Ban, CalendarClock, Check, ChevronRight, ExternalLink, FileX, MessageCircle, Phone, ReceiptText, RotateCcw, Undo2, UserX } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Code, StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, Sheet, SheetContent } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/toggle";
import { useToast } from "@/components/ui/toast";
import { availableActions, canMove, type AdminAction } from "@/lib/booking-status";
import { formatINR } from "@/lib/money";
import { formatIndianMobile, toE164 } from "@/lib/phone";
import { formatDate, formatDuration, formatInstantTime, formatTime, toIst } from "@/lib/time";
import type { AdminBooking, AdminRefund } from "@/server/admin/bookings";
import { adminFetch } from "./admin-kit";
import { useShellUser } from "./admin-shell";
import { SOURCE_LABEL, STATUS_LABEL, STATUS_TONE } from "./booking-ui";
import { useAdminScope } from "./location-switcher";
import { MoveBookingDialog, type MoveArtist } from "./move-booking-dialog";

const ACTION_UI: Record<Exclude<AdminAction, "cancel">, { label: string; icon: typeof Check; variant: "primary" | "secondary" }> = {
  complete: { label: "Mark completed", icon: Check, variant: "primary" },
  no_show: { label: "No-show", icon: UserX, variant: "secondary" },
  reopen: { label: "Reopen", icon: RotateCcw, variant: "secondary" },
};

const DONE_MESSAGE: Record<AdminAction, string> = {
  complete: "Marked as completed",
  no_show: "Marked as no-show",
  cancel: "Booking cancelled",
  reopen: "Booking reopened",
};

async function patchBooking(id: string, body: { action: AdminAction; reason?: string }): Promise<AdminBooking> {
  const response = await fetch(`/api/admin/bookings/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => null)) as { booking?: AdminBooking; message?: string } | null;
  if (!response.ok || !data?.booking) throw new Error(data?.message ?? "Couldn't update the booking.");
  return data.booking;
}

type RefundResponse = { booking?: AdminBooking; refund?: { amountPaise: number; status: "creating" | "pending" }; message?: string; details?: { booking?: AdminBooking } };

/** Owner only. A rejected refund is still recorded, so the error carries the updated booking too. */
async function postRefund(id: string, body: { amount?: string; reason?: string }, onBooking: (b: AdminBooking) => void) {
  const response = await fetch(`/api/admin/bookings/${id}/refund`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => null)) as RefundResponse | null;
  const booking = data?.booking ?? data?.details?.booking;
  if (booking) onBooking(booking);
  if (!response.ok || !data?.refund) throw new Error(data?.message ?? "Couldn't refund. Nothing was sent to Razorpay.");
  return data.refund;
}

const REFUND_STATUS: Record<AdminRefund["status"], { label: string; tone: "neutral" | "accent" | "success" | "danger" }> = {
  creating: { label: "Sending to Razorpay", tone: "neutral" },
  pending: { label: "On its way", tone: "accent" },
  processed: { label: "Refunded", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
};

function RefundList({ refunds }: { refunds: AdminRefund[] }) {
  return (
    <section>
      <h3 className="label">Refunds</h3>
      <ul className="space-y-2">
        {refunds.map((r) => {
          const at = new Date(r.createdAt);
          const ui = REFUND_STATUS[r.status];
          return (
            <li key={r.id} className="flex items-start justify-between gap-3">
              <span className="min-w-0">
                <span className={r.status === "failed" ? "text-muted line-through tabular-nums" : "font-medium tabular-nums"}>{formatINR(r.amountPaise)}</span>
                <span className="block text-xs text-muted">
                  {formatDate(toIst(at).date)}, {formatInstantTime(at)}
                  {r.source === "auto" && " · automatic (customer cancelled)"}
                  {r.source === "dashboard" && " · from the Razorpay dashboard"}
                  {r.reason && r.source === "admin" && ` · ${r.reason}`}
                </span>
                {r.failureReason && <span className="block text-xs text-danger">{r.failureReason}</span>}
              </span>
              <StatusPill tone={ui.tone}>{ui.label}</StatusPill>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Side panel with a booking's details and the actions its status allows. `artists` (bookable
 * artists with their services) turns on "Move".
 */
export function BookingSheet({
  booking,
  artists,
  onClose,
  onUpdated,
}: {
  booking: AdminBooking | null;
  artists?: MoveArtist[];
  onClose: () => void;
  onUpdated: (booking: AdminBooking) => void;
}) {
  const toast = useToast();
  const isOwner = useShellUser()?.role === "owner";
  const scope = useAdminScope();
  // A customer's history covers every studio, but a login kept to one only acts on its own.
  const readOnly = Boolean(booking && !scope.options.some((l) => l.id === booking.location.id));
  const [busy, setBusy] = useState<AdminAction | "refund" | "void" | null>(null);
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [refundWithCancel, setRefundWithCancel] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const [refundAmount, setRefundAmount] = useState("");
  const [refundReason, setRefundReason] = useState("");
  // Bumped on each open, so the dialog starts fresh (current date and artist) every time.
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveKey, setMoveKey] = useState(0);

  function refundToast(refund: { amountPaise: number; status: "creating" | "pending" }) {
    toast({
      title: refund.status === "pending" ? `Refund of ${formatINR(refund.amountPaise)} started` : "Refund sent to Razorpay",
      description:
        refund.status === "pending"
          ? "It reaches the customer in 5–7 working days."
          : "Razorpay hasn't confirmed it yet. This booking updates when it does.",
      tone: "success",
    });
  }

  async function run(action: AdminAction, extra?: { reason?: string }) {
    if (!booking) return;
    setBusy(action);
    try {
      const updated = await patchBooking(booking.id, { action, ...extra });
      onUpdated(updated);
      toast({ title: DONE_MESSAGE[action], description: `${updated.code} · ${updated.customer.name}`, tone: "success" });
      setCancelOpen(false);
      setReason("");
      if (action === "cancel" && refundWithCancel && updated.paidPaise > 0) {
        setRefundWithCancel(false);
        setBusy("refund");
        refundToast(await postRefund(updated.id, { reason: extra?.reason || "Cancelled" }, onUpdated));
      }
    } catch (error) {
      toast({ title: "Couldn't update", description: error instanceof Error ? error.message : undefined, tone: "error" });
    } finally {
      setBusy(null);
    }
  }

  async function refund() {
    if (!booking) return;
    setBusy("refund");
    try {
      refundToast(await postRefund(booking.id, { amount: refundAmount, reason: refundReason }, onUpdated));
      setRefundOpen(false);
      setRefundReason("");
    } catch (error) {
      toast({ title: "Refund failed", description: error instanceof Error ? error.message : undefined, tone: "error" });
    } finally {
      setBusy(null);
    }
  }

  /** Owner only: the bill shows as void and the visit can be checked out again. */
  async function voidBill() {
    if (!booking?.bill) return;
    setBusy("void");
    try {
      const { booking: updated } = await adminFetch<{ booking: AdminBooking }>(`/api/admin/bills/${booking.bill.id}/void`, {
        method: "POST",
        body: { reason: voidReason },
      });
      onUpdated(updated);
      toast({ title: `Bill ${booking.bill.number} voided`, description: "Check the visit out again to make a new bill.", tone: "success" });
      setVoidOpen(false);
      setVoidReason("");
    } catch (error) {
      toast({ title: "Couldn't void the bill", description: error instanceof Error ? error.message : undefined, tone: "error" });
    } finally {
      setBusy(null);
    }
  }

  // The sheet only renders after a click (client-side), so reading the clock here is safe.
  const now = new Date();
  const allowed = booking && !readOnly ? availableActions(booking.status, new Date(booking.startsAt), now) : [];
  // The front desk finishes a visit by checking it out (which marks it completed). A billed visit
  // can't be reopened until the owner voids its bill.
  const canCheckOut = Boolean(booking && !readOnly && !booking.bill && (allowed.includes("complete") || booking.status === "completed"));
  const actions = allowed.filter((a) => a !== "complete" && !(a === "reopen" && booking?.bill));
  const noShowLater = !readOnly && booking?.status === "confirmed" && new Date(booking.startsAt) > now;
  const movable = Boolean(booking && !readOnly && artists && canMove(booking.status));
  // Paid twice on a booking that stands: only the extra goes back, not the booking amount as well.
  const paidExtra = Boolean(booking && booking.status !== "cancelled" && booking.refundDue && booking.paidPaise > booking.amountDueNowPaise);
  const refundSuggestion = booking ? (paidExtra ? booking.paidPaise - booking.amountDueNowPaise : booking.paidPaise) : 0;
  const dueAtStudio = booking ? Math.max(0, booking.totalPaise - booking.paidPaise) : 0;
  const phoneE164 = booking ? toE164(booking.customer.phone) : null;
  const profileHref = booking ? `/admin/customers/${booking.customer.id}` : "";
  const onProfile = usePathname() === profileHref;

  return (
    <>
      <Sheet open={booking !== null} onOpenChange={(open) => !open && onClose()}>
        {booking && (
          <SheetContent side="right" title={`Booking ${booking.code}`} className="w-[min(400px,92vw)]">
            <div className="space-y-5">
              <div className="flex flex-wrap items-center gap-2">
                <Code>{booking.code}</Code>
                <StatusPill tone={STATUS_TONE[booking.status]}>{STATUS_LABEL[booking.status]}</StatusPill>
                <span className="text-[12px] text-muted">{SOURCE_LABEL[booking.source]}</span>
              </div>

              {booking.refundDue && (
                <Alert size="app" tone="warning" title="Refund due">
                  {paidExtra
                    ? `The customer paid twice. The extra ${formatINR(refundSuggestion)} is due back to them.`
                    : `${formatINR(refundSuggestion)} was paid online and is due back to the customer.`}
                  {!isOwner && " Ask the owner to refund it."}
                </Alert>
              )}

              <section>
                <p className="text-[15px] font-semibold">
                  {formatDate(booking.date)}, {formatTime(booking.startMin)} – {formatTime(booking.endMin)}
                </p>
                <p className="text-muted">
                  with {booking.staffName}
                  {scope.several && ` at ${booking.location.name}`}
                </p>
                {readOnly && <p className="mt-1 text-[12px] text-muted">That studio&apos;s front desk looks after this booking.</p>}
              </section>

              <section className="card p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{booking.customer.name}</p>
                    <p className="text-muted tabular-nums">{formatIndianMobile(booking.customer.phone)}</p>
                  </div>
                  {!onProfile && (
                    <Button asChild size="sm" variant="ghost" className="-mr-1 shrink-0">
                      <Link href={profileHref}>
                        Profile <ChevronRight />
                      </Link>
                    </Button>
                  )}
                </div>
                {phoneE164 && (
                  <div className="mt-2 flex gap-1.5">
                    <Button asChild size="sm">
                      <a href={`tel:${phoneE164}`}>
                        <Phone /> Call
                      </a>
                    </Button>
                    <Button asChild size="sm">
                      <a href={`https://wa.me/${phoneE164.slice(1)}`} target="_blank" rel="noopener noreferrer">
                        <MessageCircle /> WhatsApp
                      </a>
                    </Button>
                  </div>
                )}
              </section>

              <section>
                <h3 className="label">Services</h3>
                <ul className="space-y-1">
                  {booking.items.map((item, i) => (
                    <li key={i} className="flex justify-between gap-3">
                      <span>
                        {item.name} <span className="text-muted">· {formatDuration(item.durationMin)}</span>
                      </span>
                      <span className="tabular-nums">{formatINR(item.pricePaise)}</span>
                    </li>
                  ))}
                </ul>
                <dl className="mt-3 space-y-1 border-t border-line pt-3">
                  <div className="flex justify-between">
                    <dt className="text-muted">Total</dt>
                    <dd className="tabular-nums">{formatINR(booking.totalPaise)}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted">Paid online</dt>
                    <dd className="tabular-nums">{formatINR(booking.paidPaise)}</dd>
                  </div>
                  {!booking.bill && (
                    <div className="flex justify-between font-medium">
                      <dt>Due at the studio</dt>
                      <dd className="tabular-nums">{formatINR(booking.status === "cancelled" ? 0 : dueAtStudio)}</dd>
                    </div>
                  )}
                </dl>
              </section>

              {booking.bill && (
                <section className="card p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[12px] text-muted">Billed</p>
                      <p className="font-medium">
                        <span className="font-mono text-[12px]">{booking.bill.number}</span> · <span className="tabular-nums">{formatINR(booking.bill.totalPaise)}</span>
                      </p>
                      {booking.bill.tipPaise > 0 && <p className="text-[12px] text-muted">Tip {formatINR(booking.bill.tipPaise)}</p>}
                    </div>
                    <div className="flex shrink-0 gap-1.5">
                      <Button asChild size="sm">
                        <a href={booking.bill.receiptPath} target="_blank" rel="noopener">
                          <ExternalLink /> Receipt
                        </a>
                      </Button>
                      {isOwner && (
                        <Button size="sm" variant="ghost" onClick={() => setVoidOpen(true)} disabled={busy !== null}>
                          <FileX /> Void
                        </Button>
                      )}
                    </div>
                  </div>
                </section>
              )}
              {booking.toBill && <p className="text-[12px] font-medium text-warning">Marked done, not billed yet.</p>}

              {booking.notes && (
                <section>
                  <h3 className="label">Customer notes</h3>
                  <p className="whitespace-pre-wrap">{booking.notes}</p>
                </section>
              )}
              {booking.refunds.length > 0 && <RefundList refunds={booking.refunds} />}

              {booking.cancelReason && (
                <section>
                  <h3 className="label">Cancellation reason</h3>
                  <p>{booking.cancelReason}</p>
                </section>
              )}

              {(actions.length > 0 || movable || canCheckOut || (isOwner && booking.paidPaise > 0)) && (
                <div className="flex flex-wrap gap-1.5 border-t border-line pt-4">
                  {canCheckOut && (
                    <Button asChild variant="primary" size="md">
                      <Link href={`/admin/bookings/${booking.id}/checkout`}>
                        <ReceiptText /> Check out
                        {booking.status === "confirmed" && dueAtStudio > 0 && <span className="tabular-nums opacity-80">· {formatINR(dueAtStudio)}</span>}
                      </Link>
                    </Button>
                  )}
                  {movable && (
                    <Button
                      size="md"
                      disabled={busy !== null}
                      onClick={() => {
                        setMoveKey((k) => k + 1);
                        setMoveOpen(true);
                      }}
                    >
                      <CalendarClock /> Move
                    </Button>
                  )}
                  {actions.map((action) => {
                    if (action === "cancel") {
                      return (
                        <Button key={action} variant="danger" size="md" onClick={() => setCancelOpen(true)} disabled={busy !== null}>
                          <Ban /> {booking.status === "pending" ? "Release hold" : "Cancel booking"}
                        </Button>
                      );
                    }
                    const ui = ACTION_UI[action];
                    const Icon = ui.icon;
                    return (
                      <Button
                        key={action}
                        variant={ui.variant}
                        size="md"
                        loading={busy === action}
                        disabled={busy !== null && busy !== action}
                        onClick={() => run(action)}
                      >
                        {busy !== action && <Icon />} {ui.label}
                      </Button>
                    );
                  })}
                  {noShowLater && (
                    <p className="w-full text-[12px] text-muted">
                      {canCheckOut ? "No-show can be marked once it starts." : "You can check it out on the day, and mark a no-show once it starts."}
                    </p>
                  )}
                  {isOwner && booking.paidPaise > 0 && (
                    <Button
                      size="md"
                      variant={booking.refundDue ? "primary" : "secondary"}
                      disabled={busy !== null}
                      loading={busy === "refund" && !refundOpen}
                      onClick={() => {
                        setRefundAmount(String(refundSuggestion / 100));
                        setRefundOpen(true);
                      }}
                    >
                      <Undo2 /> Refund
                    </Button>
                  )}
                </div>
              )}
            </div>
          </SheetContent>
        )}
      </Sheet>

      {booking && artists && (
        <MoveBookingDialog
          key={`${booking.id}:${moveKey}`}
          booking={booking}
          artists={artists}
          open={moveOpen}
          onOpenChange={setMoveOpen}
          onMoved={onUpdated}
        />
      )}

      <Dialog open={cancelOpen} onOpenChange={(open) => !busy && setCancelOpen(open)}>
        {booking && (
          <DialogContent
            size="sm"
            title={booking.status === "pending" ? "Release this hold?" : "Cancel this booking?"}
            description={`${booking.customer.name} · ${formatDate(booking.date)}, ${formatTime(booking.startMin)}. The slot becomes free for others.`}
            footer={
              <>
                <Button size="md" onClick={() => setCancelOpen(false)} disabled={busy !== null}>
                  Keep booking
                </Button>
                <Button
                  size="md"
                  variant="primary"
                  className="bg-danger hover:bg-danger/90"
                  loading={busy === "cancel"}
                  onClick={() => run("cancel", { reason })}
                >
                  {booking.status === "pending" ? "Release hold" : "Cancel booking"}
                </Button>
              </>
            }
          >
            {booking.paidPaise > 0 &&
              (isOwner ? (
                <label className="flex items-start gap-2 rounded-lg border border-line p-3">
                  <Checkbox className="mt-0.5" checked={refundWithCancel} onCheckedChange={(v) => setRefundWithCancel(v === true)} />
                  <span>
                    Also refund the {formatINR(booking.paidPaise)} paid online
                    <span className="block text-xs text-muted">Leave unticked to keep it (e.g. a late cancellation). You can refund later.</span>
                  </span>
                </label>
              ) : (
                <Alert size="app" tone="warning">
                  {formatINR(booking.paidPaise)} was paid online. It will be marked as a refund due for the owner.
                </Alert>
              ))}
            <Field label="Reason (optional)" hint="Visible to the team only">
              <Textarea value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
            </Field>
          </DialogContent>
        )}
      </Dialog>
      <Dialog open={voidOpen} onOpenChange={(open) => busy !== "void" && setVoidOpen(open)}>
        {booking?.bill && (
          <DialogContent
            size="sm"
            title={`Void bill ${booking.bill.number}?`}
            description="The bill stays on record marked VOID (its number isn't reused). The visit can then be checked out again with a new bill."
            footer={
              <>
                <Button size="md" onClick={() => setVoidOpen(false)} disabled={busy === "void"}>
                  Keep bill
                </Button>
                <Button
                  size="md"
                  variant="primary"
                  className="bg-danger hover:bg-danger/90"
                  loading={busy === "void"}
                  disabled={voidReason.trim().length < 3}
                  onClick={voidBill}
                >
                  Void bill
                </Button>
              </>
            }
          >
            <Field label="Reason" hint="Kept with the bill, e.g. wrong payment method or wrong services">
              <Input value={voidReason} maxLength={200} onChange={(e) => setVoidReason(e.target.value)} autoFocus />
            </Field>
          </DialogContent>
        )}
      </Dialog>
      <Dialog open={refundOpen} onOpenChange={(open) => busy !== "refund" && setRefundOpen(open)}>
        {booking && (
          <DialogContent
            size="sm"
            title="Refund this booking?"
            description={`${booking.customer.name} · ${booking.code}. ${formatINR(booking.paidPaise)} paid online can be refunded.`}
            footer={
              <>
                <Button size="md" onClick={() => setRefundOpen(false)} disabled={busy === "refund"}>
                  Cancel
                </Button>
                <Button size="md" variant="primary" loading={busy === "refund"} onClick={refund}>
                  Refund ₹{refundAmount || "0"}
                </Button>
              </>
            }
          >
            <Alert size="app">
              It goes back to the card, UPI account, bank or wallet the customer paid with, in 5–7 working days. A refund can&apos;t be
              undone.
            </Alert>
            <Field label="Amount (₹)" hint={`Up to ${formatINR(booking.paidPaise)}`}>
              <Input inputMode="decimal" value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} />
            </Field>
            <Field label="Reason (optional)" hint="Visible to the team only">
              <Input value={refundReason} maxLength={300} onChange={(e) => setRefundReason(e.target.value)} placeholder="Salon cancelled, goodwill…" />
            </Field>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}
