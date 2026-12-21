import type { Metadata } from "next";
import { PageBody, PageHeader } from "@/components/admin/admin-shell";
import { DayNav } from "@/components/admin/day-nav";
import { SeatBoard } from "@/components/admin/seat-board";
import { WeekStrip, weekStart } from "@/components/admin/week-strip";
import { fillShare } from "@/lib/seats";
import { formatDate, isDateKey, istToday } from "@/lib/time";
import { requirePageUser } from "@/server/admin/auth";
import { getDaySchedule } from "@/server/admin/bookings";
import { getAdminScope } from "@/server/admin/locations";
import { buildSeats, getSeatMarks, getSeatWeek } from "@/server/seats";

export const metadata: Metadata = { title: "Seats" };

/** How full each artist's seat is at the studio on screen, and what's in it right now (owner and front desk). */
export default async function SeatsPage({ searchParams }: PageProps<"/admin/seats">) {
  const user = await requirePageUser();
  const { date: raw } = await searchParams;
  const today = istToday();
  const date = typeof raw === "string" && isDateKey(raw) ? raw : today;
  const scope = await getAdminScope(user);
  const studio = scope.current;
  const [schedule, marks, week] = await Promise.all([getDaySchedule(date, studio.id), getSeatMarks(date, studio.id), getSeatWeek(studio.id, weekStart(date))]);
  const { seats, notWorking } = buildSeats(schedule, marks);
  const fill = Object.fromEntries(week.filter((d) => d.capacityMin > 0).map((d) => [d.date, fillShare(d.bookedMin, d.capacityMin)]));

  return (
    <>
      <PageHeader
        title="Seats"
        description={[scope.several && studio.name, formatDate(date, { year: true })].filter(Boolean).join(" · ")}
        actions={<DayNav date={date} today={today} basePath="/admin/seats" />}
      />
      <PageBody>
        <WeekStrip date={date} today={today} basePath="/admin/seats" fill={fill} />
        <SeatBoard
          key={`${studio.id}:${date}`}
          date={date}
          isToday={date === today}
          locationId={studio.id}
          version={schedule.version}
          opening={schedule.opening}
          closureReason={schedule.closureReason}
          seats={seats}
          notWorking={notWorking}
        />
      </PageBody>
    </>
  );
}
