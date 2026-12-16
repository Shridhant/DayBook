import { adminRoute, OWNER_ONLY } from "@/server/admin/http";
import { requireLocation } from "@/server/admin/locations";
import { hoursSchema } from "@/server/admin/schemas";
import { setOpeningHours } from "@/server/admin/settings-admin";

export const PUT = adminRoute({ roles: OWNER_ONLY, body: hoursSchema }, async ({ body, user }) =>
  setOpeningHours(await requireLocation(user, body.locationId), body.hours),
);
