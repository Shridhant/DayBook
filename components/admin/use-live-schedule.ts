"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Keeps the day calendar current without a reload: polls the day's fingerprint
 * (GET /api/admin/schedule/version) while the tab is visible, and refreshes the page's server data
 * when it changes. Polling, not a socket: it survives Nginx/Cloudflare and Supabase's pooler
 * (no LISTEN/NOTIFY), and a few small requests a minute per open calendar is nothing.
 */

const POLL_MS = 15_000;

export type LiveStatus = "live" | "offline";

export function useLiveSchedule({ date, locationId, version, paused }: { date: string; locationId: string; version: string; paused: boolean }): LiveStatus {
  const router = useRouter();
  const [status, setStatus] = useState<LiveStatus>("live");
  /** The newest version we've seen or asked the server to render. */
  const known = useRef(version);
  /** A change arrived mid-drag or mid-confirm: refresh once that's over, never under the user's hand. */
  const stale = useRef(false);
  const pausedRef = useRef(paused);
  const inFlight = useRef(false);

  useEffect(() => {
    known.current = version;
  }, [version]);

  const check = useCallback(async () => {
    if (document.visibilityState !== "visible" || inFlight.current) return;
    inFlight.current = true;
    try {
      const response = await fetch(`/api/admin/schedule/version?date=${date}&studio=${locationId}`, { cache: "no-store" });
      if (!response.ok) throw new Error(String(response.status));
      const { version: remote } = (await response.json()) as { version: string };
      setStatus("live");
      if (remote === known.current) return;
      known.current = remote;
      if (pausedRef.current) stale.current = true;
      else router.refresh();
    } catch {
      setStatus("offline");
    } finally {
      inFlight.current = false;
    }
  }, [date, locationId, router]);

  useEffect(() => {
    pausedRef.current = paused;
    if (!paused && stale.current) {
      stale.current = false;
      router.refresh();
    }
  }, [paused, router]);

  useEffect(() => {
    const timer = setInterval(() => void check(), POLL_MS);
    // Back from another tab, a locked phone or a dropped connection: catch up straight away.
    const onWake = () => void check();
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("online", onWake);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("online", onWake);
    };
  }, [check]);

  return status;
}
