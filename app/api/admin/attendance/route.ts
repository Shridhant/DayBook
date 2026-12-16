import { csvResponse, toCsv } from "@/lib/csv";
import { isMonthKey, monthOf } from "@/lib/attendance";
import { istToday } from "@/lib/time";
import { adminRoute, OWNER_ONLY } from "@/server/admin/http";
import { requireLocation } from "@/server/admin/locations";
import { stretchAddSchema } from "@/server/admin/schemas";
import { addStretch, assertAttendanceOn, getMonth } from "@/server/attendance";

/** GET /api/admin/attendance?month=2026-12 — the month as a CSV, for salaries (owner). */
export const GET = adminRoute({ roles: OWNER_ONLY }, async ({ request }) => {
  assertAttendanceOn();
  const raw = new URL(request.url).searchParams.get("month");
  const month = isMonthKey(raw) ? raw : monthOf(istToday());
  const people = await getMonth(month);
  return csvResponse(
    toCsv([
      ["Month", "Name", "Role", "Days planned", "Days worked", "Days absent", "Days on leave", "Late days", "Hours worked", "Missing clock-outs", "Clocked away from studio"],
      ...people.map(({ name, person, summary: s }) => {
        // The front desk has no planned hours, so "0 absent" would be a claim we can't make.
        const planned = (n: number) => (person.kind === "artist" ? n : "");
        return [month, name, person.kind === "artist" ? "Artist" : "Front desk", planned(s.scheduled), s.worked, planned(s.absent), planned(s.leave), planned(s.late), (s.workedMin / 60).toFixed(2), s.noOut, s.away];
      }),
    ]),
    `attendance-${month}.csv`,
  );
});

/** POST /api/admin/attendance — the owner adds a time nobody recorded. */
export const POST = adminRoute({ roles: OWNER_ONLY, body: stretchAddSchema }, async ({ user, body }) => {
  assertAttendanceOn();
  await addStretch(user, body.person, body.date, await requireLocation(user, body.locationId), body);
});
