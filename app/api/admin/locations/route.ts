import { adminRoute, OWNER_ONLY } from "@/server/admin/http";
import { createLocation } from "@/server/admin/locations";
import { locationSchema } from "@/server/admin/schemas";

/** POST /api/admin/locations — a new studio (owner). */
export const POST = adminRoute({ roles: OWNER_ONLY, body: locationSchema }, ({ body: { cashFloat, ...rest } }) =>
  createLocation({ ...rest, cashFloatPaise: cashFloat }),
);
