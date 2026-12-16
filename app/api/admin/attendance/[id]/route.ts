import { adminRoute, OWNER_ONLY } from "@/server/admin/http";
import { stretchEditSchema } from "@/server/admin/schemas";
import { assertAttendanceOn, deleteStretch, editStretch } from "@/server/attendance";

/** PUT / DELETE /api/admin/attendance/[id] — the owner corrects or removes one clock-in. */
export const PUT = adminRoute({ roles: OWNER_ONLY, body: stretchEditSchema }, async ({ user, body, params }) => {
  assertAttendanceOn();
  await editStretch(user, params.id, body);
});

export const DELETE = adminRoute({ roles: OWNER_ONLY }, async ({ params }) => {
  assertAttendanceOn();
  await deleteStretch(params.id);
});
