"use client";

import { useEffect, useState } from "react";
import { istToday, toIst } from "@/lib/time";
import { useIsClient } from "@/lib/use-is-client";

/** IST minutes now, ticking every minute, when `date` is today; null on other days and before hydration. */
export function useNowMinutes(date: string): number | null {
  const isClient = useIsClient();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  if (!isClient) return null;
  const ist = toIst(now);
  return ist.date === date && date === istToday(now) ? ist.minutes : null;
}
