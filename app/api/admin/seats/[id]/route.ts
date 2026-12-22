import { adminRoute, FRONT_DESK } from "@/server/admin/http";
import { seatUpdateSchema } from "@/server/admin/schemas";
import { assertSeatAccess, assertSeatsOn, deleteSeat, updateSeat } from "@/server/seats";

/** PATCH / DELETE /api/admin/seats/[id] — rename a seat or show/hide it on the website, or remove it. */
export const PATCH = adminRoute({ roles: FRONT_DESK, body: seatUpdateSchema }, async ({ user, body, params }) => {
  assertSeatsOn();
  await assertSeatAccess(user, params.id);
  await updateSeat(params.id, body);
});

export const DELETE = adminRoute({ roles: FRONT_DESK }, async ({ user, params }) => {
  assertSeatsOn();
  await assertSeatAccess(user, params.id);
  await deleteSeat(params.id);
});
