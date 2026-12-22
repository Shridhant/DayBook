import { z } from "zod";
import { AdminError, adminRoute, FRONT_DESK } from "@/server/admin/http";
import { requireLocation } from "@/server/admin/locations";
import { assertSeatsOn, getSeatsVersion } from "@/server/seats";

/** GET /api/admin/seats/version?studio= — the Seats board polls this and refreshes when it changes. */

const querySchema = z.object({ studio: z.uuid() });

export const GET = adminRoute({ roles: FRONT_DESK }, async ({ request, user }) => {
  assertSeatsOn();
  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) throw new AdminError(400, "invalid_request", "Invalid studio.");
  const locationId = await requireLocation(user, parsed.data.studio);
  return Response.json({ version: await getSeatsVersion(locationId) }, { headers: { "Cache-Control": "no-store" } });
});
