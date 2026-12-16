import { z } from "zod";
import { isDateKey } from "@/lib/time";
import { getScheduleVersion } from "@/server/admin/bookings";
import { AdminError, adminRoute, FRONT_DESK } from "@/server/admin/http";
import { requireLocation } from "@/server/admin/locations";

/** GET /api/admin/schedule/version?date=&studio= — the day calendar polls this and refreshes when it changes. */

const querySchema = z.object({ date: z.string().refine(isDateKey), studio: z.uuid() });

export const GET = adminRoute({ roles: FRONT_DESK }, async ({ request, user }) => {
  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) throw new AdminError(400, "invalid_request", "Invalid date.");
  const locationId = await requireLocation(user, parsed.data.studio);
  return Response.json({ version: await getScheduleVersion(parsed.data.date, locationId) }, { headers: { "Cache-Control": "no-store" } });
});
