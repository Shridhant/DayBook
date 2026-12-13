import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auth } from "@/lib/auth";
import { sql } from "@/lib/db";
import { env } from "@/lib/env";
import { createTeamMember } from "@/server/admin/team";
import { testSql } from "../helpers/test-db";

/**
 * Changing your own password (account menu / staff portal), through Better Auth's real handler
 * against the TEST database: our config decides the minimum length, the rate limit and that other
 * devices are signed out.
 */

const tag = `pw${Date.now().toString(36)}`;
const EMAIL = `desk-${tag}@daybook.test`;
// A fresh client IP per run: rate-limit counters live in the database between runs.
const IP = `10.${Date.now() % 250}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

function call(path: string, body: unknown, cookie?: string) {
  return auth.handler(
    new Request(`${env.SITE_URL}/api/auth${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: env.SITE_URL, "X-Forwarded-For": IP, ...(cookie && { Cookie: cookie }) },
      body: JSON.stringify(body),
    }),
  );
}

/** The session cookie a response sets, ready to send back. */
function sessionCookie(response: Response): string {
  const cookie = response.headers.getSetCookie().find((c) => c.includes("session_token="));
  if (!cookie) throw new Error("no session cookie");
  return cookie.split(";")[0];
}

async function signIn(password: string) {
  return call("/sign-in/email", { email: EMAIL, password, rememberMe: true });
}

let userId = "";

beforeAll(async () => {
  const user = await createTeamMember({ name: "Desk", email: EMAIL, role: "receptionist", password: "first-password-1" });
  userId = user.id;
});

afterAll(async () => {
  await testSql`delete from users where id = ${userId}`;
  await testSql`delete from rate_limits where key like ${`%${IP}%`}`;
  await Promise.all([testSql.end(), sql.end()]);
});

describe("changing your own password", () => {
  it("needs the current password, keeps this device signed in and signs out the others", async () => {
    const here = sessionCookie(await signIn("first-password-1"));
    const elsewhere = sessionCookie(await signIn("first-password-1"));

    const wrong = await call("/change-password", { currentPassword: "not-my-password", newPassword: "second-password-2", revokeOtherSessions: true }, here);
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toMatchObject({ code: "INVALID_PASSWORD" });

    const short = await call("/change-password", { currentPassword: "first-password-1", newPassword: "short", revokeOtherSessions: true }, here);
    expect(short.status).toBe(400);

    const changed = await call("/change-password", { currentPassword: "first-password-1", newPassword: "second-password-2", revokeOtherSessions: true }, here);
    expect(changed.status).toBe(200);

    // Only the new session (set on this response) is left; the other device's is gone.
    const [{ count }] = await testSql<{ count: number }[]>`select count(*)::int as count from sessions where user_id = ${userId}`;
    expect(count).toBe(1);
    const [{ token }] = await testSql<{ token: string }[]>`select token from sessions where user_id = ${userId}`;
    expect(sessionCookie(changed)).toContain(token);
    expect(elsewhere).not.toContain(token);

    expect((await signIn("first-password-1")).status).toBe(401);
    expect((await signIn("second-password-2")).status).toBe(200);
  });

  it("refuses without a session", async () => {
    const response = await call("/change-password", { currentPassword: "second-password-2", newPassword: "third-password-3" });
    expect(response.status).toBe(401);
  });

  it("is rate-limited like login, so the current password can't be guessed", async () => {
    const here = sessionCookie(await signIn("second-password-2"));
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const r = await call("/change-password", { currentPassword: `guess-number-${i}`, newPassword: "third-password-3" }, here);
      statuses.push(r.status);
    }
    expect(statuses).toContain(429);
  });
});
