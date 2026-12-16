import { z } from "zod";
import { isDateKey } from "@/lib/time";
import { AdminError, adminRoute, FRONT_DESK } from "@/server/admin/http";
import { AdminBookingError, moveBookingByAdmin } from "@/server/admin/bookings";
import { assertBookingAccess } from "@/server/admin/locations";
import { sendQueuedEmailsSoon } from "@/server/email";

/** POST /api/admin/bookings/:id/move { date, startMinutes, staffId } — the front desk moves a confirmed booking. */

const bodySchema = z.object({
  date: z.string().refine(isDateKey, "Invalid date"),
  startMinutes: z.number().int().min(0).max(1439),
  staffId: z.uuid(),
});

const STATUS: Record<AdminBookingError["code"], number> = {
  not_found: 404,
  not_allowed: 422,
  conflict: 409,
  slot_unavailable: 409,
  slot_taken: 409,
};

export const POST = adminRoute({ roles: FRONT_DESK, body: bodySchema }, async ({ body, params, user }) => {
  await assertBookingAccess(user, params.id);
  try {
    const booking = await moveBookingByAdmin(params.id, body);
    sendQueuedEmailsSoon(); // the customer's new time and calendar invite
    return { booking };
  } catch (error) {
    if (error instanceof AdminBookingError) throw new AdminError(STATUS[error.code], error.code, error.message);
    throw error;
  }
});
