import { describe, expect, it } from "vitest";
import { fitShifts } from "@/lib/shifts";

const at = (locationId: string, start: string, end: string, weekday = 5) => ({ weekday, start, end, locationId });

describe("fitShifts", () => {
  it("splits a day between two studios", () => {
    expect(fitShifts([at("a", "11:00", "20:00")], [at("b", "15:00", "20:00")])).toEqual([at("a", "11:00", "15:00"), at("b", "15:00", "20:00")]);
    expect(fitShifts([at("a", "11:00", "20:00")], [at("b", "11:00", "15:00")])).toEqual([at("a", "15:00", "20:00"), at("b", "11:00", "15:00")]);
  });

  it("keeps both ends when the new hours are in the middle", () => {
    expect(fitShifts([at("a", "11:00", "20:00")], [at("b", "13:00", "16:00")])).toEqual([at("a", "11:00", "13:00"), at("a", "16:00", "20:00"), at("b", "13:00", "16:00")]);
  });

  it("moves the whole day, and leaves other days and hours that only touch alone", () => {
    const monday = at("a", "11:00", "20:00", 1);
    expect(fitShifts([monday, at("a", "12:00", "19:00")], [at("b", "11:00", "20:00")])).toEqual([monday, at("b", "11:00", "20:00")]);
    expect(fitShifts([at("a", "11:00", "15:00")], [at("b", "15:00", "20:00")])).toHaveLength(2);
  });
});
