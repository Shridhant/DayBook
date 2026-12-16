import { describe, expect, it } from "vitest";
import { locationContact } from "@/lib/locations";
import { lowestPrice, priceAt } from "@/lib/prices";
import { site } from "@/lib/site";

const BLANK = { address: null, phone: null, whatsapp: null, maps_url: null };

describe("locationContact", () => {
  it("uses the salon's own details for its only studio", () => {
    expect(locationContact(BLANK, true)).toEqual({ address: site.address, phone: site.phone, whatsapp: site.whatsapp, mapsUrl: site.mapsUrl });
  });

  it("never sends people to another studio's address when there are several", () => {
    expect(locationContact(BLANK, false)).toEqual({ address: "", phone: site.phone, whatsapp: site.whatsapp, mapsUrl: "" });
  });

  it("drops the salon's map link once the studio has an address of its own", () => {
    expect(locationContact({ ...BLANK, address: "New place" }, true)).toMatchObject({ address: "New place", mapsUrl: "" });
  });
});

describe("prices per studio", () => {
  const gel = { pricePaise: 100000, pricesByLocation: { b: 120000 } };

  it("uses the studio's own price, else the menu price", () => {
    expect(priceAt(gel, "a")).toBe(100000);
    expect(priceAt(gel, "b")).toBe(120000);
  });

  it("finds the lowest price and whether studios differ", () => {
    expect(lowestPrice(gel, ["a", "b"])).toEqual({ pricePaise: 100000, varies: true });
    expect(lowestPrice(gel, ["b"])).toEqual({ pricePaise: 120000, varies: false });
    expect(lowestPrice(gel, [])).toEqual({ pricePaise: 100000, varies: false });
  });
});
