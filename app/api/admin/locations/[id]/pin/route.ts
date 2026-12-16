import { adminRoute, OWNER_ONLY } from "@/server/admin/http";
import { studioPinSchema } from "@/server/admin/schemas";
import { assertAttendanceOn, setStudioPin } from "@/server/attendance";

/** PUT /api/admin/locations/[id]/pin — where the studio is, for checking clock-ins (null = don't check). */
export const PUT = adminRoute({ roles: OWNER_ONLY, body: studioPinSchema }, async ({ body, params }) => {
  assertAttendanceOn();
  await setStudioPin(params.id, body.pin);
});
