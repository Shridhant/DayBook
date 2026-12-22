import { adminRoute, FRONT_DESK } from "@/server/admin/http";
import { requireLocation } from "@/server/admin/locations";
import { seatGroupCreateSchema } from "@/server/admin/schemas";
import { assertSeatsOn, createSeatGroup } from "@/server/seats";

/** POST /api/admin/seats/groups — a new group ("Nails") with its first seats. */
export const POST = adminRoute({ roles: FRONT_DESK, body: seatGroupCreateSchema }, async ({ user, body }) => {
  assertSeatsOn();
  return createSeatGroup(await requireLocation(user, body.locationId), body);
});
