import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import type { AdminUser } from "@/server/admin/auth";
import { AdminError } from "@/server/admin/http";
import { createLocation } from "@/server/admin/locations";
import {
  addSeats, assertSeatAccess, createSeatGroup, deleteSeat, deleteSeatGroup, getPublicSeats, getSeatBoard, getSeatsVersion, renameSeatGroup,
  seatGroupLocation, setSeatsPublic, setSeatStatus, updateSeat,
} from "@/server/seats";
import { MAIN_STUDIO, testSql } from "../helpers/test-db";

/** Seats (the studio's chairs) against the TEST database. */

const tag = `st${Date.now().toString(36)}`;
const ids: Record<string, string> = {};

const desk = (locationId: string | null = null): AdminUser => ({ id: ids.user, name: "Desk Seat", email: "x@daybook.test", role: "receptionist", staffId: null, locationId });

const seatsOf = async (groupId: string) =>
  testSql<{ id: string; name: string; status: string; free_at: Date | null }[]>`select id, name, status, free_at from seats where group_id = ${groupId} order by sort_order`;

beforeAll(async () => {
  ids.north = (
    await createLocation({ name: `${tag} North`, address: null, phone: null, whatsapp: null, mapsUrl: null, gstin: null, billingAddress: null, invoicePrefix: "STN", cashFloatPaise: null })
  ).id;
  const [u] = await testSql`insert into users (name, email, role) values ('Desk Seat', ${`${tag}@daybook.test`}, 'receptionist') returning id`;
  ids.user = u.id;
});

afterEach(async () => {
  await testSql`delete from seat_groups where location_id in ${testSql([MAIN_STUDIO, ids.north])}`;
  await testSql`update locations set seats_public = false where id in ${testSql([MAIN_STUDIO, ids.north])}`;
});

afterAll(async () => {
  await testSql`delete from users where id = ${ids.user}`;
  await testSql`delete from locations where id = ${ids.north}`;
  await Promise.all([testSql.end(), sql.end()]);
});

describe("groups and seats", () => {
  it("creates a group with numbered seats, all free and shown", async () => {
    const { id } = await createSeatGroup(MAIN_STUDIO, { name: "Nails", count: 3 });
    const board = await getSeatBoard(MAIN_STUDIO);
    expect(board.isPublic).toBe(false);
    expect(board.groups).toHaveLength(1);
    expect(board.groups[0]).toMatchObject({ id, name: "Nails" });
    expect(board.groups[0].seats.map((s) => [s.name, s.status, s.showOnWebsite])).toEqual([
      ["Nails 1", "free", true],
      ["Nails 2", "free", true],
      ["Nails 3", "free", true],
    ]);
  });

  it("refuses a second group with the same name at a studio, but not at another", async () => {
    await createSeatGroup(MAIN_STUDIO, { name: "Nails", count: 1 });
    await expect(createSeatGroup(MAIN_STUDIO, { name: " nails ", count: 1 })).rejects.toMatchObject({ code: "23505" });
    await expect(createSeatGroup(ids.north, { name: "Nails", count: 1 })).resolves.toHaveProperty("id");
  });

  it("adds seats numbered on from the last, up to the limit", async () => {
    const { id } = await createSeatGroup(MAIN_STUDIO, { name: "Pedicure", count: 2 });
    await addSeats(id, 2);
    expect((await seatsOf(id)).map((s) => s.name)).toEqual(["Pedicure 1", "Pedicure 2", "Pedicure 3", "Pedicure 4"]);
    await expect(addSeats(id, 27)).rejects.toBeInstanceOf(AdminError);
    expect(await seatsOf(id)).toHaveLength(4);
  });

  it("renames a group and the seats still named after it, not ones renamed by hand", async () => {
    const { id } = await createSeatGroup(MAIN_STUDIO, { name: "Nails", count: 2 });
    const [first] = await seatsOf(id);
    await updateSeat(first.id, { name: "Window seat" });
    await renameSeatGroup(id, "Manicure");
    expect((await seatsOf(id)).map((s) => s.name)).toEqual(["Window seat", "Manicure 2"]);
  });

  it("removes a seat, and a group with its seats", async () => {
    const { id } = await createSeatGroup(MAIN_STUDIO, { name: "Hair", count: 2 });
    const [first] = await seatsOf(id);
    await deleteSeat(first.id);
    expect(await seatsOf(id)).toHaveLength(1);
    await deleteSeatGroup(id);
    expect(await seatsOf(id)).toHaveLength(0);
    expect((await getSeatBoard(MAIN_STUDIO)).groups).toHaveLength(0);
  });
});

describe("status", () => {
  it("sets occupied with a free-around time, and clears the time when it's freed", async () => {
    const { id } = await createSeatGroup(MAIN_STUDIO, { name: "Nails", count: 1 });
    const [seat] = await seatsOf(id);
    const before = Date.now();
    await setSeatStatus(desk(), seat.id, { status: "occupied", freeInMin: 30 });
    const [busy] = await seatsOf(id);
    expect(busy.status).toBe("occupied");
    expect(busy.free_at?.getTime()).toBeGreaterThanOrEqual(before + 29 * 60_000);

    const [shown] = (await getSeatBoard(MAIN_STUDIO)).groups[0].seats;
    expect(shown).toMatchObject({ status: "occupied", statusBy: "Desk Seat" });
    expect(shown.freeAt).not.toBeNull();

    await setSeatStatus(desk(), seat.id, { status: "free", freeInMin: 30 });
    expect((await seatsOf(id))[0]).toMatchObject({ status: "free", free_at: null });
  });

  it("only keeps a free-around time with occupied", async () => {
    const { id } = await createSeatGroup(MAIN_STUDIO, { name: "Nails", count: 1 });
    const [seat] = await seatsOf(id);
    await setSeatStatus(desk(), seat.id, { status: "break", freeInMin: 15 });
    expect((await seatsOf(id))[0]).toMatchObject({ status: "break", free_at: null });
  });

  it("shows yesterday's occupied as free, with nobody named", async () => {
    const { id } = await createSeatGroup(MAIN_STUDIO, { name: "Nails", count: 1 });
    const [seat] = await seatsOf(id);
    await setSeatStatus(desk(), seat.id, { status: "occupied", freeInMin: null });
    await testSql`update seats set status_at = now() - interval '2 days' where id = ${seat.id}`;
    expect((await getSeatBoard(MAIN_STUDIO)).groups[0].seats[0]).toMatchObject({ status: "free", statusBy: null });
  });

  it("changes the board's version when a seat is tapped", async () => {
    const { id } = await createSeatGroup(MAIN_STUDIO, { name: "Nails", count: 1 });
    const [seat] = await seatsOf(id);
    const before = await getSeatsVersion(MAIN_STUDIO);
    await setSeatStatus(desk(), seat.id, { status: "occupied", freeInMin: null });
    const after = await getSeatsVersion(MAIN_STUDIO);
    expect(after).not.toBe(before);
    await setSeatsPublic(MAIN_STUDIO, true);
    expect(await getSeatsVersion(MAIN_STUDIO)).not.toBe(after);
  });
});

describe("on the website", () => {
  const ours = async () => (await getPublicSeats()).studios.filter((s) => s.id === MAIN_STUDIO || s.id === ids.north);

  it("shows nothing until the studio turns it on, then only seats left visible", async () => {
    const { id } = await createSeatGroup(MAIN_STUDIO, { name: "Nails", count: 2 });
    const [first, second] = await seatsOf(id);
    expect(await ours()).toEqual([]);

    await setSeatsPublic(MAIN_STUDIO, true);
    await updateSeat(second.id, { showOnWebsite: false });
    await setSeatStatus(desk(), first.id, { status: "occupied", freeInMin: 20 });
    const [studio] = await ours();
    expect(studio.groups).toHaveLength(1);
    expect(studio.groups[0].seats).toHaveLength(1);
    // Customers get the status and a rough time, never who set it.
    expect(Object.keys(studio.groups[0].seats[0]).sort()).toEqual(["freeAt", "id", "name", "status"]);
    expect(studio.groups[0].seats[0]).toMatchObject({ name: first.name, status: "occupied" });
  });

  it("leaves out a group whose seats are all hidden, and a studio closed to customers", async () => {
    const { id } = await createSeatGroup(ids.north, { name: "Nails", count: 1 });
    await setSeatsPublic(ids.north, true);
    // A new studio starts closed (AGENTS.md §7 "Locations").
    expect(await ours()).toEqual([]);
    await testSql`update locations set active = true where id = ${ids.north}`;
    try {
      expect((await ours()).map((s) => s.id)).toEqual([ids.north]);
      const [seat] = await seatsOf(id);
      await updateSeat(seat.id, { showOnWebsite: false });
      expect(await ours()).toEqual([]);
    } finally {
      await testSql`update locations set active = false where id = ${ids.north}`;
    }
  });
});

describe("access", () => {
  it("a front desk login kept to one studio can't touch another's seats", async () => {
    const { id } = await createSeatGroup(ids.north, { name: "Nails", count: 1 });
    const [seat] = await seatsOf(id);
    await expect(seatGroupLocation(desk(MAIN_STUDIO), id)).rejects.toMatchObject({ status: 404 });
    await expect(assertSeatAccess(desk(MAIN_STUDIO), seat.id)).rejects.toMatchObject({ status: 404 });
    await expect(seatGroupLocation(desk(ids.north), id)).resolves.toBe(ids.north);
    await expect(assertSeatAccess(desk(null), seat.id)).resolves.toBeUndefined();
  });
});
