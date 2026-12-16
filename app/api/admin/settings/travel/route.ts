import { adminRoute, OWNER_ONLY } from "@/server/admin/http";
import { setStudioTravelMin } from "@/server/admin/locations";
import { travelSchema } from "@/server/admin/schemas";

/** PUT /api/admin/settings/travel { minutes } — time kept free between an artist's bookings at two studios (owner). */
export const PUT = adminRoute({ roles: OWNER_ONLY, body: travelSchema }, ({ body }) => setStudioTravelMin(body.minutes));
