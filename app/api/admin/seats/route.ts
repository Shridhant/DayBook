import { adminRoute, FRONT_DESK } from "@/server/admin/http";
import { requireLocation } from "@/server/admin/locations";
import { seatStatusSchema } from "@/server/admin/schemas";
import { setSeatStatus } from "@/server/seats";

/** PUT /api/admin/seats — set an artist's seat status for today, or clear it (status null). */
export const PUT = adminRoute({ roles: FRONT_DESK, body: seatStatusSchema }, async ({ user, body }) => {
  await setSeatStatus(user, { ...body, locationId: await requireLocation(user, body.locationId) });
});
