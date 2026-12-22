import { adminRoute, FRONT_DESK } from "@/server/admin/http";
import { seatGroupRenameSchema } from "@/server/admin/schemas";
import { assertSeatsOn, deleteSeatGroup, renameSeatGroup, seatGroupLocation } from "@/server/seats";

/** PATCH / DELETE /api/admin/seats/groups/[id] — rename a group, or remove it with its seats. */
export const PATCH = adminRoute({ roles: FRONT_DESK, body: seatGroupRenameSchema }, async ({ user, body, params }) => {
  assertSeatsOn();
  await seatGroupLocation(user, params.id);
  await renameSeatGroup(params.id, body.name);
});

export const DELETE = adminRoute({ roles: FRONT_DESK }, async ({ user, params }) => {
  assertSeatsOn();
  await seatGroupLocation(user, params.id);
  await deleteSeatGroup(params.id);
});
