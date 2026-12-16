import { useEffect, useState } from "react";

/** Free start times from GET /api/admin/availability, shared by "New booking" and "Move booking". */

export type AdminSlot = { minutes: number; label: string; freeStaff: number };

export type SlotsQuery = {
  locationId: string;
  date: string;
  serviceIds: string[];
  staffId?: string;
  /** A booking being moved: its own time doesn't block the new one. */
  ignoreBookingId?: string;
  /** Bump to load again (e.g. after "someone just took that slot"). */
  refresh?: number;
};

type Loaded = { key: string; slots?: AdminSlot[]; closedReason?: string | null; error?: string };

export function useAdminSlots(query: SlotsQuery | null) {
  const key = query ? JSON.stringify(query) : null;
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!key || !query) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ studio: query.locationId, date: query.date, services: query.serviceIds.join(",") });
    if (query.staffId) params.set("staff", query.staffId);
    if (query.ignoreBookingId) params.set("ignore", query.ignoreBookingId);
    fetch(`/api/admin/availability?${params}`, { signal: controller.signal })
      .then(async (r) => {
        const data = await r.json();
        if (!r.ok) throw new Error(data?.message ?? "Couldn't load times.");
        setLoaded({ key, slots: data.slots, closedReason: data.closedReason });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setLoaded({ key, error: error instanceof Error ? error.message : "Couldn't load times." });
      });
    return () => controller.abort();
    // Everything in `query` is captured in `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const current = loaded?.key === key ? loaded : null;
  return { loading: key !== null && !current, slots: current?.slots, closedReason: current?.closedReason ?? null, error: current?.error };
}
