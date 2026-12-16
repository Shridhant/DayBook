import { adminRoute, FRONT_DESK } from "@/server/admin/http";
import { requireLocation } from "@/server/admin/locations";
import { clockForSchema } from "@/server/admin/schemas";
import { assertAttendanceOn, clockFor } from "@/server/attendance";

/** POST /api/admin/attendance/mark — the front desk clocks someone in or out, right now. */
export const POST = adminRoute({ roles: FRONT_DESK, body: clockForSchema }, async ({ user, body }) => {
  assertAttendanceOn();
  await clockFor(user, body.person, body.action, await requireLocation(user, body.locationId));
});
