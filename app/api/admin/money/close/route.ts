import { adminRoute, FRONT_DESK } from "@/server/admin/http";
import { requireLocation } from "@/server/admin/locations";
import { closeDaySchema } from "@/server/admin/schemas";
import { closeDay } from "@/server/money";

/** POST /api/admin/money/close — count the cash drawer for a day (front desk: today; owner: any day). */
export const POST = adminRoute({ roles: FRONT_DESK, body: closeDaySchema }, async ({ body, user }) =>
  closeDay({ locationId: await requireLocation(user, body.locationId), date: body.date, countedPaise: body.counted, note: body.note, user }),
);
