import { adminRoute, OWNER_ONLY } from "@/server/admin/http";
import { attendanceSettingsSchema } from "@/server/admin/schemas";
import { assertAttendanceOn, updateAttendanceSettings } from "@/server/attendance";

export const PUT = adminRoute({ roles: OWNER_ONLY, body: attendanceSettingsSchema }, async ({ body }) => {
  assertAttendanceOn();
  await updateAttendanceSettings(body);
});
