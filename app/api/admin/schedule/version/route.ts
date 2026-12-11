import { z } from "zod";
import { isDateKey } from "@/lib/time";
import { getScheduleVersion } from "@/server/admin/bookings";
import { AdminError, adminRoute, FRONT_DESK } from "@/server/admin/http";

/** GET /api/admin/schedule/version?date= — the day calendar polls this and refreshes when it changes. */

const querySchema = z.object({ date: z.string().refine(isDateKey) });

export const GET = adminRoute({ roles: FRONT_DESK }, async ({ request }) => {
  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) throw new AdminError(400, "invalid_request", "Invalid date.");
  return Response.json({ version: await getScheduleVersion(parsed.data.date) }, { headers: { "Cache-Control": "no-store" } });
});
