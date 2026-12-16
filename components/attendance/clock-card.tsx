"use client";

import { LogIn, LogOut, MapPinOff } from "lucide-react";
import { useState } from "react";
import { adminFetch, useMutation } from "@/components/admin/admin-kit";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { ClockAction, OwnAttendance } from "@/server/attendance";
import { currentFix } from "@/lib/geolocation";
import type { Fix, Place } from "@/lib/attendance";
import { formatDuration, formatInstantTime } from "@/lib/time";

/** What the person is told after tapping: anything the owner will see, they see too. */
function doneMessage(action: ClockAction, place: Place) {
  const done = action === "in" ? "Clocked in" : "Clocked out";
  if (place === "away") return `${done}. You seem to be away from the studio, and the owner can see that.`;
  if (place === "off" || place === "unsure") return `${done}. Your location couldn't be checked, and the owner can see that.`;
  return done;
}

/**
 * Clock in / Clock out for the person signed in (artists and the front desk). The phone's location
 * is read once, on the tap. Without it they can still clock in; it's only noted.
 */
export function ClockCard({ own }: { own: OwnAttendance }) {
  const { run, busy } = useMutation();
  const [locating, setLocating] = useState(false);
  const [noLocation, setNoLocation] = useState(false);
  const action: ClockAction = own.open ? "out" : "in";
  const label = action === "in" ? "Clock in" : "Clock out";

  async function save(fix: Fix | null) {
    setNoLocation(false);
    await run(
      () => adminFetch<{ place: Place }>("/api/attendance", { method: "POST", body: { action, fix } }),
      ({ place }) => doneMessage(action, place),
    );
  }

  async function tap() {
    if (!own.checksLocation) return save(null);
    setLocating(true);
    const fix = await currentFix();
    setLocating(false);
    if (fix) await save(fix);
    else setNoLocation(true);
  }

  return (
    <section aria-label="Attendance" className="card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[15px] font-semibold">
            {own.open ? `Clocked in at ${formatInstantTime(new Date(own.open.since))}` : own.finished ? "Clocked out" : "Not clocked in yet"}
          </p>
          <p className="text-xs text-muted">
            {own.open?.studio
              ? `At ${own.open.studio}`
              : own.finished || own.workedMin > 0
                ? `${formatDuration(own.workedMin)} worked ${own.open ? "earlier " : ""}today`
                : own.open
                  ? "Remember to clock out when you leave"
                  : "Tap when you arrive at the studio"}
          </p>
        </div>
        <Button variant={action === "in" ? "primary" : "secondary"} size="md" className="h-11 px-5" loading={busy || locating} onClick={tap}>
          {action === "in" ? <LogIn /> : <LogOut />} {label}
        </Button>
      </div>
      {noLocation && (
        <Alert
          size="app"
          tone="warning"
          className="mt-3"
          title="We couldn't get your location"
          action={
            <div className="flex flex-wrap gap-2">
              <Button size="md" className="h-11 px-4" onClick={tap} disabled={busy}>
                Try again
              </Button>
              <Button size="md" variant="ghost" className="h-11 px-4" onClick={() => save(null)} loading={busy}>
                <MapPinOff /> {label} without it
              </Button>
            </div>
          }
        >
          Allow location for this site in your browser&apos;s settings. You can also go on without it; the owner will see it wasn&apos;t checked.
        </Alert>
      )}
      {own.checksLocation && (
        <p className="mt-3 border-t border-line pt-3 text-xs text-muted">
          Your location is checked once, when you tap. You&apos;re not followed during the day, and only the distance from the studio is saved.
        </p>
      )}
    </section>
  );
}
