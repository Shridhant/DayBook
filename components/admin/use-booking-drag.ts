import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import type { AdminBooking } from "@/server/admin/bookings";

/**
 * Pointer dragging for bookings on the day calendar. A mouse drag starts after a few pixels (so a
 * click still opens the booking); on touch you hold the block first, so a quick swipe still
 * scrolls the calendar. Near the edges the calendar scrolls by itself. Escape cancels.
 * The calendar supplies the geometry and the rules; this hook only tracks the pointer.
 */

export type DragTarget = { staffId: string; startMin: number; problem: string | null };
export type DragState = DragTarget & { booking: AdminBooking };

type Options = {
  canDrag: (booking: AdminBooking) => boolean;
  scroller: RefObject<HTMLElement | null>;
  /** The artist column under the pointer, or null between columns. */
  columnAt: (clientX: number) => string | null;
  /** Where the block would land: `topY` is where its top edge would be on screen. */
  target: (booking: AdminBooking, staffId: string, topY: number) => DragTarget;
  onDrop: (booking: AdminBooking, target: DragTarget) => void;
};

const MOUSE_SLOP = 4;
const TOUCH_SLOP = 8;
const TOUCH_HOLD_MS = 350;
/** Autoscroll zone and speed (px per frame). The top zone starts below the sticky artist names. */
const EDGE = 40;
const HEADER = 48;
const SPEED = 10;

type Press = {
  booking: AdminBooking;
  pointerId: number;
  touch: boolean;
  startX: number;
  startY: number;
  x: number;
  y: number;
  /** Pointer distance from the block's top edge. */
  grab: number;
  active: boolean;
  staffId: string;
  result: DragTarget | null;
  timer?: number;
  frame?: number;
  release: () => void;
};

export function useBookingDrag(options: Options) {
  const opts = useRef(options);
  useEffect(() => {
    opts.current = options;
  });
  const [drag, setDrag] = useState<DragState | null>(null);
  const press = useRef<Press | null>(null);
  const lastDragEnd = useRef(0);

  // Leaving the page mid-drag mustn't leave listeners behind.
  useEffect(() => () => press.current?.release(), []);

  function update(p: Press) {
    const o = opts.current;
    p.staffId = o.columnAt(p.x) ?? p.staffId;
    const result = o.target(p.booking, p.staffId, p.y - p.grab);
    p.result = result;
    setDrag((d) =>
      d && d.staffId === result.staffId && d.startMin === result.startMin && d.problem === result.problem ? d : { ...result, booking: p.booking },
    );
  }

  function autoscroll(p: Press) {
    const el = opts.current.scroller.current;
    if (el && p.active) {
      const r = el.getBoundingClientRect();
      const dy = p.y < r.top + HEADER + EDGE ? -SPEED : p.y > r.bottom - EDGE ? SPEED : 0;
      const dx = p.x < r.left + EDGE ? -SPEED : p.x > r.right - EDGE ? SPEED : 0;
      if (dx || dy) {
        el.scrollBy(dx, dy);
        update(p);
      }
    }
    p.frame = requestAnimationFrame(() => autoscroll(p));
  }

  function activate(p: Press) {
    p.active = true;
    document.documentElement.style.cursor = "grabbing";
    if (p.touch) navigator.vibrate?.(8);
    update(p);
    autoscroll(p);
  }

  function end(p: Press, commit: boolean) {
    p.release();
    if (press.current === p) press.current = null;
    if (!p.active) return;
    lastDragEnd.current = Date.now();
    setDrag(null);
    if (commit && p.result) opts.current.onDrop(p.booking, p.result);
  }

  function onPointerDown(booking: AdminBooking, event: ReactPointerEvent<HTMLElement>) {
    if (event.button !== 0 || press.current || !opts.current.canDrag(booking)) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const p: Press = {
      booking,
      pointerId: event.pointerId,
      touch: event.pointerType === "touch",
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      grab: event.clientY - rect.top,
      active: false,
      staffId: booking.staffId,
      result: null,
      release: () => {},
    };

    const move = (e: PointerEvent) => {
      if (e.pointerId !== p.pointerId) return;
      p.x = e.clientX;
      p.y = e.clientY;
      if (!p.active) {
        const moved = Math.hypot(p.x - p.startX, p.y - p.startY);
        if (p.touch) {
          if (moved > TOUCH_SLOP) end(p, false); // a swipe: let the calendar scroll
          return;
        }
        if (moved < MOUSE_SLOP) return;
        activate(p);
        return;
      }
      update(p);
    };
    const up = (e: PointerEvent) => e.pointerId === p.pointerId && end(p, true);
    const cancel = (e: PointerEvent) => e.pointerId === p.pointerId && end(p, false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && end(p, false);
    // Once a touch drag has started, the finger moves the booking, not the page.
    const touchMove = (e: TouchEvent) => p.active && e.cancelable && e.preventDefault();
    // A long press would otherwise open the browser's menu.
    const contextMenu = (e: Event) => e.preventDefault();

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    window.addEventListener("touchmove", touchMove, { passive: false });
    window.addEventListener("contextmenu", contextMenu);
    p.release = () => {
      window.clearTimeout(p.timer);
      if (p.frame) cancelAnimationFrame(p.frame);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
      window.removeEventListener("touchmove", touchMove);
      window.removeEventListener("contextmenu", contextMenu);
      document.documentElement.style.cursor = "";
    };
    if (p.touch) p.timer = window.setTimeout(() => activate(p), TOUCH_HOLD_MS);
    press.current = p;
  }

  /** A click right after a drag is the end of the drag, not "open this booking". */
  function wasJustDragged() {
    return Date.now() - lastDragEnd.current < 300;
  }

  return { drag, onPointerDown, wasJustDragged };
}
