"use client";

import { ChevronDown, LogIn, LogOut, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { adminFetch, useMutation } from "@/components/admin/admin-kit";
import { Button } from "@/components/ui/button";
import { formatInstantTime, formatTime } from "@/lib/time";
import type { ClockAction, TeamMemberToday } from "@/server/attendance";
import { StatusChips, StretchText } from "./attendance-ui";

/** Who's in today. The front desk marks anyone without a phone; times go down as theirs. */

function MarkButton({ member, action, locationId }: { member: TeamMemberToday; action: ClockAction; locationId: string }) {
  const { run, busy } = useMutation();
  const mark = () =>
    run(
      () => adminFetch("/api/admin/attendance/mark", { method: "POST", body: { person: member.person, action, locationId } }),
      `${member.name} clocked ${action}`,
    );
  return (
    <Button size="md" className="max-sm:h-11 max-sm:px-4" loading={busy} onClick={mark} aria-label={`Clock ${member.name} ${action}`}>
      {action === "in" ? <LogIn /> : <LogOut />} Clock {action}
    </Button>
  );
}

/** "Due 11:00 am, next booking 11:30 am" */
function missingNote({ day, nextBookingAt }: TeamMemberToday) {
  return [day.state.dueAt !== null && `Due ${formatTime(day.state.dueAt)}`, nextBookingAt && `next booking ${formatInstantTime(new Date(nextBookingAt))}`].filter(Boolean).join(", ");
}

const isIn = (m: TeamMemberToday) => m.day.state.status === "in";

/** On the calendar: one quiet line while all is well, and whoever should be here but isn't. */
export function TeamStrip({ team, locationId }: { team: TeamMemberToday[]; locationId: string }) {
  const late = team.filter((m) => m.day.state.status === "missing");
  const count = (status: TeamMemberToday["day"]["state"]["status"], label: string) => {
    const n = team.filter((m) => m.day.state.status === status).length;
    return n ? `${n} ${label}` : null;
  };
  const line = [count("in", "in now"), count("expected", "not due yet"), count("done", "finished"), count("absent", "absent"), count("leave", "on leave")].filter(Boolean).join(" · ");
  return (
    <div className="mb-5 space-y-2">
      {late.length === 1 && (
        <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-warning/8 p-3 text-[13px]">
          <TriangleAlert aria-hidden className="size-4 shrink-0 text-warning" />
          <p className="min-w-0 flex-1">
            <span className="block font-medium">{late[0].name} isn&apos;t in yet</span>
            <span className="block text-muted">{missingNote(late[0])}</span>
          </p>
          <MarkButton member={late[0]} action="in" locationId={locationId} />
        </div>
      )}
      {/* One line until opened, so a list of names never pushes the calendar down. */}
      {late.length > 1 && (
        <details className="group overflow-hidden rounded-xl bg-warning/8 text-[13px]">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 p-3 outline-none focus-visible:ring-3 focus-visible:ring-accent/25 focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
            <TriangleAlert aria-hidden className="size-4 shrink-0 text-warning" />
            <span className="min-w-0 flex-1 font-medium">{late.length} artists aren&apos;t in yet</span>
            <span className="group-open:hidden">Show</span>
            <span className="hidden group-open:inline">Hide</span>
            <ChevronDown aria-hidden className="size-4 text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none" />
          </summary>
          <ul className="divide-y divide-line border-t border-line">
            {late.map((m) => (
              <li key={m.person.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="min-w-0">
                  <span className="block font-medium">{m.name}</span>
                  <span className="block text-muted">{missingNote(m)}</span>
                </span>
                <MarkButton member={m} action="in" locationId={locationId} />
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="flex flex-wrap items-center gap-x-2 px-1 text-xs text-muted">
        <span>
          <span className="font-medium text-ink">Team today:</span> {line || "nobody planned"}
        </span>
        <Link href="/admin/attendance" className="font-medium text-ink underline-offset-2 hover:underline">
          Attendance
        </Link>
      </p>
    </div>
  );
}

export function TeamTodayList({ team, locationId, selfId, several }: { team: TeamMemberToday[]; locationId: string; selfId: string; several: boolean }) {
  return (
    <ul className="card divide-y divide-line">
      {team.map((m) => (
        <li key={m.person.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-[13px]">
          <div className="min-w-0 flex-1 basis-40">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-medium">{m.name}</span>
              <StatusChips state={m.day.state} kind={m.person.kind} />
            </div>
            <div className="mt-0.5 text-muted">
              {m.day.stretches.map((s) => (
                <StretchText key={s.id} stretch={s} showStudio={several} />
              ))}
              {m.day.stretches.length === 0 &&
                (m.person.kind === "desk"
                  ? "Front desk"
                  : m.day.shift
                    ? [`Shift ${formatTime(m.day.shift.start)} – ${formatTime(m.day.shift.end % 1440)}`, m.nextBookingAt && `next booking ${formatInstantTime(new Date(m.nextBookingAt))}`].filter(Boolean).join(", ")
                    : "No shift today")}
            </div>
          </div>
          {/* Their own tap checks the location too, so they can't mark themselves here. */}
          {m.person.id === selfId ? <span className="text-xs text-muted">You</span> : <MarkButton member={m} action={isIn(m) ? "out" : "in"} locationId={locationId} />}
        </li>
      ))}
    </ul>
  );
}
