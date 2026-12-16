"use client";

import { CalendarDays, CornerDownLeft, ListChecks, Search, User, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Chip } from "@/components/ui/badge";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { formatIndianMobile } from "@/lib/phone";
import { addDays, formatDate, formatTime, istToday, type DateKey } from "@/lib/time";
import { cn } from "@/lib/utils";
import type { SearchResults } from "@/server/admin/search";
import { STATUS_LABEL, STATUS_TONE } from "./booking-ui";
import { useAdminScope } from "./location-switcher";

/**
 * ⌘K / Ctrl K (or "/" outside a text field): jump to a booking, a customer or an admin page from
 * anywhere in the admin. Bookings and customers come from GET /api/admin/search; pages are the
 * sidebar's, already filtered by role.
 */

export type PaletteNavItem = { href: string; label: string; icon: LucideIcon };

const PaletteContext = createContext<{ open: () => void } | null>(null);

export function useCommandPalette() {
  return useContext(PaletteContext);
}

const subscribeNothing = () => () => {};

/** "⌘K" on Apple devices, "Ctrl K" elsewhere; "⌘K" while rendering on the server. */
export function useSearchShortcut() {
  const mac = useSyncExternalStore(subscribeNothing, () => /Mac|iPhone|iPad/.test(navigator.platform), () => true);
  return mac ? "⌘K" : "Ctrl K";
}

function isEditable(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.closest("input, textarea, select, [contenteditable='true'], [role='textbox']") !== null;
}

export function CommandPaletteProvider({ pages, children }: { pages: PaletteNavItem[]; children: ReactNode }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && key === "k") {
        event.preventDefault();
        setOpen((o) => !o);
      } else if (key === "/" && !event.metaKey && !event.ctrlKey && !isEditable(event.target)) {
        // Not while another dialog or menu has focus trapped: "/" there belongs to it.
        if (document.querySelector("[role='dialog'], [role='menu']")) return;
        event.preventDefault();
        setOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const value = useMemo(() => ({ open: () => setOpen(true) }), []);

  return (
    <PaletteContext value={value}>
      {children}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Search" description="Find a booking, customer or page" bare size="md" className="sm:max-h-[70vh]">
          {/* Remounted per opening: a fresh query and no stale results after bookings change. */}
          {open && <Palette pages={pages} onClose={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </PaletteContext>
  );
}

/* ---------- The palette ---------- */

type Item = {
  key: string;
  href: string;
  icon: LucideIcon;
  title: ReactNode;
  detail?: ReactNode;
  aside?: ReactNode;
};

type Group = { label: string; items: Item[] };

const MIN_QUERY = 2;
const DEBOUNCE_MS = 150;

function dayLabel(date: DateKey, today: DateKey) {
  if (date === today) return "Today";
  if (date === addDays(today, 1)) return "Tomorrow";
  if (date === addDays(today, -1)) return "Yesterday";
  return formatDate(date, { year: date.slice(0, 4) !== today.slice(0, 4) });
}

function useSearch(query: string) {
  const [state, setState] = useState<{ query: string; results: SearchResults | null; error: boolean }>({ query: "", results: null, error: false });
  const cache = useRef(new Map<string, SearchResults>());
  const q = query.trim();
  const active = q.length >= MIN_QUERY;

  useEffect(() => {
    if (!active) return;
    const cached = cache.current.get(q.toLowerCase());
    if (cached) {
      setState({ query: q, results: cached, error: false });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/admin/search?q=${encodeURIComponent(q)}`, { signal: controller.signal });
        if (!res.ok) throw new Error(String(res.status));
        const results = (await res.json()) as SearchResults;
        cache.current.set(q.toLowerCase(), results);
        setState({ query: q, results, error: false });
      } catch {
        if (!controller.signal.aborted) setState({ query: q, results: null, error: true });
      }
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, active]);

  const current = active && state.query === q;
  return {
    results: current ? state.results : null,
    error: current && state.error,
    loading: active && !current,
  };
}

function Palette({ pages, onClose }: { pages: PaletteNavItem[]; onClose: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const { results, error, loading } = useSearch(query);
  const listId = useId();
  const optionId = (i: number) => `${listId}-o${i}`;
  const today = useMemo(() => istToday(), []);
  const { several } = useAdminScope();

  const q = query.trim();
  const groups = useMemo<Group[]>(() => {
    const out: Group[] = [];
    if (results?.bookings.length) {
      out.push({
        label: "Bookings",
        items: results.bookings.map((b) => ({
          key: `b:${b.id}`,
          href: `/admin/today?date=${b.date}&booking=${b.id}`,
          icon: CalendarDays,
          title: (
            <>
              <span className="truncate">{b.customerName}</span>
              <span className="shrink-0 font-mono text-[11px] text-muted">{b.code}</span>
            </>
          ),
          detail: [`${dayLabel(b.date, today)}, ${formatTime(b.startMin)}`, b.staffName, several && b.locationName, b.services].filter(Boolean).join(" · "),
          aside: <Chip tone={STATUS_TONE[b.status]}>{STATUS_LABEL[b.status]}</Chip>,
        })),
      });
    }
    if (results?.customers.length) {
      out.push({
        label: "Customers",
        items: results.customers.map((c) => ({
          key: `c:${c.id}`,
          href: `/admin/customers/${c.id}`,
          icon: User,
          title: <span className="truncate">{c.name}</span>,
          detail: [
            formatIndianMobile(c.phone),
            `${c.visits} ${c.visits === 1 ? "visit" : "visits"}`,
            c.nextDate ? `next ${dayLabel(c.nextDate, today)}` : null,
          ]
            .filter(Boolean)
            .join(" · "),
        })),
      });
    }
    const needle = q.toLowerCase();
    const matchingPages = needle ? pages.filter((p) => p.label.toLowerCase().includes(needle)) : pages;
    if (matchingPages.length) {
      out.push({
        label: "Pages",
        items: matchingPages.map((p) => ({ key: `p:${p.href}`, href: p.href, icon: p.icon, title: <span className="truncate">{p.label}</span> })),
      });
    }
    if (q.length >= MIN_QUERY) {
      out.push({
        label: "More",
        items: [
          {
            key: "all",
            href: `/admin/bookings?q=${encodeURIComponent(q)}`,
            icon: ListChecks,
            title: <span className="truncate">All bookings matching “{q}”</span>,
          },
        ],
      });
    }
    return out;
  }, [results, pages, q, today, several]);

  const items = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const active = Math.min(activeIndex, Math.max(0, items.length - 1));

  useEffect(() => {
    document.getElementById(`${listId}-o${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, listId]);

  const choose = useCallback(
    (item: Item | undefined) => {
      if (!item) return;
      onClose();
      router.push(item.href);
    },
    [onClose, router],
  );

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    const last = items.length - 1;
    if (event.key === "ArrowDown") setActiveIndex(active >= last ? 0 : active + 1);
    else if (event.key === "ArrowUp") setActiveIndex(active <= 0 ? last : active - 1);
    else if (event.key === "Home" && event.ctrlKey) setActiveIndex(0);
    else if (event.key === "End" && event.ctrlKey) setActiveIndex(last);
    else if (event.key === "Enter") choose(items[active]);
    else return;
    event.preventDefault();
  }

  const noMatches = q.length >= MIN_QUERY && results && !results.bookings.length && !results.customers.length;
  const status = loading
    ? "Searching…"
    : error
      ? "Search isn't working right now. Check your connection and try again."
      : noMatches
        ? `No bookings or customers match “${q}”.`
        : q.length > 0 && q.length < MIN_QUERY
          ? "Keep typing to search bookings and customers."
          : null;

  let index = -1;
  return (
    <>
      <div className="flex items-center gap-2.5 border-b border-line px-4">
        <Search aria-hidden className="size-4 shrink-0 text-muted" />
        <input
          autoFocus
          role="combobox"
          aria-expanded={items.length > 0}
          aria-controls={listId}
          aria-activedescendant={items.length ? optionId(active) : undefined}
          aria-autocomplete="list"
          aria-label="Search bookings, customers and pages"
          placeholder="Name, phone, booking code or page"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="go"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={onKeyDown}
          className="h-13 min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-muted sm:text-[14px]"
        />
        {loading && <Spinner className="text-muted" />}
        <kbd className="hidden rounded border border-line px-1.5 py-px font-sans text-[11px] text-muted sm:block">esc</kbd>
      </div>

      <div className="thin-scroll min-h-0 flex-1 overflow-y-auto p-2">
        <p aria-live="polite" className={cn("px-3 text-[13px] text-muted", status ? "py-2" : "sr-only")}>
          {status ?? (q ? `${items.length} results` : "")}
        </p>
        <div id={listId} role="listbox" aria-label="Results">
          {groups.map((group) => (
            <div key={group.label} role="group" aria-labelledby={`${listId}-${group.label}`} className="pb-1">
              <div id={`${listId}-${group.label}`} role="presentation" className="px-3 pt-2 pb-1 text-[11px] font-medium text-muted">
                {group.label}
              </div>
              {group.items.map((item) => {
                index += 1;
                const i = index;
                const selected = i === active;
                const Icon = item.icon;
                return (
                  <div
                    key={item.key}
                    id={optionId(i)}
                    role="option"
                    aria-selected={selected}
                    onPointerMove={() => i !== active && setActiveIndex(i)}
                    onPointerDown={(e) => e.preventDefault()} // keep focus in the input
                    onClick={() => choose(item)}
                    className={cn(
                      "flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 py-1.5 text-[13px]",
                      selected ? "bg-hover text-ink" : "text-ink/85",
                    )}
                  >
                    <Icon aria-hidden className={cn("size-4 shrink-0", selected ? "text-ink" : "text-muted")} />
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-baseline gap-2 font-medium">{item.title}</span>
                      {item.detail && <span className="block truncate text-[12px] text-muted">{item.detail}</span>}
                    </span>
                    {item.aside}
                    <CornerDownLeft aria-hidden className={cn("size-3.5 shrink-0 text-muted", !selected && "invisible")} />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <div className="hidden items-center gap-4 border-t border-line px-4 py-2 text-[11px] text-muted sm:flex">
        <span>
          <kbd className="font-sans">↑↓</kbd> to move
        </span>
        <span>
          <kbd className="font-sans">↵</kbd> to open
        </span>
        <span className="ml-auto">Search by name, phone or booking code</span>
      </div>
    </>
  );
}
