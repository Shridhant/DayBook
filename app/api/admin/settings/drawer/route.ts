import { adminRoute, OWNER_ONLY } from "@/server/admin/http";
import { drawerSettingsSchema } from "@/server/admin/schemas";
import { updateMoneySettings } from "@/server/money";

/** PUT /api/admin/settings/drawer — the opening cash float and how tips are paid out (owner). */
export const PUT = adminRoute({ roles: OWNER_ONLY, body: drawerSettingsSchema }, ({ body }) =>
  updateMoneySettings({ tipsPayout: body.tipsPayout, cashFloatPaise: body.cashFloat }),
);
