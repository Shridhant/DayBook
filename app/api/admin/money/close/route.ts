import { adminRoute, FRONT_DESK } from "@/server/admin/http";
import { closeDaySchema } from "@/server/admin/schemas";
import { closeDay } from "@/server/money";

/** POST /api/admin/money/close — count the cash drawer for a day (front desk: today; owner: any day). */
export const POST = adminRoute({ roles: FRONT_DESK, body: closeDaySchema }, ({ body, user }) =>
  closeDay({ date: body.date, countedPaise: body.counted, note: body.note, user }),
);
