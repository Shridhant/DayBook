"use client";

import { useEffect, useState } from "react";
import { useIsClient } from "@/lib/use-is-client";

/** The time now in ms, ticking every 30s; null during server rendering and hydration (AGENTS.md §5). */
export function useClock(): number | null {
  const isClient = useIsClient();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return isClient ? now : null;
}

/** A "free around" time still to come; before hydration, trust the server's. */
export function upcoming(freeAt: string | null, now: number | null): Date | null {
  if (!freeAt) return null;
  const at = new Date(freeAt);
  return now === null || at.getTime() > now ? at : null;
}
