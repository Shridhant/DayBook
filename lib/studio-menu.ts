import type { Catalog, CatalogService, CatalogStaff } from "@/server/catalog";
import { priceAt } from "./prices";

/**
 * What one studio offers: its artists, its prices, and (with several studios) only the services
 * someone there does. `pricePaise` is already the studio's own price. `online`: what customers see,
 * without artists switched off online there.
 */
export function menuAt(catalog: Catalog, locationId: string, { online = false } = {}): { categories: Catalog["categories"]; services: CatalogService[]; staff: CatalogStaff[] } {
  const only = catalog.locations.length === 1;
  // An artist without shifts yet can't be booked anywhere; a one-studio salon still lists them.
  const staff = catalog.staff.filter(
    (s) => (s.locationIds.includes(locationId) || (only && s.locationIds.length === 0)) && !(online && s.onlineOffAt.includes(locationId)),
  );
  const services = catalog.services
    .filter((s) => only || staff.some((a) => a.serviceIds.includes(s.id)))
    .map((s) => ({ ...s, pricePaise: priceAt(s, locationId) }));
  return { categories: catalog.categories.filter((c) => services.some((s) => s.categoryId === c.id)), services, staff };
}
