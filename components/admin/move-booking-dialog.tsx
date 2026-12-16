"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/calendar";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/input";
import { Select } from "@/components/ui/menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { formatDate, formatTime, isDateKey } from "@/lib/time";
import type { AdminBooking } from "@/server/admin/bookings";
import { CLOSED_TEXT } from "./booking-ui";
import { useAdminSlots } from "./use-admin-slots";

/** An artist the booking could move to. */
export type MoveArtist = {
  id: string;
  name: string;
  serviceIds: string[];
  /** Studios they work at; left out when the list is already one studio's. */
  locationIds?: string[];
};

export type MoveRequest = { date: string; startMinutes: number; staffId: string };

/** POST /api/admin/bookings/:id/move. Throws with the server's message; `retry` means the slot was just taken. */
export async function postMove(bookingId: string, target: MoveRequest): Promise<AdminBooking> {
  const response = await fetch(`/api/admin/bookings/${bookingId}/move`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(target),
  });
  const data = (await response.json().catch(() => null)) as { booking?: AdminBooking; message?: string } | null;
  if (!response.ok || !data?.booking) throw new Error(data?.message ?? "Couldn't move the booking.");
  return data.booking;
}

/** "Moved to Sat, 13 Dec, 4:30 pm with Riya. Asha gets the new time by email." */
export function movedToast(b: AdminBooking) {
  return {
    title: `Moved to ${formatDate(b.date)}, ${formatTime(b.startMin)}`,
    description: `With ${b.staffName}. ${b.customer.email ? `${b.customer.name} gets the new time by email.` : `Let ${b.customer.name} know.`}`,
    tone: "success" as const,
  };
}

/** The keyboard-friendly way to move a booking (and the only way to another day): artist, date, time. */
export function MoveBookingDialog({
  booking,
  artists,
  open,
  onOpenChange,
  onMoved,
}: {
  booking: AdminBooking;
  artists: MoveArtist[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMoved: (booking: AdminBooking) => void;
}) {
  const toast = useToast();
  const [date, setDate] = useState(booking.date);
  const [staffId, setStaffId] = useState(booking.staffId);
  const [slot, setSlot] = useState<number | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const serviceIds = [...new Set(booking.items.flatMap((i) => (i.serviceId ? [i.serviceId] : [])))];
  const serviceGone = booking.items.some((i) => !i.serviceId);
  // A move stays at the booking's studio: another studio may charge differently.
  const here = artists.filter((a) => !a.locationIds || a.locationIds.includes(booking.location.id) || a.id === booking.staffId);
  const qualified = here.filter((a) => serviceIds.every((id) => a.serviceIds.includes(id)));
  const times = useAdminSlots(
    open && !serviceGone && isDateKey(date) ? { locationId: booking.location.id, date, serviceIds, staffId, ignoreBookingId: booking.id, refresh } : null,
  );
  const isCurrent = (minutes: number) => date === booking.date && staffId === booking.staffId && minutes === booking.startMin;

  async function move() {
    if (slot === null) return;
    setBusy(true);
    setError(null);
    try {
      const moved = await postMove(booking.id, { date, startMinutes: slot, staffId });
      onMoved(moved);
      toast(movedToast(moved));
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't move the booking.");
      setSlot(null);
      setRefresh((r) => r + 1); // the slot may have just been taken: show what's free now
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent
        size="md"
        title="Move booking"
        description={`${booking.customer.name} · now ${formatDate(booking.date)}, ${formatTime(booking.startMin)} with ${booking.staffName}`}
        footer={
          <>
            <Button size="md" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button size="md" variant="primary" loading={busy} disabled={slot === null} onClick={move}>
              {slot === null ? "Pick a time" : `Move to ${formatTime(slot)}`}
            </Button>
          </>
        }
      >
        {serviceGone ? (
          <Alert size="app" tone="warning">
            A service on this booking has been removed from the menu, so it can&apos;t be moved. Cancel it and make a new booking instead.
          </Alert>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Artist">
                <Select
                  value={staffId}
                  onValueChange={(v) => {
                    setStaffId(v);
                    setSlot(null);
                  }}
                  options={qualified.map((a) => ({ value: a.id, label: a.name }))}
                />
              </Field>
              <Field label="Date">
                <DateField
                  value={date}
                  onChange={(d) => {
                    if (!d) return;
                    setDate(d);
                    setSlot(null);
                  }}
                />
              </Field>
            </div>

            <div className="min-h-24" aria-live="polite">
              {times.loading ? (
                <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
                  {Array.from({ length: 12 }, (_, i) => (
                    <Skeleton key={i} className="h-7" />
                  ))}
                </div>
              ) : times.error ? (
                <Alert size="app" tone="danger">
                  {times.error}
                </Alert>
              ) : times.closedReason ? (
                <p className="text-muted">{CLOSED_TEXT[times.closedReason] ?? "Not available."}</p>
              ) : !times.slots?.length ? (
                <p className="text-muted">No free times that day for this artist.</p>
              ) : (
                <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6" role="group" aria-label="New start time">
                  {times.slots.map((s) => (
                    <Button
                      key={s.minutes}
                      size="sm"
                      variant={slot === s.minutes ? "primary" : "secondary"}
                      aria-pressed={slot === s.minutes}
                      disabled={isCurrent(s.minutes)}
                      title={isCurrent(s.minutes) ? "Current time" : undefined}
                      onClick={() => setSlot(s.minutes)}
                      className="justify-center tabular-nums"
                    >
                      {s.label}
                    </Button>
                  ))}
                </div>
              )}
            </div>
            {error && (
              <Alert size="app" tone="danger">
                {error}
              </Alert>
            )}
            <p className="text-xs text-muted">
              Keeps the same services and prices.{" "}
              {booking.customer.email ? "The customer is emailed the new time with an updated calendar invite." : "No email on this booking: let the customer know."}
            </p>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
