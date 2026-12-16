import { adminRoute, OWNER_ONLY } from "@/server/admin/http";
import { setLocationActive } from "@/server/admin/locations";
import { locationActiveSchema } from "@/server/admin/schemas";

/** PUT /api/admin/locations/:id/active { active } — close a studio to customers, or reopen it (owner). */
export const PUT = adminRoute({ roles: OWNER_ONLY, body: locationActiveSchema }, ({ body, params }) => setLocationActive(params.id, body.active));
