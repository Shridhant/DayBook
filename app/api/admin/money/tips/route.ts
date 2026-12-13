import { adminRoute, OWNER_ONLY } from "@/server/admin/http";
import { payTipsSchema } from "@/server/admin/schemas";
import { payTips } from "@/server/money";

/** POST /api/admin/money/tips — mark an artist's tips as paid up to now (owner, when tips are paid later). */
export const POST = adminRoute({ roles: OWNER_ONLY, body: payTipsSchema }, ({ body, user }) =>
  payTips({ staffId: body.staffId, amountPaise: body.amountPaise, userId: user.id }),
);
