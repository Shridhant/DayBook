import { afterEach, describe, expect, it, vi } from "vitest";

const query = vi.fn();
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/db", () => ({ sql: () => query() }));
const { GET } = await import("@/app/api/health/route");

describe("GET /api/health", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("answers 200 when the database does", async () => {
    query.mockResolvedValueOnce([]);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("answers 503 without details when the database fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    query.mockRejectedValueOnce(new Error("connect ECONNREFUSED 10.0.0.1"));
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false });
  });

  it("gives up with 503 when the database hangs", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.useFakeTimers();
    query.mockReturnValueOnce(new Promise(() => {}));
    const pending = GET();
    await vi.advanceTimersByTimeAsync(5_000);
    expect((await pending).status).toBe(503);
  });
});
