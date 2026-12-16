import { adminRoute, OWNER_ONLY } from "@/server/admin/http";
import { staffOnlineSchema } from "@/server/admin/schemas";
import { setStaffOnline } from "@/server/admin/staff-admin";

/** PUT /api/admin/staff/:id/online { locationId, online } — can customers pick them online at that studio (owner). */
export const PUT = adminRoute({ roles: OWNER_ONLY, body: staffOnlineSchema }, ({ body, params }) => setStaffOnline(params.id, body.locationId, body.online));
