import { clientIp, hitRateLimit, LIMITS, tooManyRequests } from "@/server/rate-limit";
import { getPublicSeats, SEATS_ON } from "@/server/seats";

/**
 * GET /api/seats — the website's live seats (home page and /live poll it). Public, so it carries
 * only what customers see: shown seats, their status and a rough "free around" time.
 */
export async function GET(request: Request) {
  if (!SEATS_ON) return Response.json({ error: "not_found", message: "Not found." }, { status: 404 });
  const limited = await hitRateLimit(`seats:ip:${clientIp(request)}`, LIMITS.seatsPerIp);
  if (!limited.allowed) return tooManyRequests(limited);
  return Response.json(await getPublicSeats(), { headers: { "Cache-Control": "no-store" } });
}
