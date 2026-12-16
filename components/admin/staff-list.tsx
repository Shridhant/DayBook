"use client";

import { Plus, UserPlus, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { Chip } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import type { LocationOption, StudioHours } from "@/server/admin/locations";
import type { StaffListItem } from "@/server/admin/staff-admin";
import { adminFetch, useMutation } from "./admin-kit";
import { AssignArtistDialog } from "./assign-artists";
import { StudioView } from "./location-switcher";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * `studios`: empty for a one-studio salon, where the column says nothing. `at`: the studio being
 * looked at; null lists everyone. Someone without any shifts yet shows everywhere, so they can't get lost.
 */
export function StaffList({ staff: everyone, canEdit, studios, at }: { staff: StaffListItem[]; canEdit: boolean; studios: LocationOption[]; at: { studio: LocationOption; hours: StudioHours } | null }) {
  const router = useRouter();
  const { run, busy } = useMutation();
  const [open, setOpen] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const here = at?.studio.id;
  const staff = here ? everyone.filter((s) => s.locationIds.includes(here) || s.locationIds.length === 0) : everyone;
  const others = here ? everyone.filter((s) => s.active && !s.locationIds.includes(here)) : [];
  const daysOf = (s: StaffListItem) => (here ? [...new Set(s.shifts.filter((x) => x.locationId === here).map((x) => x.weekday))] : s.workDays);
  // Switched off online at the studio on screen, or everywhere they work.
  const offline = (s: StaffListItem) => (here ? s.onlineOffAt.includes(here) : s.onlineOffAt.length > 0 && s.locationIds.every((id) => s.onlineOffAt.includes(id)));
  const [name, setName] = useState("");
  const [specialties, setSpecialties] = useState("");

  async function create() {
    let id = "";
    const ok = await run(async () => {
      id = (await adminFetch<{ id: string }>("/api/admin/staff", { method: "POST", body: { name, specialties } })).id;
    }, "Artist added");
    if (ok) router.push(`/admin/staff/${id}`);
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 empty:hidden">
        <StudioView all={!at} path="/admin/staff" />
        {canEdit && (
          <div className="ml-auto flex gap-1.5">
            {at && staff.length > 0 && others.length > 0 && (
              <Button onClick={() => setAssigning(true)}>
                <UserPlus /> Add from your team
              </Button>
            )}
            <Button variant="primary" onClick={() => setOpen(true)}>
              <Plus /> {at ? "New artist" : "Add artist"}
            </Button>
          </div>
        )}
      </div>
      {staff.length === 0 ? (
        at && others.length > 0 ? (
          <EmptyState
            icon={Users}
            title={`Nobody works at ${at.studio.name} yet`}
            action={
              canEdit && (
                <Button variant="primary" onClick={() => setAssigning(true)}>
                  <UserPlus /> Add from your team
                </Button>
              )
            }
          >
            Choose which of your artists work here, and on which days. Someone can work at two studios, even on the same day.
          </EmptyState>
        ) : (
          <EmptyState icon={Users} title="No artists yet">
            Add your team so customers can book them.
          </EmptyState>
        )
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="th">Artist</th>
                <th className="th">Works</th>
                {studios.length > 0 && <th className="th">{at ? "Also works at" : "Studio"}</th>}
                <th className="th">Services</th>
                <th className="th">Status</th>
              </tr>
            </thead>
            <tbody>
              {staff.map((s) => (
                <tr key={s.id} className="transition-colors hover:bg-canvas/60">
                  <td className="td min-w-44">
                    <Link href={`/admin/staff/${s.id}`} className="flex items-center gap-2.5 font-medium hover:underline">
                      <Avatar name={s.name} src={s.photoPath} size="md" />
                      <span>
                        <span className="block">{s.name}</span>
                        {s.specialties && <span className="block text-xs font-normal text-muted">{s.specialties}</span>}
                      </span>
                    </Link>
                  </td>
                  <td className="td whitespace-nowrap text-muted">{daysOf(s).length ? daysOf(s).map((d) => DAYS[d]).join(" ") : "No shifts"}</td>
                  {studios.length > 0 && (
                    <td className="td min-w-36 text-muted">{studios.filter((l) => l.id !== here && s.locationIds.includes(l.id)).map((l) => l.name).join(", ") || "–"}</td>
                  )}
                  <td className="td tabular-nums">{s.skillCount}</td>
                  <td className="td">
                    <span className="flex flex-wrap gap-1">
                      {!s.active ? <Chip>Not bookable</Chip> : offline(s) ? <Chip>Front desk only</Chip> : <Chip tone="success">Bookable</Chip>}
                      {s.showOnWebsite ? <Chip tone="accent">On website</Chip> : <Chip>Hidden</Chip>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {assigning && at && (
        <AssignArtistDialog
          studio={at.studio}
          hours={at.hours}
          staff={others}
          names={Object.fromEntries(studios.map((l) => [l.id, l.name]))}
          onDone={() => setAssigning(false)}
        />
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          size="sm"
          title="New artist"
          description={at ? `You can add their photo, services and days at ${at.studio.name} next.` : "You can add their photo, services and hours next."}
          footer={
            <>
              <Button size="md" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button size="md" variant="primary" loading={busy} disabled={name.trim().length < 2} onClick={create}>
                Add artist
              </Button>
            </>
          }
        >
          <Field label="Name">
            <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} autoFocus />
          </Field>
          <Field label="Specialties" hint="Shown on the website, e.g. Extensions, nail art">
            <Input value={specialties} maxLength={120} onChange={(e) => setSpecialties(e.target.value)} />
          </Field>
        </DialogContent>
      </Dialog>
    </>
  );
}
