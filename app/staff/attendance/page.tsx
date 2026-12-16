import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MonthFigures } from "@/components/attendance/attendance-ui";
import { MonthNav } from "@/components/attendance/month-nav";
import { PersonDays } from "@/components/attendance/person-days";
import { clockDay, isMonthKey, monthOf } from "@/lib/attendance";
import { requireStaffPageUser } from "@/server/admin/auth";
import { listLocations } from "@/server/admin/locations";
import { ATTENDANCE_ON, getPersonMonth, ownPerson } from "@/server/attendance";

export const metadata: Metadata = { title: "Attendance" };

/** An artist's own days and hours, exactly as the owner sees them. */
export default async function StaffAttendancePage({ searchParams }: PageProps<"/staff/attendance">) {
  const user = await requireStaffPageUser();
  if (!ATTENDANCE_ON) notFound();
  const { month: raw } = await searchParams;
  const current = monthOf(clockDay(new Date()).date);
  const month = isMonthKey(raw) && raw <= current ? raw : current;
  const person = ownPerson(user);
  const [data, studios] = await Promise.all([getPersonMonth(person, month), listLocations()]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[15px] font-semibold tracking-[-0.01em]">Attendance</h1>
          <p className="text-[12px] text-muted">Something wrong? Ask the owner to correct it.</p>
        </div>
        <MonthNav month={month} current={current} href={(m) => `/staff/attendance?month=${m}`} />
      </div>
      <MonthFigures summary={data.summary} kind="artist" />
      <PersonDays key={month} person={person} days={data.days} several={studios.length > 1} />
    </div>
  );
}
