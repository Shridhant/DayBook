/**
 * Menu prices per studio (AGENTS.md §7 "Locations"): one menu, and a studio may charge its own
 * price for a service. For display only; the server prices bookings and bills from the database.
 */

export type StudioPriced = { pricePaise: number; pricesByLocation: Record<string, number> };

export function priceAt(service: StudioPriced, locationId: string): number {
  return service.pricesByLocation[locationId] ?? service.pricePaise;
}

/** What to show before a studio is picked: the lowest price, and whether another studio charges more. */
export function lowestPrice(service: StudioPriced, locationIds: string[]): { pricePaise: number; varies: boolean } {
  const prices = locationIds.map((id) => priceAt(service, id));
  if (!prices.length) return { pricePaise: service.pricePaise, varies: false };
  const lowest = Math.min(...prices);
  return { pricePaise: lowest, varies: prices.some((p) => p !== lowest) };
}
