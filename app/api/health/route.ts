import { connection } from "next/server";
import { sql } from "@/lib/db";
import { log } from "@/lib/log";

/**
 * GET /api/health: for an uptime checker (DEPLOY.md, "Know when a site goes down"). 200 when the app
 * and its database both answer, otherwise 503. The public pages are cached, so they keep loading
 * while the database is down and can't tell you that nobody can book.
 */

const TIMEOUT_MS = 5_000;
const noStore = { "Cache-Control": "no-store" };

export async function GET() {
  await connection(); // checked on every request, never answered from the build
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      sql`select 1`,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer in ${TIMEOUT_MS / 1000}s`)), TIMEOUT_MS);
      }),
    ]);
    return Response.json({ ok: true }, { headers: noStore });
  } catch (error) {
    log.error("health", "database check failed", error);
    return Response.json({ ok: false }, { status: 503, headers: noStore });
  } finally {
    clearTimeout(timer);
  }
}
