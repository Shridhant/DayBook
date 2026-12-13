import { adminRoute, OWNER_ONLY } from "@/server/admin/http";
import { billingSettingsSchema } from "@/server/admin/schemas";
import { updateBillingSettings } from "@/server/billing";

/** PUT /api/admin/settings/billing — GST registration, bill details and the front desk's discount limit (owner). */
export const PUT = adminRoute({ roles: OWNER_ONLY, body: billingSettingsSchema }, ({ body }) => updateBillingSettings(body));
