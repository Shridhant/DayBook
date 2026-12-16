import { adminRoute, OWNER_ONLY } from "@/server/admin/http";
import { updateLocation } from "@/server/admin/locations";
import { locationSchema } from "@/server/admin/schemas";

/** PUT /api/admin/locations/:id — a studio's name, contact and billing details (owner). */
export const PUT = adminRoute({ roles: OWNER_ONLY, body: locationSchema }, ({ body: { cashFloat, ...rest }, params }) =>
  updateLocation(params.id, { ...rest, cashFloatPaise: cashFloat }),
);
