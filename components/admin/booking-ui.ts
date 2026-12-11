import type { BookingStatus } from "@/lib/booking-status";

/** Shared labels/tones for booking status across admin screens. */
export const STATUS_LABEL: Record<BookingStatus, string> = {
  pending: "Awaiting payment",
  confirmed: "Confirmed",
  completed: "Completed",
  no_show: "No-show",
  cancelled: "Cancelled",
  expired: "Expired",
};

export const STATUS_TONE: Record<BookingStatus, "neutral" | "accent" | "success" | "warning" | "danger"> = {
  pending: "warning",
  confirmed: "accent",
  completed: "success",
  no_show: "danger",
  cancelled: "neutral",
  expired: "neutral",
};

export const SOURCE_LABEL = { online: "Online", walk_in: "Walk-in", phone: "Phone" } as const;

/** Why a date has no times (availability `closedReason`). */
export const CLOSED_TEXT: Record<string, string> = {
  past: "That date has passed.",
  outside_window: "That date is too far ahead.",
  closed: "The studio is closed that day.",
  no_staff: "No artist does all of these services.",
};
