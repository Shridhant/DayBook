import { z } from "zod";
import { AdminError, adminRoute, FRONT_DESK } from "@/server/admin/http";
import { searchAdmin } from "@/server/admin/search";

/** GET /api/admin/search?q= — the admin's ⌘K search: bookings and customers. */

const querySchema = z.object({ q: z.string().trim().max(80) });

export const GET = adminRoute({ roles: FRONT_DESK }, async ({ request, user }) => {
  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) throw new AdminError(400, "invalid_request", "Invalid search.");
  return Response.json(await searchAdmin(parsed.data.q, user.locationId), { headers: { "Cache-Control": "no-store" } });
});
