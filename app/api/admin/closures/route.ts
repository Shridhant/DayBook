import { AdminError, adminRoute, FRONT_DESK } from "@/server/admin/http";
import { requireLocation } from "@/server/admin/locations";
import { closureSchema } from "@/server/admin/schemas";
import { addClosure } from "@/server/admin/settings-admin";

/** Returns { saved: false, clashes } when bookings exist that day (resend with force). */
export const POST = adminRoute({ roles: FRONT_DESK, body: closureSchema }, async ({ body, user }) => {
  if (user.locationId && body.locationId !== user.locationId) throw new AdminError(403, "forbidden", "You can only close your own studio.");
  if (body.locationId) await requireLocation(user, body.locationId);
  return addClosure({ date: body.date, reason: body.reason ?? undefined, locationId: body.locationId }, body.force);
});
