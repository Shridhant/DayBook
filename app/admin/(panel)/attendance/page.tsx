import { ArrowLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageBody, PageHeader } from "@/components/admin/admin-shell";
import { MonthFigures } from "@/components/attendance/attendance-ui";
import { AttendanceTabs, type AttendanceTab } from "@/components/attendance/attendance-tabs";
import { ClockCard } from "@/components/attendance/clock-card";
import { MonthNav } from "@/components/attendance/month-nav";
import { MonthTable } from "@/components/attendance/month-table";
import { PersonDays } from "@/components/attendance/person-days";
import { TeamTodayList } from "@/components/attendance/team-today";
import { clockDay, isMonthKey, monthOf, parsePersonKey, type MonthKey, type PersonRef } from "@/lib/attendance";
import { formatDate } from "@/lib/time";
import { requirePageUser, type AdminUser } from "@/server/admin/auth";
import { AdminError } from "@/server/admin/http";
import { getAdminScope, type AdminScope } from "@/server/admin/locations";
import { ATTENDANCE_ON, getMonth, getOwnAttendance, getPersonMonth, getTeamToday, ownPerson } from "@/server/attendance";

export const metadata: Metadata = { title: "Attendance" };

const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : undefined);

/** The front desk sees who's in today and their own month; the owner sees everyone's month too. */
export default async function AttendancePage({ searchParams }: PageProps<"/admin/attendance">) {
  const user = await requirePageUser();
  if (!ATTENDANCE_ON) notFound();
  const sp = await searchParams;
  const owner = user.role === "owner";
  const scope = await getAdminScope(user);
  const today = clockDay(new Date()).date;
  const tab: AttendanceTab = one(sp.tab) === "month" ? "month" : "today";
  const requested = one(sp.month);
  const month = isMonthKey(requested) && requested <= monthOf(today) ? requested : monthOf(today);
  const person = owner ? parsePersonKey(one(sp.person)) : ownPerson(user);

  return (
    <>
      <PageHeader
        title="Attendance"
        description={tab === "today" ? [scope.several && scope.current.name, formatDate(today)].filter(Boolean).join(" · ") : owner ? "Days and hours for salaries" : "Your days and hours"}
      />
      <PageBody>
        <div className="mx-auto max-w-4xl space-y-4">
          <AttendanceTabs value={tab} own={!owner} />
          {tab === "today" && <Today user={user} scope={scope} />}
          {tab === "month" && (person ? <PersonView person={person} month={month} today={today} owner={owner} scope={scope} /> : <MonthView month={month} current={monthOf(today)} />)}
        </div>
      </PageBody>
    </>
  );
}

async function Today({ user, scope }: { user: AdminUser; scope: AdminScope }) {
  const owner = user.role === "owner";
  const [team, own] = await Promise.all([getTeamToday(scope.current.id, { showPlaces: owner }), owner ? null : getOwnAttendance(user)]);
  return (
    <>
      {own && <ClockCard own={own} />}
      <TeamTodayList team={team} locationId={scope.current.id} selfId={user.id} several={scope.several} />
    </>
  );
}

async function MonthView({ month, current }: { month: MonthKey; current: MonthKey }) {
  const people = await getMonth(month);
  return (
    <>
      <MonthNav month={month} current={current} href={(m) => `/admin/attendance?tab=month&month=${m}`} />
      <MonthTable month={month} people={people} />
    </>
  );
}

async function PersonView({ person, month, today, owner, scope }: { person: PersonRef; month: MonthKey; today: string; owner: boolean; scope: AdminScope }) {
  const data = await getPersonMonth(person, month).catch((error: unknown) => {
    if (error instanceof AdminError && error.status === 404) notFound();
    throw error;
  });
  const query = owner ? `&person=${person.kind}-${person.id}` : "";
  return (
    <>
      {owner && (
        <Link href={`/admin/attendance?tab=month&month=${month}`} className="inline-flex items-center gap-1.5 text-[13px] text-muted hover:text-ink">
          <ArrowLeft aria-hidden className="size-4" /> Everyone
        </Link>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold tracking-tight">{data.name}</h2>
        <MonthNav month={month} current={today.slice(0, 7)} href={(m) => `/admin/attendance?tab=month&month=${m}${query}`} />
      </div>
      <MonthFigures summary={data.summary} kind={person.kind} />
      <PersonDays
        key={`${person.id}:${month}`}
        person={person}
        days={data.days}
        several={scope.several}
        editor={owner ? { today, studios: scope.options.map(({ id, name }) => ({ id, name })), defaultStudio: scope.current.id } : undefined}
      />
    </>
  );
}
