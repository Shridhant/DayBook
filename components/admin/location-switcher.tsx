"use client";

import { Check, Store } from "lucide-react";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, type ReactNode } from "react";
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

function remember(locationId: string) {
  document.cookie = `${ADMIN_LOCATION_COOKIE}=${locationId}; path=/admin; max-age=31536000; samesite=lax${window.location.protocol === "https:" ? "; secure" : ""}`;
}

export const studioLabel = (l: { name: string; active: boolean }) => (l.active ? l.name : `${l.name} (not open)`);

/** The sidebar's brand block as a studio menu. `children` is the trigger's content. */
export function StudioMenu({ side, className, children }: { side: "bottom" | "right"; className?: string; children: ReactNode }) {
  const router = useRouter();
  const { current, options } = useAdminScope();

  function pick(id: string) {
    if (id === current.id) return;
    remember(id);
    // A booking opened by link belongs to the studio being left, and would bring the page back to it.
    const url = new URL(window.location.href);
    if (url.searchParams.has("booking")) {
      url.searchParams.delete("booking");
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
      <MenuContent side={side} align="start" className="w-56">
        <MenuLabel>Switch studio</MenuLabel>
        {options.map((l) => (
          <MenuItem key={l.id} onSelect={() => pick(l.id)} className="h-10 lg:h-8">
            <Store /> <span className="min-w-0 flex-1 truncate">{studioLabel(l)}</span>
            {l.id === current.id && <Check aria-label="Current studio" />}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

/** On a page that opened another studio's booking by link: brings the sidebar along to that studio. */
export function FollowStudio({ locationId }: { locationId: string }) {
  const router = useRouter();
  const { current } = useAdminScope();
  useEffect(() => {
    if (current.id === locationId) return;
    remember(locationId);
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
