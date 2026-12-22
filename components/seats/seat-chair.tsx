"use client";

import { motion, useReducedMotion } from "motion/react";
import { ICON_SPRING } from "@/lib/motion";
import type { SeatStatus } from "@/lib/seats";
import { cn } from "@/lib/utils";

/** Colours per status, shared by the admin board and the website. */
export const SEAT_COLOR: Record<SeatStatus, { chair: string; tile: string; dot: string }> = {
  free: { chair: "text-success", tile: "bg-success/8 border-success/25", dot: "bg-success" },
  occupied: { chair: "text-brand", tile: "bg-accent-soft border-brand/25", dot: "bg-brand" },
  break: { chair: "text-warning", tile: "bg-warning/8 border-warning/25", dot: "bg-warning" },
  out: { chair: "text-muted/45", tile: "bg-hover border-line", dot: "bg-muted" },
};

/**
 * A salon chair, coloured by its status. It gives a small bounce when the status changes (none
 * with reduced motion). Decorative: the status is always written next to it.
 */
export function SeatChair({ status, className }: { status: SeatStatus; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <motion.svg
      key={status}
      viewBox="0 0 64 64"
      aria-hidden
      className={cn("transition-colors duration-300", SEAT_COLOR[status].chair, className)}
      initial={reduce ? false : { scale: 0.86 }}
      animate={{ scale: 1 }}
      transition={ICON_SPRING}
    >
      <rect x="17" y="5" width="30" height="30" rx="11" fill="currentColor" opacity="0.5" />
      <rect x="22" y="10" width="20" height="18" rx="7" fill="currentColor" opacity="0.35" />
      <rect x="7" y="26" width="11" height="17" rx="5.5" fill="currentColor" opacity="0.8" />
      <rect x="46" y="26" width="11" height="17" rx="5.5" fill="currentColor" opacity="0.8" />
      <rect x="13" y="32" width="38" height="12" rx="6" fill="currentColor" />
      <rect x="29" y="44" width="6" height="9" fill="currentColor" opacity="0.55" />
      <rect x="17" y="53" width="30" height="5" rx="2.5" fill="currentColor" opacity="0.55" />
    </motion.svg>
  );
}
