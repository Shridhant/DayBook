import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { sql } from "@/lib/db";
import { toPause, type OnlinePause } from "@/lib/pause";
import { locationContact, type LocationContact, type LocationContactRow } from "@/lib/locations";
import { timeToMinutes, type Weekday } from "@/lib/time";

/**
 * Public catalog for the booking flow and the landing page: services, staff, hours.
 * Changes only when the owner edits it, so it's cached (AGENTS.md §5) and the admin invalidates
 * CATALOG_TAG after every write.
 */

export const CATALOG_TAG = "catalog";

export type CatalogService = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  categoryId: string;
  /** The menu price; `pricesByLocation` has the studios that charge differently. Read both through lib/prices.ts. */
  pricePaise: number;
  pricesByLocation: Record<string, number>;
  priceIsFrom: boolean;
  durationMin: number;
  imagePath: string | null;
};

/** A studio customers can book (AGENTS.md §7 "Locations"); one entry for a salon with one studio. */
export type CatalogLocation = {
  id: string;
  slug: string;
  name: string;
  contact: LocationContact;
  /** Opening hours by weekday (0 = Sunday); missing = closed. Minutes since IST midnight. */
  openingHours: Partial<Record<Weekday, { opens: number; closes: number }>>;
  /** Upcoming whole-day closures here, "YYYY-MM-DD". */
  closures: string[];
  /** Online booking is paused here (lib/pause.ts). May already be over: compare it with today. */
  pause: OnlinePause | null;
};

export type CatalogStaff = {
  id: string;
  slug: string;
  name: string;
  specialties: string | null;
  photoPath: string | null;
  serviceIds: string[];
  /** Studios they work at, in their usual week or on a day still to come. */
  locationIds: string[];
  /** Studios where customers can't pick them online; the front desk still can. */
  onlineOffAt: string[];
};

/** An artist shown on the website (team section, hero faces); `bookable` = takes online bookings. */
export type CatalogTeamMember = {
  id: string;
  slug: string;
  name: string;
  specialties: string | null;
  photoPath: string | null;
  bookable: boolean;
};

export type Catalog = {
  /** `imagePath`: cover photo; categories with one are shown as photo tiles on the landing page. */
  categories: { id: string; slug: string; name: string; imagePath: string | null }[];
  services: CatalogService[];
  /** Artists who take bookings, also the ones switched off online (`menuAt` leaves those out for customers). */
  staff: CatalogStaff[];
  /** Artists shown on the website, bookable or not (staff.show_on_website). */
  team: CatalogTeamMember[];
  /** Open studios, in the owner's order. Never empty. */
  locations: CatalogLocation[];
  bookingWindowDays: number;
  cancelWindowHours: number;
};

export async function getCatalog(): Promise<Catalog> {
  "use cache";
  cacheLife("hours");
  cacheTag(CATALOG_TAG);

  const [categories, services, staff, team, skills, hours, closures, [settings], locations, prices, works, onlineOff] = await Promise.all([
    sql<{ id: string; slug: string; name: string; imagePath: string | null }[]>`
      select id, slug, name, image_path as "imagePath" from service_categories
      where exists (select 1 from services s where s.category_id = service_categories.id and s.active)
      order by sort_order, name`,
    sql<{ id: string; slug: string; name: string; description: string | null; category_id: string;
          price_paise: number; price_is_from: boolean; duration_min: number; image_path: string | null }[]>`
      select s.id, s.slug, s.name, s.description, s.category_id, s.price_paise, s.price_is_from, s.duration_min, s.image_path
      from services s join service_categories c on c.id = s.category_id
      where s.active order by c.sort_order, s.sort_order, s.name`,
    sql<{ id: string; slug: string; name: string; specialties: string | null; photo_path: string | null }[]>`
      select id, slug, name, specialties, photo_path from staff where active order by sort_order, name`,
    sql<{ id: string; slug: string; name: string; specialties: string | null; photo_path: string | null; active: boolean }[]>`
      select id, slug, name, specialties, photo_path, active from staff where show_on_website order by sort_order, name`,
    sql<{ staff_id: string; service_id: string }[]>`
      select ss.staff_id, ss.service_id from staff_services ss
      join staff st on st.id = ss.staff_id and st.active
      join services sv on sv.id = ss.service_id and sv.active`,
    sql<{ location_id: string; weekday: Weekday; opens_at: string; closes_at: string }[]>`
      select location_id, weekday, opens_at, closes_at from opening_hours`,
    sql<{ date: string; location_id: string | null }[]>`
      select to_char(date, 'YYYY-MM-DD') as date, location_id from salon_closures
      where date >= (now() at time zone 'Asia/Kolkata')::date - 1 order by date`,
    sql<{ booking_window_days: number; cancel_window_hours: number }[]>`
      select booking_window_days, cancel_window_hours from settings`,
    sql<(LocationContactRow & { id: string; slug: string; name: string; only: boolean; online_paused: boolean; online_paused_until: string | null })[]>`
      select id, slug, name, online_paused, to_char(online_paused_until, 'YYYY-MM-DD') as online_paused_until, address, phone, whatsapp, maps_url, (select count(*) = 1 from locations where active) as only
      from locations where active order by sort_order, created_at, id`,
    sql<{ service_id: string; location_id: string; price_paise: number }[]>`
      select service_id, location_id, price_paise from service_location_prices`,
    sql<{ staff_id: string; location_id: string }[]>`
      select staff_id, location_id from staff_shifts
      union select staff_id, location_id from staff_day_shifts where date >= (now() at time zone 'Asia/Kolkata')::date`,
    sql<{ staff_id: string; location_id: string }[]>`select staff_id, location_id from staff_online_off`,
  ]);

  const at = (rows: { staff_id: string; location_id: string }[], staffId: string) => rows.filter((r) => r.staff_id === staffId).map((r) => r.location_id);
  // Online somewhere: at an open studio they work at (or any, for someone without hours yet).
  const onlineSomewhere = (staffId: string) => {
    const studios = at(works, staffId);
    const off = at(onlineOff, staffId);
    return locations.some((l) => (studios.length === 0 || studios.includes(l.id)) && !off.includes(l.id));
  };

  return {
    categories,
    services: services.map((s) => ({
      id: s.id,
      slug: s.slug,
      name: s.name,
      description: s.description,
      categoryId: s.category_id,
      pricePaise: s.price_paise,
      pricesByLocation: Object.fromEntries(prices.filter((p) => p.service_id === s.id).map((p) => [p.location_id, p.price_paise])),
      priceIsFrom: s.price_is_from,
      durationMin: s.duration_min,
      imagePath: s.image_path,
    })),
    staff: staff.map((s) => ({
      id: s.id,
      slug: s.slug,
      name: s.name,
      specialties: s.specialties,
      photoPath: s.photo_path,
      serviceIds: skills.filter((k) => k.staff_id === s.id).map((k) => k.service_id),
      locationIds: at(works, s.id),
      onlineOffAt: at(onlineOff, s.id),
    })),
    team: team.map((s) => ({ id: s.id, slug: s.slug, name: s.name, specialties: s.specialties, photoPath: s.photo_path, bookable: s.active && onlineSomewhere(s.id) })),
    locations: locations.map((l) => ({
      id: l.id,
      slug: l.slug,
      name: l.name,
      contact: locationContact(l, l.only),
      openingHours: Object.fromEntries(
        hours
          .filter((h) => h.location_id === l.id)
          .map((h) => [h.weekday, { opens: timeToMinutes(h.opens_at), closes: timeToMinutes(h.closes_at) }]),
      ),
      pause: toPause(l.online_paused, l.online_paused_until),
      closures: [...new Set(closures.filter((c) => c.location_id === null || c.location_id === l.id).map((c) => c.date))],
    })),
    bookingWindowDays: settings.booking_window_days,
    cancelWindowHours: settings.cancel_window_hours,
  };
}
