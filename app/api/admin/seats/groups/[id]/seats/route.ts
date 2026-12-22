import { adminRoute, FRONT_DESK } from "@/server/admin/http";
import { seatAddSchema } from "@/server/admin/schemas";
import { addSeats, assertSeatsOn, seatGroupLocation } from "@/server/seats";

/** POST /api/admin/seats/groups/[id]/seats — more seats at the end of a group. */
export const POST = adminRoute({ roles: FRONT_DESK, body: seatAddSchema }, async ({ user, body, params }) => {
  assertSeatsOn();
  await seatGroupLocation(user, params.id);
  await addSeats(params.id, body.count);
});
