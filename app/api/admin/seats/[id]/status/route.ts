import { adminRoute, FRONT_DESK } from "@/server/admin/http";
import { seatStatusSchema } from "@/server/admin/schemas";
import { assertSeatAccess, assertSeatsOn, setSeatStatus } from "@/server/seats";

/** PUT /api/admin/seats/[id]/status — the front desk taps a seat: free, occupied, on a break or not in use. */
export const PUT = adminRoute({ roles: FRONT_DESK, body: seatStatusSchema }, async ({ user, body, params }) => {
  assertSeatsOn();
  await assertSeatAccess(user, params.id);
  await setSeatStatus(user, params.id, body);
});
