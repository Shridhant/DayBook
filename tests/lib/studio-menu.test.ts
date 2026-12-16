import { describe, expect, it } from "vitest";
import { menuAt } from "@/lib/studio-menu";
import type { Catalog } from "@/server/catalog";

const service = (id: string, categoryId: string, pricesByLocation: Record<string, number> = {}) => ({
  id, slug: id, name: id, description: null, categoryId, pricePaise: 100000, pricesByLocation, priceIsFrom: false, durationMin: 60, imagePath: null,
});
const artist = (id: string, serviceIds: string[], locationIds: string[]) => ({ id, slug: id, name: id, specialties: null, photoPath: null, serviceIds, locationIds, onlineOffAt: [] as string[] });
const studio = (id: string) => ({ id, slug: id, name: id, contact: { address: "", phone: "", whatsapp: "", mapsUrl: "" }, openingHours: {}, closures: [], pause: null });

const catalog: Catalog = {
  categories: [
    { id: "hands", slug: "hands", name: "Hands", imagePath: null },
    { id: "art", slug: "art", name: "Art", imagePath: null },
  ],
  services: [service("gel", "hands", { north: 80000 }), service("chrome", "art")],
  staff: [artist("riya", ["gel", "chrome"], ["south"]), artist("sana", ["gel"], ["north"]), artist("new", ["gel"], [])],
  team: [],
  locations: [studio("south"), studio("north")],
  bookingWindowDays: 30,
  cancelWindowHours: 24,
};

describe("menuAt", () => {
  it("offers only what the studio's own artists do, at its prices", () => {
    const north = menuAt(catalog, "north");
    expect(north.staff.map((s) => s.id)).toEqual(["sana"]);
    expect(north.services.map((s) => [s.id, s.pricePaise])).toEqual([["gel", 80000]]);
    expect(north.categories.map((c) => c.id)).toEqual(["hands"]);
    expect(menuAt(catalog, "south").services.map((s) => [s.id, s.pricePaise])).toEqual([["gel", 100000], ["chrome", 100000]]);
  });

  it("leaves out artists switched off online, only for customers and only at that studio", () => {
    const both = { ...catalog, staff: [{ ...artist("riya", ["gel"], ["south", "north"]), onlineOffAt: ["north"] }] };
    expect(menuAt(both, "north").staff.map((s) => s.id)).toEqual(["riya"]);
    expect(menuAt(both, "north", { online: true })).toMatchObject({ staff: [], services: [] });
    expect(menuAt(both, "south", { online: true }).staff.map((s) => s.id)).toEqual(["riya"]);
  });

  it("lists everything in a one-studio salon, even artists without shifts yet", () => {
    const only = menuAt({ ...catalog, locations: [studio("south")], staff: [artist("new", [], [])] }, "south");
    expect(only.staff.map((s) => s.id)).toEqual(["new"]);
    expect(only.services).toHaveLength(2);
  });
});
