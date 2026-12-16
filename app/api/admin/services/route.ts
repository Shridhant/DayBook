import { adminRoute, OWNER_ONLY } from "@/server/admin/http";
import { serviceSchema } from "@/server/admin/schemas";
import { createService } from "@/server/admin/services-admin";

export const POST = adminRoute({ roles: OWNER_ONLY, body: serviceSchema }, ({ body: { price, bookingAmountOverride, locationPrices, ...rest } }) =>
  createService({ ...rest, pricePaise: price, bookingAmountOverridePaise: bookingAmountOverride, locationPrices: locationPrices.map((p) => ({ locationId: p.locationId, pricePaise: p.price })) }),
);
