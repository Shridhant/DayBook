"use client";

import { ExternalLink, EyeOff, Globe, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { OptionCard } from "@/components/ui/choice";
import { ConfirmDialog, Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Switch } from "@/components/ui/toggle";
import { SEAT_COLOR, SeatChair } from "@/components/seats/seat-chair";
import { upcoming, useClock } from "@/components/seats/use-clock";
import {
  countSeats, FREE_IN_OPTIONS, freeAroundLabel, inUseCount, MAX_GROUP_SEATS, SEAT_NAME_MAX, SEAT_STATUS_LABEL, SEAT_STATUSES,
  type SeatStatus,
} from "@/lib/seats";
import { formatDuration, formatInstantTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import type { AdminSeat, AdminSeatGroup, SeatBoard as Board } from "@/server/seats";
import { adminFetch, useMutation } from "./admin-kit";
import { useLiveSchedule } from "./use-live-schedule";

/**
 * The Seats page (AGENTS.md §7 "Seats"): the studio's chairs in named groups. Tap a seat to set it
 * free, occupied, on a break or not in use; that's all it does (bookings never change). Groups and
 * seats are added, renamed, hidden from the website or removed here too. Updates live, like the
 * calendar, so two front-desk screens agree.
 */

const SUGGESTED_GROUPS = ["Nails", "Pedicure", "Hair", "Lashes", "Brows", "Spa"];

type Open =
  | { kind: "seat"; seatId: string }
  | { kind: "removeSeat"; seat: AdminSeat }
  | { kind: "newGroup"; name: string }
  | { kind: "renameGroup"; group: AdminSeatGroup }
  | { kind: "addSeats"; group: AdminSeatGroup }
  | { kind: "removeGroup"; group: AdminSeatGroup };

/** A tap shown straight away, until the refreshed board (a newer version) arrives. */
type Optimistic = { version: string; seats: Record<string, { status: SeatStatus; freeAt: string | null }> };

export function SeatBoard({ locationId, studioActive, board, version }: { locationId: string; studioActive: boolean; board: Board; version: string }) {
  const [open, setOpen] = useState<Open | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [optimistic, setOptimistic] = useState<Optimistic>({ version, seats: {} });
  const { run } = useMutation();
  const now = useClock();
  useLiveSchedule({ url: `/api/admin/seats/version?studio=${locationId}`, version, paused: open !== null || menuOpen });

  const shown = (seat: AdminSeat): AdminSeat => {
    const tap = optimistic.version === version ? optimistic.seats[seat.id] : undefined;
    return tap ? { ...seat, ...tap } : seat;
  };
  const groups = board.groups.map((g) => ({ ...g, seats: g.seats.map(shown) }));
  const allSeats = groups.flatMap((g) => g.seats);
  const seatOpen = open?.kind === "seat" ? groups.flatMap((g) => g.seats.map((s) => ({ seat: s, group: g }))).find((x) => x.seat.id === open.seatId) : undefined;
  const close = () => setOpen(null);

  function setStatus(seat: AdminSeat, status: SeatStatus, freeInMin: number | null) {
    // Shown until the refresh brings the server's own time; the clock is at most 30s behind.
    const freeAt = status === "occupied" && freeInMin && now !== null ? new Date(now + freeInMin * 60_000).toISOString() : null;
    setOptimistic((o) => ({ version, seats: { ...(o.version === version ? o.seats : {}), [seat.id]: { status, freeAt } } }));
    close();
    void run(async () => {
      try {
        await adminFetch(`/api/admin/seats/${seat.id}/status`, { method: "PUT", body: { status, freeInMin } });
      } catch (error) {
        setOptimistic((o) => ({ ...o, seats: Object.fromEntries(Object.entries(o.seats).filter(([id]) => id !== seat.id)) }));
        throw error;
      }
    });
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
        <Overview seats={allSeats} />
        <WebsiteCard locationId={locationId} isPublic={board.isPublic} studioActive={studioActive} />
      </div>

      {groups.length === 0 ? (
        <EmptyBoard onAdd={(name) => setOpen({ kind: "newGroup", name })} />
      ) : (
        <>
          {groups.map((group) => (
            <GroupCard
              key={group.id}
              group={group}
              now={now}
              onSeat={(seat) => setOpen({ kind: "seat", seatId: seat.id })}
              onMenuChange={setMenuOpen}
              onAction={(kind) => setOpen({ kind, group })}
            />
          ))}
          <button
            type="button"
            onClick={() => setOpen({ kind: "newGroup", name: "" })}
            className="flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-line text-[13px] font-medium text-muted outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:ring-3 focus-visible:ring-accent/25"
          >
            <Plus aria-hidden className="size-4" /> Add a group
          </button>
        </>
      )}

      {seatOpen && (
        <SeatDialog
          seat={seatOpen.seat}
          groupName={seatOpen.group.name}
          isPublic={board.isPublic}
          now={now}
          onStatus={(status, freeInMin) => setStatus(seatOpen.seat, status, freeInMin)}
          onRemove={() => setOpen({ kind: "removeSeat", seat: seatOpen.seat })}
          onClose={close}
        />
      )}
      {open?.kind === "newGroup" && <GroupDialog mode={{ kind: "new", locationId, name: open.name, taken: groups.map((g) => g.name) }} onClose={close} />}
      {open?.kind === "renameGroup" && <GroupDialog mode={{ kind: "rename", group: open.group }} onClose={close} />}
      {open?.kind === "addSeats" && <AddSeatsDialog group={open.group} onClose={close} />}
      <ConfirmDialog
        open={open?.kind === "removeGroup"}
        onOpenChange={(o) => !o && close()}
        tone="danger"
        title={open?.kind === "removeGroup" ? `Remove ${open.group.name}?` : "Remove group?"}
        description={open?.kind === "removeGroup" ? `Its ${open.group.seats.length === 1 ? "seat goes" : `${open.group.seats.length} seats go`} too. Bookings aren't affected.` : undefined}
        confirmLabel="Remove group"
        onConfirm={async () => {
          if (open?.kind === "removeGroup") await run(() => adminFetch(`/api/admin/seats/groups/${open.group.id}`, { method: "DELETE" }), `${open.group.name} removed`);
        }}
      />
      <ConfirmDialog
        open={open?.kind === "removeSeat"}
        onOpenChange={(o) => !o && close()}
        tone="danger"
        title={open?.kind === "removeSeat" ? `Remove ${open.seat.name}?` : "Remove seat?"}
        description="It disappears from this board and the website. Bookings aren't affected."
        confirmLabel="Remove seat"
        onConfirm={async () => {
          if (open?.kind === "removeSeat") await run(() => adminFetch(`/api/admin/seats/${open.seat.id}`, { method: "DELETE" }), `${open.seat.name} removed`);
        }}
      />
    </div>
  );
}

/* ---------- Top: how many are free, and the website switch ---------- */

function Overview({ seats }: { seats: AdminSeat[] }) {
  const counts = countSeats(seats.map((s) => s.status));
  const inUse = inUseCount(counts);
  return (
    <section aria-label="Right now" className="card flex flex-col justify-between gap-4 p-4 sm:flex-row sm:items-center sm:p-5">
      <div>
        <p className="text-[13px] font-medium text-muted">Free right now</p>
        <p className="mt-1 text-4xl font-semibold tracking-tight tabular-nums">
          {counts.free}
          <span className="text-xl font-normal text-muted">/{inUse}</span>
        </p>
        <p className="text-[13px] text-muted">{inUse === counts.total ? "seats" : `seats in use · ${counts.out} not in use`}</p>
      </div>
      <ul className="grid grid-cols-2 gap-x-6 gap-y-2 text-[13px]">
        {SEAT_STATUSES.map((s) => (
          <li key={s} className="flex items-center gap-2">
            <span aria-hidden className={cn("size-2.5 rounded-full", SEAT_COLOR[s].dot)} />
            <span className="text-muted">{SEAT_STATUS_LABEL[s]}</span>
            <span className="ml-auto font-medium tabular-nums">{counts[s]}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function WebsiteCard({ locationId, isPublic, studioActive }: { locationId: string; isPublic: boolean; studioActive: boolean }) {
  const { run, busy } = useMutation();
  return (
    <section aria-label="On the website" className="card flex items-start gap-3 p-4 sm:p-5">
      <span className="stat-tile stat-tone-teal flex size-9 shrink-0 items-center justify-center rounded-[10px] text-white">
        <Globe aria-hidden className="size-4.5" />
      </span>
      <div className="min-w-0 flex-1">
        <label htmlFor="seats-public" className="text-[14px] font-medium">
          Show live on the website
        </label>
        <p className="mt-0.5 text-[12px] text-muted">
          {studioActive
            ? "Customers see which seats are free on your home page and the live page, as you tap them. Seats you hide never show."
            : "This studio is closed to customers, so its seats aren't shown yet."}
        </p>
        {isPublic && studioActive && (
          <a href="/live" target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-[13px] font-medium text-accent-hover hover:underline">
            Open the live page <ExternalLink aria-hidden className="size-3.5" />
          </a>
        )}
      </div>
      <Switch
        id="seats-public"
        checked={isPublic}
        disabled={busy}
        onCheckedChange={(on) =>
          run(() => adminFetch("/api/admin/seats/website", { method: "PUT", body: { locationId, isPublic: on } }), on ? "Seats are on the website" : "Seats hidden from the website")
        }
      />
    </section>
  );
}

function EmptyBoard({ onAdd }: { onAdd: (name: string) => void }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-line px-6 py-14 text-center">
      <SeatChair status="free" className="size-16" />
      <p className="mt-3 text-[14px] font-medium">Add your seats</p>
      <p className="mt-1 max-w-sm text-[13px] text-muted">Make a group for each kind of chair, like Nails or Pedicure, and say how many there are.</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        {SUGGESTED_GROUPS.slice(0, 3).map((name) => (
          <Button key={name} size="md" onClick={() => onAdd(name)}>
            <Plus /> {name}
          </Button>
        ))}
        <Button size="md" variant="primary" onClick={() => onAdd("")}>
          <Plus /> Another group
        </Button>
      </div>
    </div>
  );
}

/* ---------- A group of seats ---------- */

type GroupAction = "renameGroup" | "addSeats" | "removeGroup";

function GroupCard({
  group,
  now,
  onSeat,
  onMenuChange,
  onAction,
}: {
  group: AdminSeatGroup;
  now: number | null;
  onSeat: (seat: AdminSeat) => void;
  onMenuChange: (open: boolean) => void;
  onAction: (kind: GroupAction) => void;
}) {
  const counts = countSeats(group.seats.map((s) => s.status));
  const full = group.seats.length >= MAX_GROUP_SEATS;
  return (
    <section aria-labelledby={`group-${group.id}`} className="card p-4 sm:p-5">
      <header className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 id={`group-${group.id}`} className="truncate text-[15px] font-semibold tracking-[-0.01em]">
            {group.name}
          </h2>
          <p className="text-[12px] text-muted">
            {group.seats.length === 0 ? "No seats yet" : `${counts.free} of ${inUseCount(counts)} free`}
          </p>
        </div>
        <Menu onOpenChange={onMenuChange}>
          <MenuTrigger asChild>
            <Button variant="ghost" size="icon" className="max-sm:size-11" aria-label={`${group.name}: more`}>
              <MoreHorizontal />
            </Button>
          </MenuTrigger>
          <MenuContent align="end">
            <MenuItem disabled={full} onSelect={() => onAction("addSeats")}>
              <Plus /> Add seats
            </MenuItem>
            <MenuItem onSelect={() => onAction("renameGroup")}>
              <Pencil /> Rename
            </MenuItem>
            <MenuSeparator />
            <MenuItem tone="danger" onSelect={() => onAction("removeGroup")}>
              <Trash2 /> Remove group
            </MenuItem>
          </MenuContent>
        </Menu>
      </header>
      <ul className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5 xl:grid-cols-7">
        {group.seats.map((seat) => (
          <li key={seat.id}>
            <SeatTile seat={seat} now={now} onClick={() => onSeat(seat)} />
          </li>
        ))}
        {!full && (
          <li>
            <button
              type="button"
              onClick={() => onAction("addSeats")}
              aria-label={`Add seats to ${group.name}`}
              className="flex h-full min-h-28 w-full flex-col items-center justify-center gap-1 rounded-2xl border border-dashed border-line text-[12px] text-muted outline-none transition-colors hover:bg-hover hover:text-ink focus-visible:ring-3 focus-visible:ring-accent/25"
            >
              <Plus aria-hidden className="size-5" /> Add
            </button>
          </li>
        )}
      </ul>
    </section>
  );
}

/** "Occupied · free around 4:30 pm", short enough for a tile. */
function tileLine(seat: AdminSeat, now: number | null): string {
  const freeAt = upcoming(seat.freeAt, now);
  return freeAt ? `till ~${formatInstantTime(freeAt)}` : SEAT_STATUS_LABEL[seat.status];
}

function SeatTile({ seat, now, onClick }: { seat: AdminSeat; now: number | null; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${seat.name}: ${SEAT_STATUS_LABEL[seat.status]}${seat.showOnWebsite ? "" : ", hidden from the website"}. Change`}
      className={cn(
        "relative flex min-h-28 w-full flex-col items-center rounded-2xl border px-2 pt-3 pb-2.5 text-center outline-none",
        "transition-[background-color,border-color,box-shadow] duration-300 hover:shadow-[0_4px_14px_-6px_rgb(17_24_39/0.25)] focus-visible:ring-3 focus-visible:ring-accent/25",
        SEAT_COLOR[seat.status].tile,
      )}
    >
      {!seat.showOnWebsite && <EyeOff aria-hidden className="absolute top-2 right-2 size-3.5 text-muted" />}
      <SeatChair status={seat.status} className="size-12 sm:size-14" />
      <span className="mt-1.5 w-full truncate text-[13px] font-medium">{seat.name}</span>
      <span className="w-full truncate text-[11px] text-muted">{tileLine(seat, now)}</span>
    </button>
  );
}

/* ---------- Dialogs ---------- */

function SeatDialog({
  seat,
  groupName,
  isPublic,
  now,
  onStatus,
  onRemove,
  onClose,
}: {
  seat: AdminSeat;
  groupName: string;
  isPublic: boolean;
  now: number | null;
  onStatus: (status: SeatStatus, freeInMin: number | null) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const { run, busy } = useMutation();
  const [askFreeIn, setAskFreeIn] = useState(false);
  const [name, setName] = useState(seat.name);
  const freeAt = upcoming(seat.freeAt, now);
  const setLine = seat.statusBy ? `Set by ${seat.statusBy} at ${formatInstantTime(new Date(seat.statusAt))}` : null;

  function rename(e: FormEvent) {
    e.preventDefault();
    if (name.trim() === seat.name) return;
    void run(() => adminFetch(`/api/admin/seats/${seat.id}`, { method: "PATCH", body: { name } }), "Seat renamed");
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm" title={seat.name} description={[groupName, freeAt ? freeAroundLabel(freeAt) : null, setLine].filter(Boolean).join(" · ")}>
        <div role="group" aria-label="Status" className="grid grid-cols-2 gap-2">
          {SEAT_STATUSES.map((s) => (
            <OptionCard
              key={s}
              indicator="none"
              selected={(askFreeIn ? "occupied" : seat.status) === s}
              className="min-h-12 justify-start gap-2.5 px-3 text-[14px] font-medium"
              onClick={() => (s === "occupied" ? setAskFreeIn(true) : onStatus(s, null))}
            >
              <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", SEAT_COLOR[s].dot)} />
              {SEAT_STATUS_LABEL[s]}
            </OptionCard>
          ))}
        </div>
        {askFreeIn && (
          <div>
            <p className="mb-2 text-[13px] font-medium">Free again in about</p>
            <div className="flex flex-wrap gap-2">
              {FREE_IN_OPTIONS.map((m) => (
                <Button key={m} size="md" className="max-sm:h-11" onClick={() => onStatus("occupied", m)}>
                  {formatDuration(m)}
                </Button>
              ))}
              <Button size="md" variant="muted" className="max-sm:h-11" onClick={() => onStatus("occupied", null)}>
                Not sure
              </Button>
            </div>
            <p className="mt-2 text-[12px] text-muted">Customers see roughly when it frees up.</p>
          </div>
        )}

        <div className="space-y-4 border-t border-line pt-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <label htmlFor={`web-${seat.id}`} className="text-[13px] font-medium">
                Show on the website
              </label>
              <p className="text-[12px] text-muted">{isPublic ? "Customers can see this seat." : "The website display is off for this studio."}</p>
            </div>
            <Switch
              id={`web-${seat.id}`}
              checked={seat.showOnWebsite}
              disabled={busy}
              onCheckedChange={(on) => run(() => adminFetch(`/api/admin/seats/${seat.id}`, { method: "PATCH", body: { showOnWebsite: on } }), on ? "Shown on the website" : "Hidden from the website")}
            />
          </div>
          <form onSubmit={rename} className="flex items-end gap-2">
            <Field label="Name" className="min-w-0 flex-1">
              <Input value={name} maxLength={SEAT_NAME_MAX} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Button type="submit" size="md" loading={busy} disabled={!name.trim() || name.trim() === seat.name}>
              Save
            </Button>
          </form>
          <Button variant="danger" size="md" onClick={onRemove}>
            <Trash2 /> Remove seat
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function CountField({ value, onChange, max }: { value: number; onChange: (n: number) => void; max: number }) {
  return (
    <Field label="How many seats" hint={`Up to ${max}`}>
      <div className="flex items-center gap-2">
        <Button type="button" size="md" className="size-11 sm:size-9" aria-label="One fewer" disabled={value <= 1} onClick={() => onChange(value - 1)}>
          −
        </Button>
        <Input
          inputMode="numeric"
          className="w-16 text-center tabular-nums"
          value={String(value)}
          onChange={(e) => {
            const n = Number(e.target.value.replace(/\D/g, ""));
            onChange(Math.min(max, Math.max(1, n || 1)));
          }}
        />
        <Button type="button" size="md" className="size-11 sm:size-9" aria-label="One more" disabled={value >= max} onClick={() => onChange(value + 1)}>
          +
        </Button>
      </div>
    </Field>
  );
}

type GroupMode = { kind: "new"; locationId: string; name: string; taken: string[] } | { kind: "rename"; group: AdminSeatGroup };

function GroupDialog({ mode, onClose }: { mode: GroupMode; onClose: () => void }) {
  const { run, busy } = useMutation();
  const [name, setName] = useState(mode.kind === "new" ? mode.name : mode.group.name);
  const [count, setCount] = useState(4);
  const taken = new Set((mode.kind === "new" ? mode.taken : []).map((n) => n.toLowerCase()));
  const suggestions = SUGGESTED_GROUPS.filter((n) => !taken.has(n.toLowerCase()));

  async function save(e: FormEvent) {
    e.preventDefault();
    const ok =
      mode.kind === "new"
        ? await run(() => adminFetch("/api/admin/seats/groups", { method: "POST", body: { locationId: mode.locationId, name, count } }), `${name.trim()} added`)
        : await run(() => adminFetch(`/api/admin/seats/groups/${mode.group.id}`, { method: "PATCH", body: { name } }), "Group renamed");
    if (ok) onClose();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm" title={mode.kind === "new" ? "Add a group" : `Rename ${mode.group.name}`} description={mode.kind === "new" ? "A kind of chair or station, and how many you have." : "Seats named after the group are renamed too."}>
        <form id="seat-group" onSubmit={save} className="space-y-4">
          <Field label="Name">
            <Input value={name} maxLength={SEAT_NAME_MAX} placeholder="Nails" autoFocus onChange={(e) => setName(e.target.value)} />
          </Field>
          {mode.kind === "new" && suggestions.length > 0 && (
            <div className="-mt-2 flex flex-wrap gap-1.5">
              {suggestions.map((s) => (
                <Button key={s} type="button" size="sm" variant={name === s ? "primary" : "muted"} className="max-sm:h-9" onClick={() => setName(s)}>
                  {s}
                </Button>
              ))}
            </div>
          )}
          {mode.kind === "new" && <CountField value={count} max={MAX_GROUP_SEATS} onChange={setCount} />}
        </form>
        <div className="flex justify-end gap-2">
          <Button size="md" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="seat-group" size="md" variant="primary" loading={busy} disabled={!name.trim()}>
            {mode.kind === "new" ? `Add ${count} seat${count === 1 ? "" : "s"}` : "Save"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function AddSeatsDialog({ group, onClose }: { group: AdminSeatGroup; onClose: () => void }) {
  const { run, busy } = useMutation();
  const max = MAX_GROUP_SEATS - group.seats.length;
  const [count, setCount] = useState(Math.min(1, max));

  async function save(e: FormEvent) {
    e.preventDefault();
    if (await run(() => adminFetch(`/api/admin/seats/groups/${group.id}/seats`, { method: "POST", body: { count } }), `${count} seat${count === 1 ? "" : "s"} added`)) onClose();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="sm" title={`Add seats to ${group.name}`} description="They're numbered on from the last one. Rename any of them later.">
        <form id="seat-add" onSubmit={save}>
          <CountField value={count} max={max} onChange={setCount} />
        </form>
        <div className="flex justify-end gap-2">
          <Button size="md" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="seat-add" size="md" variant="primary" loading={busy}>
            Add {count} seat{count === 1 ? "" : "s"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
