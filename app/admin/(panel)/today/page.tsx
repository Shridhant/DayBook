import { CalendarCheck, IndianRupee, ReceiptText, Users } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { PageBody, PageHeader } from "@/components/admin/admin-shell";
import { DayCalendar } from "@/components/admin/day-calendar";
import { DayNav } from "@/components/admin/day-nav";
import { FollowStudio } from "@/components/admin/location-switcher";
import { PauseBanner, PauseButton } from "@/components/admin/pause-bookings";
import { StudioSetupCard } from "@/components/admin/studio-setup";
import { WeekStrip } from "@/components/admin/week-strip";
import { ClockCard } from "@/components/attendance/clock-card";
import { TeamStrip } from "@/components/attendance/team-today";
import { Button } from "@/components/ui/button";
import { Stat, StatEm, StatMoney } from "@/components/ui/card";
import { formatINR } from "@/lib/money";
import { formatDate, isDateKey, istToday } from "@/lib/time";
import { requirePageUser } from "@/server/admin/auth";
import { bookingLocation, getDaySchedule } from "@/server/admin/bookings";
import { getAdminScope, getStudioSetup } from "@/server/admin/locations";
import { ATTENDANCE_ON, getOwnAttendance, getTeamToday } from "@/server/attendance";

export const metadata: Metadata = { title: "Calendar" };

export default async function CalendarPage({ searchParams }: PageProps<"/admin/today">) {
  const user = await requirePageUser(); // defence in depth: the layout gate already checked
  const { date: raw, booking: rawBooking, studio: rawStudio } = await searchParams;
  const today = istToday();
  const date = typeof raw === "string" && isDateKey(raw) ? raw : today;
  const scope = await getAdminScope(user);
  // ?booking=<id> (search, notifications, emails) opens that booking's panel, if it's on this day,
  // at whichever studio it belongs to; ?studio=<id> opens that studio (an artist's day there).
  const linked = scope.options.length > 1 && z.uuid().safeParse(rawBooking).success ? await bookingLocation(String(rawBooking)) : null;
  const studio = scope.options.find((l) => l.id === (linked ?? rawStudio)) ?? scope.current;
  const attendance = ATTENDANCE_ON && date === today;
  const [schedule, setup, team, own] = await Promise.all([
    getDaySchedule(date, studio.id),
    studio.active ? null : getStudioSetup(studio.id),
    attendance && studio.active ? getTeamToday(studio.id, { showPlaces: false }) : null,
    attendance && user.role === "receptionist" ? getOwnAttendance(user) : null,
  ]);
  const openStudios = scope.options.filter((l) => l.active);
  const openId = typeof rawBooking === "string" && schedule.bookings.some((b) => b.id === rawBooking) ? rawBooking : null;

  const live = schedule.bookings.filter((b) => b.status !== "cancelled");
  const onShift = schedule.staff.filter((s) => s.shifts.length > 0 && s.leave.length === 0).length;
  // Still to collect: visits not yet billed (a closed bill has been paid in full).
  const dueAtStudio = live
    .filter((b) => (b.status === "confirmed" || b.status === "completed") && !b.bill)
    .reduce((sum, b) => sum + Math.max(0, b.totalPaise - b.paidPaise), 0);
  const awaitingPayment = live.filter((b) => b.status === "pending").length;
  const refundsDue = schedule.bookings.filter((b) => b.refundDue).length;
  const toBill = schedule.bookings.filter((b) => b.toBill).length;

  return (
    <>
      <PageHeader
        title={date === today ? "Today" : formatDate(date, { year: true })}
        description={[scope.several && studio.name, date === today && formatDate(date, { year: true })].filter(Boolean).join(" · ") || undefined}
        actions={
          <>
            <DayNav date={date} today={today} basePath="/admin/today" />
            {studio.active && <PauseButton key={studio.id} studio={studio} studios={openStudios} today={today} />}
            <Button asChild variant="primary">
              <Link href={`/admin/bookings/new?date=${date}`}>New booking</Link>
            </Button>
          </>
        }
      />
      <PageBody>
        {studio.id !== scope.current.id && <FollowStudio locationId={studio.id} />}
        <PauseBanner studios={openStudios} several={scope.several} today={today} />
        {setup && <StudioSetupCard studio={studio} setup={setup} canEdit={user.role === "owner"} />}
        {own && !own.open && !own.finished && (
          <div className="mb-5">
            <ClockCard own={own} />
          </div>
        )}
        {team && <TeamStrip team={team} locationId={studio.id} />}
        <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat
            icon={CalendarCheck}
            label="Bookings"
            description={formatDate(date)}
            value={live.length}
            unit={date === today ? "booked today" : "booked"}
            footer={
              <>
                <StatEm>{awaitingPayment}</StatEm> awaiting payment
              </>
            }
            href={`/admin/bookings?from=${date}&to=${date}&sort=oldest${scope.options.length > 1 ? `&studio=${studio.id}` : ""}`}
          />
          <Stat
            icon={Users}
            tone="blue"
            label="Artists on shift"
            description={`Team of ${schedule.staff.length}`}
            value={onShift}
            total={schedule.staff.length}
            unit="working"
            footer={
              <>
                <StatEm>{schedule.staff.length - onShift}</StatEm> off
              </>
            }
            href="/admin/staff"
          />
          <Stat
            icon={IndianRupee}
            tone="orange"
            label="Due at the studio"
            description="Confirmed, not billed"
            value={<StatMoney paise={dueAtStudio} />}
            unit="still to collect"
            footer={
              toBill ? (
                <>
                  <StatEm>{toBill}</StatEm> done, not billed yet
                </>
              ) : (
                "Nothing done is waiting for a bill"
              )
            }
          />
          {date === today ? (
            <Stat
              icon={ReceiptText}
              tone="green"
              label="Taken today"
              description="Counter and online"
              value={<StatMoney paise={schedule.collectedTodayPaise + schedule.counterTodayPaise} />}
              unit="taken so far"
              footer={
                refundsDue ? (
                  <>
                    <StatEm>{refundsDue}</StatEm> refund due
                  </>
                ) : (
                  <>
                    <StatEm>{formatINR(schedule.counterTodayPaise)}</StatEm> counter · <StatEm>{formatINR(schedule.collectedTodayPaise)}</StatEm> online
                  </>
                )
              }
              href="/admin/money"
            />
          ) : (
            <Stat
              icon={ReceiptText}
              tone="purple"
              label="Refunds due"
              description="On this day"
              value={refundsDue}
              unit={refundsDue === 1 ? "refund due" : "refunds due"}
              footer="Paid online, then cancelled"
            />
          )}
        </div>
        <WeekStrip date={date} today={today} basePath="/admin/today" />
        <DayCalendar key={`${studio.id}:${date}:${openId ?? ""}`} schedule={schedule} initialSelectedId={openId} />
      </PageBody>
    </>
  );
}
