import { clockSchema } from "@/server/admin/schemas";
import { adminRoute } from "@/server/admin/http";
import { getAdminScope } from "@/server/admin/locations";
import { assertAttendanceOn, clockSelf } from "@/server/attendance";

/** POST /api/attendance { action, fix } — an artist or the front desk clocks themselves in or out, right now. */
export const POST = adminRoute({ roles: ["staff", "receptionist"], body: clockSchema }, async ({ user, body }) => {
  assertAttendanceOn();
  const studio = user.role === "receptionist" ? (await getAdminScope(user)).current.id : null;
  return clockSelf(user, body.action, body.fix, studio);
});
