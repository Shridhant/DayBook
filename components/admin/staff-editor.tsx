"use client";

import { CalendarClock, CalendarDays, CalendarOff, ChevronLeft, ChevronRight, Copy, Pencil, Plus, Search, Trash2, Undo2, X } from "lucide-react";
import Link from "next/link";
import { useId, useMemo, useState, type ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Avatar } from "@/components/ui/avatar";
import { Chip, StatusPill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/calendar";
import { ConfirmDialog, Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Select } from "@/components/ui/menu";
import { Tabs } from "@/components/ui/tabs";
import { Checkbox, Switch } from "@/components/ui/toggle";
import {
  formatDate,
  formatDuration,
  formatLeaveRange,
  formatTime,
  formatWeekdayShort,
  istToday,
  istDayRange,
  timeToMinutes,
  weekdayOf,
  type DateKey,
} from "@/lib/time";
import { cn } from "@/lib/utils";
import type { LocationOption } from "@/server/admin/locations";
import type { AdminCategory, AdminService } from "@/server/admin/services-admin";
import type { StaffDetail } from "@/server/admin/staff-admin";
import { STATUS_LABEL } from "./booking-ui";
import { adminFetch, ClashDialog, ClashList, ImageUpload, useMutation, type Clash } from "./admin-kit";
import { studioLabel } from "./location-switcher";
import { TimeSelect } from "./time-select";

/**
 * One artist at a glance: who they are, how their next week looks and what's coming up, with
 * their services, hours, leave and visibility as summary cards. Every change happens in a dialog
 * (or a switch), so the page itself never sits half-edited. Front desk: read-only except leave.
 */

// Monday-first, as the salon reads a week. Values are Postgres weekdays (0 = Sunday).
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Where they work for these hours: an artist can be at one studio some days and another on others. */
type Range = { start: string; end: string; locationId: string };
type Week = Record<number, Range[]>;

/** "11:00" → "11 am", "20:30" → "8:30 pm". */
const shortTime = (hhmm: string) => (hhmm === "24:00" ? "midnight" : formatTime(timeToMinutes(hhmm)).replace(":00", ""));
const rangeLabel = (r: { start: string; end: string }) => `${shortTime(r.start)} – ${shortTime(r.end)}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** A day on the calendar of the studio they work at then (the sidebar may be on another one). */
const calendarHref = (date: DateKey | null, ranges: Range[]) => {
  const query = new URLSearchParams({ ...(date && { date }), ...(ranges[0] && { studio: ranges[0].locationId }) }).toString();
  return `/admin/today${query && `?${query}`}`;
};
const firstName = (name: string) => name.split(" ")[0];

function weekOf(staff: StaffDetail): Week {
  return Object.fromEntries(WEEK.map((d) => [d, staff.shifts.filter((s) => s.weekday === d).map(({ start, end, locationId }) => ({ start, end, locationId }))]));
}

/** A date's hours: its own if it has any set, else the usual week's. */
const hoursOn = (staff: StaffDetail, week: Week, date: DateKey): Range[] => staff.dayHours.find((d) => d.date === date)?.shifts ?? week[weekdayOf(date)];

const shiftMinutes = (ranges: Range[]) => ranges.reduce((t, r) => t + timeToMinutes(r.end) - timeToMinutes(r.start), 0);

/** Opening a dialog bumps its key, so every opening starts from the saved values. */
function useDialog() {
  const [state, setState] = useState({ open: false, key: 0 });
  return {
    open: state.open,
    key: state.key,
    show: () => setState((s) => ({ open: true, key: s.key + 1 })),
    setOpen: (open: boolean) => setState((s) => ({ ...s, open })),
  };
}

export function StaffEditor({
  staff,
  categories,
  services,
  canEdit,
  studios,
  several,
}: {
  staff: StaffDetail;
  categories: AdminCategory[];
  services: AdminService[];
  canEdit: boolean;
  studios: LocationOption[];
  /** The salon has several studios, so hours say where. */
  several: boolean;
}) {
  const profile = useDialog();
  const skills = useDialog();
  const hours = useDialog();
  const leave = useDialog();
  const day = useDialog();
  const week = useMemo(() => weekOf(staff), [staff]);
  const todayHours = hoursOn(staff, week, staff.week[0].date);
  const online = isOnline(staff, week);
  const workDays = WEEK.filter((d) => week[d].length > 0).length;

  return (
    <div className="mx-auto max-w-6xl">
      <Link href="/admin/staff" className="inline-flex items-center gap-1 text-xs text-muted hover:text-ink">
        <ChevronLeft className="size-3.5" aria-hidden />
        Artists
      </Link>

      <section className="card mt-3 p-5">
        <div className="flex flex-col gap-5 md:flex-row md:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-4">
            <Avatar name={staff.name} src={staff.photoPath} size="xl" className="ring-4 ring-hover" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-xl font-semibold tracking-tight">{staff.name}</h2>
                <StatusPill tone={staff.active && online ? "success" : "neutral"}>{!staff.active ? "Not bookable" : online ? "Bookable" : "Front desk only"}</StatusPill>
              </div>
              <p className="mt-0.5 truncate text-[13px] text-muted">{staff.specialties || "No specialties yet"}</p>
              <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-[13px]">
                <HeaderFact label="Upcoming" value={plural(staff.upcomingBookings, "booking")} />
                <HeaderFact label="Works" value={workDays ? `${workDays} days a week` : "No hours set"} />
                <HeaderFact label="Services" value={`${staff.serviceIds.length} of ${services.length}`} />
              </dl>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 md:justify-end">
            <Button asChild size="md">
              <Link href={calendarHref(null, todayHours.length ? todayHours : WEEK.flatMap((d) => week[d]))}>
                <CalendarDays /> Calendar
              </Link>
            </Button>
            {canEdit && (
              <Button size="md" onClick={profile.show}>
                <Pencil /> Edit profile
              </Button>
            )}
            <Button size="md" variant="primary" onClick={leave.show}>
              <CalendarOff /> Add leave
            </Button>
          </div>
        </div>
      </section>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-4">
          <WeekCard staff={staff} week={week} />
          <ComingUpCard staff={staff} />
        </div>
        <div className="min-w-0 space-y-4">
          <ServicesCard staff={staff} categories={categories} services={services} onEdit={canEdit ? skills.show : undefined} />
          <HoursCard week={week} studios={several ? studios : []} onEdit={canEdit ? hours.show : undefined} />
          <DayHoursCard staff={staff} studios={several ? studios : []} onAdd={day.show} />
          <LeaveCard staff={staff} onAdd={leave.show} />
          <VisibilityCard staff={staff} week={week} studios={studios} several={several} canEdit={canEdit} />
        </div>
      </div>

      {canEdit && (
        <>
          <ProfileDialog key={`p${profile.key}`} staff={staff} open={profile.open} onOpenChange={profile.setOpen} />
          <ServicesDialog
            key={`s${skills.key}`}
            staff={staff}
            categories={categories}
            services={services}
            open={skills.open}
            onOpenChange={skills.setOpen}
          />
          <HoursDialog key={`h${hours.key}`} staff={staff} week={week} studios={studios} open={hours.open} onOpenChange={hours.setOpen} />
        </>
      )}
      <DayHoursDialog key={`d${day.key}`} staff={staff} week={week} studios={studios} several={several} open={day.open} onOpenChange={day.setOpen} />
      <LeaveDialog key={`l${leave.key}`} staff={staff} open={leave.open} onOpenChange={leave.setOpen} />
    </div>
  );
}

function HeaderFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex gap-1.5">
      <dt className="text-muted">{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>
  );
}

/* ---------- Cards ---------- */

function Card({ title, meta, action, children, className }: { title: string; meta?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("card p-4", className)}>
      <header className="mb-3 flex min-h-7 items-center justify-between gap-3">
        <h3 className="text-[13px] font-semibold">
          {title}
          {meta && <span className="ml-1.5 font-normal text-muted tabular-nums">{meta}</span>}
        </h3>
        {action}
      </header>
      {children}
    </section>
  );
}

function EditButton({ onClick, label = "Edit" }: { onClick: () => void; label?: string }) {
  return (
    <Button size="sm" variant="ghost" className="-mr-1.5" onClick={onClick}>
      {label}
    </Button>
  );
}

/** Today and the next six days: hours, leave and how full each day is. A day opens the calendar. */
function WeekCard({ staff, week }: { staff: StaffDetail; week: Week }) {
  const days = staff.week.map((d) => {
    const ranges = hoursOn(staff, week, d.date);
    const span = istDayRange(d.date);
    const away = staff.leave.find((l) => new Date(l.startsAt) < span.end && new Date(l.endsAt) > span.start);
    const wholeDay = away ? new Date(away.startsAt) <= span.start && new Date(away.endsAt) >= span.end : false;
    const capacity = shiftMinutes(ranges);
    return { ...d, ranges, away: Boolean(away), wholeDay, capacity, share: capacity ? Math.min(1, d.bookedMinutes / capacity) : 0 };
  });
  const booked = days.reduce((t, d) => t + d.bookedMinutes, 0);
  const capacity = days.reduce((t, d) => t + (d.wholeDay ? 0 : d.capacity), 0);
  const bookings = days.reduce((t, d) => t + d.bookings, 0);

  return (
    <Card
      title="Next 7 days"
      meta={capacity ? `${plural(bookings, "booking")} · ${Math.round((booked / capacity) * 100)}% booked` : undefined}
    >
      <ol className="grid grid-cols-7 gap-1.5">
        {days.map((d, i) => {
          const off = d.ranges.length === 0 || d.wholeDay;
          return (
            <li key={d.date} className="min-w-0">
              <Link
                href={calendarHref(d.date, d.ranges)}
                aria-label={`${formatDate(d.date)}: ${off ? (d.wholeDay ? "on leave" : "day off") : `${plural(d.bookings, "booking")}, ${Math.round(d.share * 100)}% booked`}`}
                className={cn(
                  "group flex h-full flex-col items-center rounded-xl border px-1 pt-2 pb-2.5 text-center transition-colors outline-none hover:bg-hover/60 focus-visible:ring-3 focus-visible:ring-accent/25",
                  i === 0 ? "border-accent/40 bg-accent-soft/40" : "border-line",
                  d.away && "border-danger/25 bg-danger/5",
                )}
              >
                <span className={cn("text-[11px] font-medium", i === 0 ? "text-accent-hover" : "text-muted")}>{i === 0 ? "Today" : formatWeekdayShort(d.date)}</span>
                <span className="text-[17px] leading-6 font-semibold tabular-nums">{Number(d.date.slice(8))}</span>
                {/* How full the day is, as a short vertical gauge. */}
                <span aria-hidden className="mt-2 flex h-12 w-2.5 items-end overflow-hidden rounded-full bg-hover">
                  {!off && <span className="w-full rounded-full bg-chart-1 transition-[height] duration-500" style={{ height: `${Math.max(d.bookings ? 8 : 0, d.share * 100)}%` }} />}
                </span>
                <span className={cn("mt-2 text-[11px] tabular-nums", off ? "text-muted" : "font-medium")}>
                  {d.wholeDay ? "Leave" : off ? "Off" : d.bookings}
                </span>
                <span className="hidden truncate text-[10px] text-muted sm:block">
                  {d.wholeDay || off ? " " : d.away ? "part leave" : d.ranges.map((r) => shortTime(r.start)).join(", ")}
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

function dayLabel(date: DateKey, today: DateKey) {
  return date === today ? "Today" : formatDate(date);
}

function ComingUpCard({ staff }: { staff: StaffDetail }) {
  const today = staff.week[0]?.date ?? "";
  return (
    <Card
      title="Coming up"
      meta={staff.upcomingBookings > staff.nextBookings.length ? `next ${staff.nextBookings.length} of ${staff.upcomingBookings}` : undefined}
    >
      {staff.nextBookings.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-muted">Nothing booked yet.</p>
      ) : (
        <ul className="-mx-2">
          {staff.nextBookings.map((b) => (
            <li key={b.id}>
              <Link
                href={`/admin/today?date=${b.date}&booking=${b.id}`}
                className="group flex items-center gap-3 rounded-lg px-2 py-2 outline-none hover:bg-hover/60 focus-visible:bg-hover"
              >
                <span className="w-24 shrink-0 text-[12px] leading-4">
                  <span className="block font-medium">{dayLabel(b.date, today)}</span>
                  <span className="block text-muted tabular-nums">{formatTime(b.startMin)}</span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{b.customer}</span>
                  <span className="block truncate text-[12px] text-muted">
                    {b.services} · {formatDuration(b.endMin - b.startMin)}
                  </span>
                </span>
                {b.status === "pending" && <Chip tone="warning">{STATUS_LABEL.pending}</Chip>}
                <ChevronRight aria-hidden className="size-4 shrink-0 text-muted transition-transform duration-300 ease-site group-hover:translate-x-1" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function ServicesCard({
  staff,
  categories,
  services,
  onEdit,
}: {
  staff: StaffDetail;
  categories: AdminCategory[];
  services: AdminService[];
  onEdit?: () => void;
}) {
  const groups = categories
    .map((c) => ({ ...c, items: services.filter((s) => s.categoryId === c.id && staff.serviceIds.includes(s.id)) }))
    .filter((g) => g.items.length > 0);
  return (
    <Card title="Services" meta={`${staff.serviceIds.length}/${services.length}`} action={onEdit && <EditButton onClick={onEdit} />}>
      {groups.length === 0 ? (
        <p className="text-[13px] text-muted">None yet, so customers can&apos;t book {firstName(staff.name)}.</p>
      ) : (
        <div className="space-y-3">
          {groups.map((g) => (
            <div key={g.id}>
              <p className="mb-1.5 text-[11px] font-medium text-muted">{g.name}</p>
              <ul className="flex flex-wrap gap-1">
                {g.items.map((s) => (
                  <li key={s.id}>
                    <Chip className={s.active ? "text-ink" : "line-through"} title={s.active ? undefined : "Service is switched off"}>
                      {s.name}
                    </Chip>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

/** `studios`: empty for a one-studio salon. A studio this person can't see is "another studio". */
function HoursCard({ week, studios, onEdit }: { week: Week; studios: LocationOption[]; onEdit?: () => void }) {
  const place = (r: Range) => studios.find((l) => l.id === r.locationId)?.name ?? "another studio";
  return (
    <Card title="Weekly hours" action={onEdit && <EditButton onClick={onEdit} />}>
      <dl className="space-y-1.5 text-[13px]">
        {WEEK.map((d) => (
          <div key={d} className="flex justify-between gap-3">
            <dt className={week[d].length ? "font-medium" : "text-muted"}>{DAY_SHORT[d]}</dt>
            <dd className={cn("text-right tabular-nums", !week[d].length && "text-muted")}>
              {!week[d].length
                ? "Off"
                : studios.length === 0
                  ? week[d].map(rangeLabel).join(", ")
                  : week[d].map((r) => (
                      <span key={r.start} className="block">
                        {rangeLabel(r)} <span className="text-muted">· {place(r)}</span>
                      </span>
                    ))}
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/** Dates with their own hours. The undo button puts a date back to the usual week. */
function DayHoursCard({ staff, studios, onAdd }: { staff: StaffDetail; studios: LocationOption[]; onAdd: () => void }) {
  const { run, busy } = useMutation();
  const [undoing, setUndoing] = useState<{ date: DateKey; clashes: Clash[] } | null>(null);
  const place = (r: Range) => studios.find((l) => l.id === r.locationId)?.name ?? "another studio";

  const undo = (date: DateKey, force: boolean) =>
    run(
      () => adminFetch<{ saved: boolean; clashes: Clash[] }>(`/api/admin/staff/${staff.id}/days`, { method: "PUT", body: { date, shifts: null, force } }),
      (result) => {
        setUndoing(result.saved ? null : { date, clashes: result.clashes });
        return result.saved ? `Back to the usual hours on ${formatDate(date)}` : null;
      },
    );

  return (
    <Card
      title="Changed days"
      action={
        <Button size="sm" variant="ghost" className="-mr-1.5" onClick={onAdd}>
          <CalendarClock /> Change a day
        </Button>
      }
    >
      {staff.dayHours.length === 0 ? (
        <p className="text-[13px] text-muted">
          None. Use this for {studios.length > 1 ? "an extra day, different times, or filling in at another studio" : "an extra day or different times"}, without changing the usual week.
        </p>
      ) : (
        <ul className="-mx-2">
          {staff.dayHours.map((d) => (
            <li key={d.date} className="group flex items-center gap-2 rounded-lg py-1.5 pr-1 pl-2 hover:bg-hover/60">
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-accent" />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium">{formatDate(d.date)}</span>
                {d.shifts.length === 0 && <span className="block text-xs text-muted">Not working</span>}
                {d.shifts.map((r) => (
                  <span key={r.start} className="block text-xs text-muted tabular-nums">
                    {rangeLabel(r)}
                    {studios.length > 0 && ` · ${place(r)}`}
                  </span>
                ))}
              </span>
              <Button
                variant="ghost"
                size="icon"
                disabled={busy}
                aria-label={`Back to the usual hours on ${formatDate(d.date)}`}
                title="Back to the usual hours"
                className="opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
                onClick={() => undo(d.date, false)}
              >
                <Undo2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <ClashDialog
        clashes={undoing?.clashes ?? null}
        title="There are bookings in those hours"
        description={`${firstName(staff.name)} doesn't usually work then. Go back to the usual hours anyway?`}
        busy={busy}
        onCancel={() => setUndoing(null)}
        onConfirm={() => undoing && undo(undoing.date, true)}
      />
    </Card>
  );
}

function LeaveCard({ staff, onAdd }: { staff: StaffDetail; onAdd: () => void }) {
  const { run } = useMutation();
  const [removing, setRemoving] = useState<StaffDetail["leave"][number] | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  return (
    <Card
      title="Leave"
      action={
        <Button size="sm" variant="ghost" className="-mr-1.5" onClick={onAdd}>
          <Plus /> Add
        </Button>
      }
    >
      {staff.leave.length === 0 ? (
        <p className="text-[13px] text-muted">No upcoming leave.</p>
      ) : (
        <ul className="-mx-2">
          {staff.leave.map((l) => (
            <li key={l.id} className="group flex items-center gap-2 rounded-lg py-1.5 pr-1 pl-2 hover:bg-hover/60">
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-danger" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium tabular-nums">{formatLeaveRange(new Date(l.startsAt), new Date(l.endsAt))}</span>
                {l.reason && <span className="block truncate text-xs text-muted">{l.reason}</span>}
              </span>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Remove leave"
                className="opacity-60 group-hover:opacity-100 focus-visible:opacity-100"
                onClick={() => {
                  setRemoving(l);
                  setConfirmOpen(true);
                }}
              >
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Remove this leave?"
        description={removing ? `${formatLeaveRange(new Date(removing.startsAt), new Date(removing.endsAt))}. ${firstName(staff.name)} becomes bookable again for that time.` : undefined}
        confirmLabel="Remove leave"
        tone="danger"
        onConfirm={async () => {
          if (removing) await run(() => adminFetch(`/api/admin/leave/${removing.id}`, { method: "DELETE" }), "Leave removed");
        }}
      />
    </Card>
  );
}

/** Studios they work at, in the usual week or on a changed day. */
const studiosOf = (staff: StaffDetail, week: Week) => new Set([...WEEK.flatMap((d) => week[d]), ...staff.dayHours.flatMap((d) => d.shifts)].map((r) => r.locationId));

/** Customers can pick them online somewhere. */
function isOnline(staff: StaffDetail, week: Week) {
  const studios = [...studiosOf(staff, week)];
  return studios.length === 0 ? staff.onlineOffAt.length === 0 : studios.some((id) => !staff.onlineOffAt.includes(id));
}

/** The switches save straight away; stopping every booking asks first if some are still to come. */
function VisibilityCard({ staff, week, studios, several, canEdit }: { staff: StaffDetail; week: Week; studios: LocationOption[]; several: boolean; canEdit: boolean }) {
  const { run, busy } = useMutation();
  const [confirmOff, setConfirmOff] = useState(false);
  const save = (patch: { active?: boolean; showOnWebsite?: boolean }, message: string) =>
    run(() => adminFetch(`/api/admin/staff/${staff.id}`, { method: "PATCH", body: patch }), message);
  const setOnline = (l: LocationOption, online: boolean) =>
    run(
      () => adminFetch(`/api/admin/staff/${staff.id}/online`, { method: "PUT", body: { locationId: l.id, online } }),
      `${online ? "Bookable online" : "No longer bookable online"}${several ? ` at ${l.name}` : ""}`,
    );
  const worksAt = studiosOf(staff, week);

  return (
    <Card title="Visibility">
      <div className="divide-y divide-line">
        {studios.map((l) => {
          const noHours = several && !worksAt.has(l.id);
          return (
            <SwitchRow
              key={l.id}
              label={several ? `Bookable online at ${l.name}` : "Bookable online"}
              hint={noHours ? "No hours there yet, so nobody can book them there." : "When off, only the front desk can book them."}
              checked={staff.active && !noHours && !staff.onlineOffAt.includes(l.id)}
              disabled={!canEdit || busy || !staff.active || noHours}
              onChange={(on) => setOnline(l, on)}
            />
          );
        })}
        <SwitchRow
          label="Takes bookings"
          hint="Turn off for someone who has left: nobody can book them."
          checked={staff.active}
          disabled={!canEdit || busy}
          onChange={(on) => (on || staff.upcomingBookings === 0 ? save({ active: on }, on ? "Taking bookings" : "No longer takes bookings") : setConfirmOff(true))}
        />
        <SwitchRow
          label="On the website"
          hint="Shown in the team section."
          checked={staff.showOnWebsite}
          disabled={!canEdit || busy}
          onChange={(on) => save({ showOnWebsite: on }, on ? "Shown on the website" : "Hidden from the website")}
        />
      </div>
      {!canEdit && <p className="mt-2 text-xs text-muted">Only the owner can change these.</p>}
      <ConfirmDialog
        open={confirmOff}
        onOpenChange={setConfirmOff}
        title={`Stop all bookings for ${firstName(staff.name)}?`}
        description={`${plural(staff.upcomingBookings, "upcoming booking")} stay on the calendar; reassign them if ${firstName(staff.name)} is leaving.`}
        confirmLabel="Turn off"
        tone="danger"
        onConfirm={async () => {
          await save({ active: false }, "No longer takes bookings");
        }}
      />
    </Card>
  );
}

function SwitchRow({ label, hint, checked, disabled, onChange }: { label: string; hint: string; checked: boolean; disabled: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className={cn("flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0", disabled && "cursor-default")}>
      <span className="min-w-0">
        <span className="block text-[13px] font-medium">{label}</span>
        <span className="block text-xs text-muted">{hint}</span>
      </span>
      <Switch checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </label>
  );
}

/* ---------- Dialogs ---------- */

type DialogProps = { staff: StaffDetail; open: boolean; onOpenChange: (open: boolean) => void };

function Footer({
  form,
  onCancel,
  busy,
  disabled,
  label,
  cancelLabel = "Cancel",
  tone,
}: {
  form: string;
  onCancel: () => void;
  busy: boolean;
  disabled?: boolean;
  label: string;
  cancelLabel?: string;
  tone?: "warning";
}) {
  return (
    <>
      <Button size="md" variant="ghost" onClick={onCancel} disabled={busy}>
        {cancelLabel}
      </Button>
      <Button size="md" variant="primary" type="submit" form={form} loading={busy} disabled={disabled} className={tone === "warning" ? "bg-warning hover:bg-warning/90" : undefined}>
        {label}
      </Button>
    </>
  );
}

/** A clash preview inside a dialog: the bookings a change would strand, before saving anyway. */
function ClashNotice({ clashes, what }: { clashes: Clash[]; what: string }) {
  return (
    <div className="space-y-2">
      <Alert size="app" tone="warning" title={`${plural(clashes.length, "booking")} ${clashes.length === 1 ? "falls" : "fall"} ${what}`}>
        Saving anyway keeps them on the calendar. Move them or let the customers know.
      </Alert>
      <ClashList clashes={clashes} />
    </div>
  );
}

function ProfileDialog({ staff, open, onOpenChange }: DialogProps) {
  const { run, busy } = useMutation();
  const formId = useId();
  const initial = { name: staff.name, specialties: staff.specialties ?? "", bio: staff.bio ?? "", photo: staff.photoPath };
  const [form, setForm] = useState(initial);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);

  async function save() {
    const ok = await run(
      () =>
        adminFetch(`/api/admin/staff/${staff.id}`, {
          method: "PATCH",
          body: { name: form.name, specialties: form.specialties, bio: form.bio, photoPath: form.photo },
        }),
      "Profile saved",
    );
    if (ok) onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent
        title="Edit profile"
        description="Shown in the team section of the website."
        footer={<Footer form={formId} onCancel={() => onOpenChange(false)} busy={busy} disabled={!dirty || form.name.trim().length < 2} label="Save profile" />}
      >
        <form
          id={formId}
          className="grid gap-5 sm:grid-cols-[112px_minmax(0,1fr)]"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <ImageUpload kind="staff" value={form.photo} onChange={(img) => set({ photo: img?.path ?? null })} label="Add photo" className="w-28" />
          <div className="space-y-3">
            <Field label="Name">
              <Input value={form.name} maxLength={60} autoComplete="off" onChange={(e) => set({ name: e.target.value })} />
            </Field>
            <Field label="Specialties" hint="A few words, shown under their name">
              <Input value={form.specialties} maxLength={120} onChange={(e) => set({ specialties: e.target.value })} placeholder="Extensions, nail art" />
            </Field>
            <Field label="Short bio" hint="Optional">
              <Textarea rows={3} value={form.bio} maxLength={600} onChange={(e) => set({ bio: e.target.value })} />
            </Field>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ServicesDialog({ staff, categories, services, open, onOpenChange }: DialogProps & { categories: AdminCategory[]; services: AdminService[] }) {
  const { run, busy } = useMutation();
  const formId = useId();
  const [selected, setSelected] = useState<string[]>(staff.serviceIds);
  const [query, setQuery] = useState("");
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const dirty = [...selected].sort().join() !== [...staff.serviceIds].sort().join();
  const needle = query.trim().toLowerCase();

  async function save() {
    const ok = await run(() => adminFetch(`/api/admin/staff/${staff.id}/skills`, { method: "PUT", body: { serviceIds: selected } }), "Services saved");
    if (ok) onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent
        title="Services"
        description={`Customers can only book ${firstName(staff.name)} for these. ${selected.length} of ${services.length} selected.`}
        size="lg"
        footer={<Footer form={formId} onCancel={() => onOpenChange(false)} busy={busy} disabled={!dirty} label="Save services" />}
      >
        <form
          id={formId}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="relative">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a service" aria-label="Find a service" type="search" className="pl-8" />
          </div>
          <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
            {categories.map((c) => {
              const all = services.filter((s) => s.categoryId === c.id);
              const list = needle ? all.filter((s) => s.name.toLowerCase().includes(needle)) : all;
              if (!list.length) return null;
              const every = all.every((s) => selected.includes(s.id));
              return (
                <div key={c.id}>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <p className="text-xs font-medium text-muted">
                      {c.name} <span className="tabular-nums">· {all.filter((s) => selected.includes(s.id)).length}/{all.length}</span>
                    </p>
                    <button
                      type="button"
                      className="rounded px-1 text-xs text-muted hover:text-ink"
                      onClick={() => setSelected((sel) => (every ? sel.filter((id) => !all.some((s) => s.id === id)) : [...new Set([...sel, ...all.map((s) => s.id)])]))}
                    >
                      {every ? "Clear" : "All"}
                    </button>
                  </div>
                  {list.map((s) => (
                    <label key={s.id} className="-mx-2 flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-hover">
                      <Checkbox checked={selected.includes(s.id)} onCheckedChange={() => toggle(s.id)} />
                      <span className={cn("min-w-0 flex-1 truncate", !s.active && "text-muted")}>{s.name}</span>
                      {!s.active && <span className="text-[11px] text-muted">Switched off</span>}
                    </label>
                  ))}
                </div>
              );
            })}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** From, to, and the studio when there's a choice. */
function RangeFields({ label, range, studios, onChange, onRemove }: { label: string; range: Range; studios: LocationOption[]; onChange: (range: Range) => void; onRemove?: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <TimeSelect value={range.start} onChange={(start) => onChange({ ...range, start })} aria-label={`${label} start`} className="w-28" />
      <span className="text-muted">–</span>
      <TimeSelect value={range.end} min={range.start} onChange={(end) => onChange({ ...range, end })} aria-label={`${label} end`} className="w-28" />
      {studios.length > 1 && (
        <Select
          value={range.locationId}
          onValueChange={(locationId) => onChange({ ...range, locationId })}
          options={studios.map((l) => ({ value: l.id, label: studioLabel(l) }))}
          aria-label={`${label} studio`}
          className="w-36"
        />
      )}
      {onRemove && (
        <Button variant="ghost" size="icon" aria-label="Remove this range" onClick={onRemove}>
          <X />
        </Button>
      )}
    </div>
  );
}

const MAX_RANGES = 3;

/**
 * One date's own hours; the usual week stays as it is. Someone kept to one studio sees and changes
 * only that studio's hours (the server leaves the others alone).
 */
function DayHoursDialog({ staff, week, studios, several, open, onOpenChange }: DialogProps & { week: Week; studios: LocationOption[]; several: boolean }) {
  const { run, busy } = useMutation();
  const formId = useId();
  const [date, setDate] = useState<DateKey | "">("");
  const [ranges, setRanges] = useState<Range[]>([]);
  const [clashes, setClashes] = useState<Clash[] | null>(null);
  const mine = (list: Range[]) => list.filter((r) => studios.some((l) => l.id === r.locationId));
  const current = date ? hoursOn(staff, week, date) : [];
  const elsewhere = current.filter((r) => !mine([r]).length);
  const dirty = JSON.stringify(ranges) !== JSON.stringify(mine(current));
  const home = WEEK.flatMap((d) => mine(week[d]))[0]?.locationId ?? studios[0]?.id ?? "";
  const place = (r: Range) => (several ? ` · ${studios.find((l) => l.id === r.locationId)?.name ?? "another studio"}` : "");
  const usual = date ? week[weekdayOf(date)] : [];

  function pick(next: DateKey | "") {
    setDate(next);
    setRanges(next ? mine(hoursOn(staff, week, next)) : []);
  }

  async function save() {
    const force = clashes !== null;
    let saved = false;
    await run(
      () => adminFetch<{ saved: boolean; clashes: Clash[] }>(`/api/admin/staff/${staff.id}/days`, { method: "PUT", body: { date, shifts: ranges, force } }),
      (result) => {
        saved = result.saved;
        setClashes(result.saved ? null : result.clashes);
        return result.saved ? "Hours changed for that day" : null;
      },
    );
    if (saved) onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent
        title="Change a day"
        description={`Hours for one date only. ${firstName(staff.name)}'s usual week stays the same.`}
        footer={
          clashes ? (
            <Footer form={formId} onCancel={() => setClashes(null)} cancelLabel="Go back" busy={busy} label="Save anyway" tone="warning" />
          ) : (
            <Footer form={formId} onCancel={() => onOpenChange(false)} busy={busy} disabled={!date || !dirty} label="Save this day" />
          )
        }
      >
        <form
          id={formId}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {clashes ? (
            <ClashNotice clashes={clashes} what="outside these hours" />
          ) : (
            <>
              <Field label="Date" hint={date ? `Usually ${usual.length ? usual.map((r) => `${rangeLabel(r)}${place(r)}`).join(", ") : "a day off"}` : undefined}>
                <DateField value={date} minDate={open ? istToday() : undefined} onChange={pick} />
              </Field>
              {date && (
                <div className="space-y-3 rounded-xl border border-line p-3">
                  <label className="flex items-center justify-between gap-3 text-[13px] font-medium">
                    Works this day
                    <Switch checked={ranges.length > 0} onCheckedChange={(on) => setRanges(on ? [{ start: "11:00", end: "20:00", locationId: home }] : [])} />
                  </label>
                  {ranges.map((r, i) => (
                    <RangeFields
                      key={i}
                      label={formatDate(date)}
                      range={r}
                      studios={studios}
                      onChange={(next) => setRanges(ranges.map((x, j) => (j === i ? next : x)))}
                      onRemove={ranges.length > 1 ? () => setRanges(ranges.filter((_, j) => j !== i)) : undefined}
                    />
                  ))}
                  {ranges.length > 0 && ranges.length < MAX_RANGES && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="-ml-1.5"
                      onClick={() => setRanges([...ranges, { start: ranges.at(-1)?.end ?? "16:00", end: "20:00", locationId: ranges.at(-1)?.locationId ?? home }])}
                    >
                      <Plus /> Add a range
                    </Button>
                  )}
                  {elsewhere.length > 0 && <p className="text-xs text-muted">Also at another studio {elsewhere.map(rangeLabel).join(", ")}. That stays the same.</p>}
                </div>
              )}
            </>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

function HoursDialog({ staff, week: saved, studios, open, onOpenChange }: DialogProps & { week: Week; studios: LocationOption[] }) {
  const { run, busy } = useMutation();
  const formId = useId();
  const [week, setWeek] = useState<Week>(saved);
  const [clashes, setClashes] = useState<Clash[] | null>(null);
  const dirty = JSON.stringify(week) !== JSON.stringify(saved);
  // A new range starts where they already work, or at the salon's first studio.
  const usual = WEEK.flatMap((d) => week[d])[0]?.locationId ?? studios[0]?.id ?? "";
  const setDay = (day: number, ranges: Range[]) => {
    setClashes(null);
    setWeek((w) => ({ ...w, [day]: ranges }));
  };
  const copyToWorkingDays = (from: number) => {
    setClashes(null);
    setWeek((w) => Object.fromEntries(WEEK.map((d) => [d, w[d].length ? w[from].map((r) => ({ ...r })) : w[d]])));
  };

  async function save() {
    const force = clashes !== null;
    let saved = false;
    await run(
      () =>
        adminFetch<{ saved: boolean; clashes: Clash[] }>(`/api/admin/staff/${staff.id}/shifts`, {
          method: "PUT",
          body: { shifts: WEEK.flatMap((weekday) => week[weekday].map((r) => ({ weekday, ...r }))), force },
        }),
      (result) => {
        saved = result.saved;
        setClashes(result.saved ? null : result.clashes);
        return result.saved ? "Hours saved" : null;
      },
    );
    if (saved) onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent
        title="Weekly hours"
        description={studios.length > 1 ? "Repeats every week. Add a second range for a break, or for hours at another studio." : "Repeats every week. Add a second range for a break."}
        size="lg"
        footer={
          clashes ? (
            <Footer form={formId} onCancel={() => setClashes(null)} cancelLabel="Go back" busy={busy} label="Save anyway" tone="warning" />
          ) : (
            <Footer form={formId} onCancel={() => onOpenChange(false)} busy={busy} disabled={!dirty} label="Save hours" />
          )
        }
      >
        <form
          id={formId}
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {clashes ? (
            <ClashNotice clashes={clashes} what="outside these hours" />
          ) : (
            <ul className="divide-y divide-line rounded-xl border border-line">
              {WEEK.map((day) => {
                const ranges = week[day];
                const works = ranges.length > 0;
                return (
                  <li key={day} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5">
                    <label className="flex w-32 items-center gap-2.5">
                      <Switch checked={works} onCheckedChange={(on) => setDay(day, on ? [{ start: "11:00", end: "20:00", locationId: usual }] : [])} aria-label={`Works on ${DAY[day]}`} />
                      <span className={works ? "font-medium" : "text-muted"}>{DAY[day]}</span>
                    </label>
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5">
                      {!works && <span className="text-[13px] text-muted">Day off</span>}
                      {ranges.map((r, i) => (
                        <RangeFields
                          key={i}
                          label={DAY[day]}
                          range={r}
                          studios={studios}
                          onChange={(next) => setDay(day, ranges.map((x, j) => (j === i ? next : x)))}
                          onRemove={ranges.length > 1 ? () => setDay(day, ranges.filter((_, j) => j !== i)) : undefined}
                        />
                      ))}
                    </div>
                    {works && (
                      <div className="flex gap-0.5">
                        {ranges.length < 3 && (
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Add a range on ${DAY[day]}`}
                            title="Add a range (for a break)"
                            onClick={() => setDay(day, [...ranges, { start: ranges.at(-1)?.end ?? "16:00", end: "20:00", locationId: ranges.at(-1)?.locationId ?? usual }])}
                          >
                            <Plus />
                          </Button>
                        )}
                        <Button variant="ghost" size="icon" aria-label={`Copy ${DAY[day]}'s hours to every working day`} title="Copy to every working day" onClick={() => copyToWorkingDays(day)}>
                          <Copy />
                        </Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

const LEAVE_REASONS = ["Holiday", "Sick", "Personal", "Training"];

function LeaveDialog({ staff, open, onOpenChange }: DialogProps) {
  const { run, busy } = useMutation();
  const formId = useId();
  const [kind, setKind] = useState<"days" | "hours">("days");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [startTime, setStartTime] = useState("14:00");
  const [endTime, setEndTime] = useState("17:00");
  const [reason, setReason] = useState("");
  const [clashes, setClashes] = useState<Clash[] | null>(null);
  const partDay = kind === "hours";
  const edit = <T,>(setter: (v: T) => void) => (v: T) => {
    setClashes(null);
    setter(v);
  };

  async function save() {
    const force = clashes !== null;
    let saved = false;
    await run(
      () =>
        adminFetch<{ saved: boolean; clashes: Clash[] }>(`/api/admin/staff/${staff.id}/leave`, {
          method: "POST",
          body: { startDate, endDate: partDay ? startDate : endDate || startDate, ...(partDay ? { startTime, endTime } : {}), reason, force },
        }),
      (result) => {
        saved = result.saved;
        setClashes(result.saved ? null : result.clashes);
        return result.saved ? "Leave added" : null;
      },
    );
    if (saved) onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent
        title={`Add leave for ${firstName(staff.name)}`}
        description="Approved straight away. Online booking stops for that time."
        footer={
          clashes ? (
            <Footer form={formId} onCancel={() => setClashes(null)} cancelLabel="Go back" busy={busy} label="Add anyway" tone="warning" />
          ) : (
            <Footer form={formId} onCancel={() => onOpenChange(false)} busy={busy} disabled={!startDate} label="Add leave" />
          )
        }
      >
        <form
          id={formId}
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {clashes ? (
            <ClashNotice clashes={clashes} what="in this leave" />
          ) : (
            <>
              <Tabs
                label="Length"
                items={[
                  { value: "days", label: "Whole days" },
                  { value: "hours", label: "Part of a day" },
                ]}
                value={kind}
                onValueChange={edit(setKind)}
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={partDay ? "Date" : "From"}>
                  <DateField value={startDate} onChange={edit(setStartDate)} />
                </Field>
                {partDay ? (
                  <div className="flex items-end gap-1.5">
                    <Field label="From" className="flex-1">
                      <TimeSelect value={startTime} onChange={edit(setStartTime)} />
                    </Field>
                    <Field label="To" className="flex-1">
                      <TimeSelect value={endTime} min={startTime} onChange={edit(setEndTime)} />
                    </Field>
                  </div>
                ) : (
                  <Field label="Until (inclusive)" hint="Leave empty for one day">
                    <DateField value={endDate} minDate={startDate || undefined} onChange={edit(setEndDate)} placeholder="Same day" clearable />
                  </Field>
                )}
              </div>
              <Field label="Reason" hint="Optional. Only the team sees it.">
                <Input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="Wedding, doctor…" />
              </Field>
              <div className="-mt-2 flex flex-wrap gap-1.5">
                {LEAVE_REASONS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setReason(r)}
                    className={cn(
                      "h-7 rounded-full border px-2.5 text-xs transition-colors",
                      reason === r ? "border-accent bg-accent-soft text-accent-hover" : "border-line text-muted hover:bg-hover hover:text-ink",
                    )}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}
