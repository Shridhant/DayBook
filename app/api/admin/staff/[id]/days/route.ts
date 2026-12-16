import { adminRoute, FRONT_DESK } from "@/server/admin/http";
import { assertArtistAccess } from "@/server/admin/locations";
import { dayHoursSchema } from "@/server/admin/schemas";
import { setStaffDayHours } from "@/server/admin/staff-admin";

/**
 * PUT /api/admin/staff/:id/days — an artist's hours for one date, or `shifts: null` for the usual
 * week again. Returns { saved: false, clashes } when bookings would fall outside (resend with force).
 */
export const PUT = adminRoute({ roles: FRONT_DESK, body: dayHoursSchema }, async ({ body: { force, ...day }, params, user }) => {
  await assertArtistAccess(user, params.id);
  return setStaffDayHours(params.id, day, force, user.locationId);
});
