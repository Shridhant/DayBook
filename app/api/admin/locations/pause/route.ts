import { AdminError, adminRoute, FRONT_DESK } from "@/server/admin/http";
import { requireLocation, setOnlinePause } from "@/server/admin/locations";
import { pauseSchema } from "@/server/admin/schemas";

/** PUT /api/admin/locations/pause { locationId | null, pause } — stop or restart online bookings (owner and front desk). */
export const PUT = adminRoute({ roles: FRONT_DESK, body: pauseSchema }, async ({ body, user }) => {
  if (body.locationId) await requireLocation(user, body.locationId);
  else if (user.locationId) throw new AdminError(403, "forbidden", "You can only pause your own studio.");
  await setOnlinePause(body.locationId, body.pause);
});
