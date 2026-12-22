import { adminRoute, FRONT_DESK } from "@/server/admin/http";
import { requireLocation } from "@/server/admin/locations";
import { seatsPublicSchema } from "@/server/admin/schemas";
import { assertSeatsOn, setSeatsPublic } from "@/server/seats";

/** PUT /api/admin/seats/website — show or hide a studio's live seats on the website. */
export const PUT = adminRoute({ roles: FRONT_DESK, body: seatsPublicSchema }, async ({ user, body }) => {
  assertSeatsOn();
  await setSeatsPublic(await requireLocation(user, body.locationId), body.isPublic);
});
