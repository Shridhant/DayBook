import { site } from "./site";

/**
 * A salon's studios (AGENTS.md §7 "Locations"). Pure and safe for client components; the data
 * comes from server/locations.ts and the catalog. A salon with one studio never shows its name.
 */

/** How people reach a studio. Empty strings hide the matching line or button, as in `site`. */
export type LocationContact = { address: string; phone: string; whatsapp: string; mapsUrl: string };

export type LocationContactRow = { address: string | null; phone: string | null; whatsapp: string | null; maps_url: string | null };

/**
 * A studio's contact details, with blanks filled from the salon's own (`salons/<salon>/site.ts`).
 * The salon's numbers work for any studio, but its address and map only for its one studio:
 * with several, a blank address stays blank rather than sending people to the wrong place.
 */
export function locationContact(row: LocationContactRow, onlyStudio: boolean): LocationContact {
  return {
    address: row.address || (onlyStudio ? site.address : ""),
    phone: row.phone || site.phone,
    whatsapp: row.whatsapp || site.whatsapp,
    mapsUrl: row.maps_url || (onlyStudio && !row.address ? site.mapsUrl : ""),
  };
}

/** Remembers which studio the admin is looking at (components/admin/location-switcher.tsx). */
export const ADMIN_LOCATION_COOKIE = "daybook_studio";
