"use client";

import { Check, Store } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger, Select } from "@/components/ui/menu";
import { ADMIN_LOCATION_COOKIE } from "@/lib/locations";
import type { AdminScope } from "@/server/admin/locations";

/**
 * Which studio the admin is looking at (AGENTS.md §7 "Locations"). The choice is a cookie the
 * server pages read; forms take their studio from the page, never from the cookie.
 */

const ScopeContext = createContext<AdminScope | null>(null);

export const AdminScopeProvider = ScopeContext.Provider;

/** The studio on screen and the ones this person may see. `several` is false for a one-studio salon: show nothing extra. */
export function useAdminScope(): AdminScope {
  const scope = useContext(ScopeContext);
  if (!scope) throw new Error("useAdminScope needs the admin shell.");
  return scope;
}

/** Makes a studio the one on screen; follow with a navigation or `router.refresh()`. */
export function viewStudio(locationId: string) {
  document.cookie = `${ADMIN_LOCATION_COOKIE}=${locationId}; path=/admin; max-age=31536000; samesite=lax${window.location.protocol === "https:" ? "; secure" : ""}`;
}

export const studioLabel = (l: { name: string; active: boolean }) => (l.active ? l.name : `${l.name} (not open)`);

/** The sidebar's brand block as a studio menu. `children` is the trigger's content. */
export function StudioMenu({ side, className, children }: { side: "bottom" | "right"; className?: string; children: ReactNode }) {
  const router = useRouter();
  const { current, options } = useAdminScope();

  function pick(id: string) {
    if (id === current.id) return;
    viewStudio(id);
    // A booking or studio opened by link would bring the page back to the one being left.
    const url = new URL(window.location.href);
    if (url.searchParams.has("booking") || url.searchParams.has("studio")) {
      url.searchParams.delete("booking");
      url.searchParams.delete("studio");
      router.replace(`${url.pathname}${url.search}`);
    }
    router.refresh();
  }

  return (
    <Menu>
      <MenuTrigger asChild>
        <button type="button" className={className} aria-label={`Studio: ${current.name}. Switch studio`}>
          {children}
        </button>
      </MenuTrigger>
      <MenuContent side={side} align="start" className="w-64">
        <MenuLabel>Switch studio</MenuLabel>
        {options.map((l) => (
          <MenuItem key={l.id} onSelect={() => pick(l.id)} className="h-auto min-h-10 py-1.5 lg:min-h-8">
            <Store />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{l.name}</span>
              {!l.active && <span className="block text-xs text-warning">Not open to customers yet</span>}
            </span>
            {l.id === current.id && <Check aria-label="Current studio" />}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

/** On a page that opened another studio by link (its booking, or an artist's day there): brings the sidebar along to that studio. */
export function FollowStudio({ locationId }: { locationId: string }) {
  const router = useRouter();
  const { current } = useAdminScope();
  useEffect(() => {
    if (current.id === locationId) return;
    viewStudio(locationId);
    router.refresh();
  }, [current.id, locationId, router]);
  return null;
}

/** `?studio=` in a filter form; nothing to choose for a one-studio salon or someone kept to one. */
export function StudioFilter({ value }: { value: string | null }) {
  const { options } = useAdminScope();
  if (options.length < 2) return null;
  return (
    <Select
      name="studio"
      defaultValue={value ?? ""}
      aria-label="Studio"
      options={[{ value: "", label: "All studios" }, ...options.map((l) => ({ value: l.id, label: studioLabel(l) }))]}
    />
  );
}

/** Artists and Services: the sidebar's studio, or everything (`?studio=all`). Nothing to choose with one studio. */
export function StudioView({ all, path }: { all: boolean; path: string }) {
  const { current, options } = useAdminScope();
  if (options.length < 2) return null;
  return (
    <nav aria-label="Studio" className="flex min-w-0 flex-wrap gap-1">
      {[
        { all: false, label: current.name },
        { all: true, label: "All studios" },
      ].map((v) => (
        <Button key={v.label} asChild variant={v.all === all ? "muted" : "ghost"}>
          <Link href={v.all ? `${path}?studio=all` : path} aria-current={v.all === all ? "page" : undefined}>
            <span className="truncate">{v.label}</span>
          </Link>
        </Button>
      ))}
    </nav>
  );
}
