import { getAdminBooking } from "@/server/admin/bookings";
import { adminRoute, notFound, OWNER_ONLY } from "@/server/admin/http";
import { voidBillSchema } from "@/server/admin/schemas";
import { voidBill } from "@/server/billing";

/** POST /api/admin/bills/:id/void { reason } — owner only; the visit can then be billed again. */
export const POST = adminRoute({ roles: OWNER_ONLY, body: voidBillSchema }, async ({ body, params, user }) => {
  const booking = await getAdminBooking(await voidBill(params.id, user.id, body.reason));
  if (!booking) throw notFound("Booking");
  return { booking };
});
