import { ArrowUpRight, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { formatINR } from "@/lib/money";
import { cn } from "@/lib/utils";

/** DESIGN.md §5 Cards, sections, stats. */

export function Card({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("card", className)} {...props} />;
}

/** Admin section card: icon tile + title + description + content. */
export function Section({
  icon: Icon,
  title,
  description,
  actions,
  className,
  children,
}: {
  icon?: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <section className={cn("card mb-4 p-5", className)}>
      <header className="flex items-start gap-3">
        {Icon && (
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-hover text-muted">
            <Icon className="size-4" aria-hidden />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <h2 className="text-[14px] font-semibold">{title}</h2>
          {description && <p className="mt-0.5 text-[13px] text-muted">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
      </header>
      {children && <div className="mt-4">{children}</div>}
    </section>
  );
}

/** Icon tile colours (`.stat-tone-*` in globals.css). `brand` follows the salon's colours. */
export type StatTone = "brand" | "blue" | "green" | "orange" | "purple" | "teal";

/**
 * A figure card: icon tile, label, big number, what it counts, then a dashed rule and a footer line.
 * It lays itself out by its own width (container query), not the viewport: side by side from
 * 13rem, stacked and smaller below that (two columns on a phone).
 * With `href` the whole card is a link and shows an arrow; `corner` (e.g. a change chip) replaces it.
 */
export function Stat({
  icon: Icon,
  tone = "brand",
  label,
  description,
  value,
  total,
  unit,
  footer,
  href,
  corner,
  children,
  className,
}: {
  icon: LucideIcon;
  tone?: StatTone;
  label: ReactNode;
  /** One short line under the label; hidden on narrow cards, so nothing essential goes here. */
  description?: ReactNode;
  value: ReactNode;
  /** Shown as "/total" after the value. */
  total?: ReactNode;
  /** What the number counts, under it ("booked today"). */
  unit?: ReactNode;
  /** Below the dashed rule. Wrap key figures in <StatEm>. */
  footer?: ReactNode;
  href?: string;
  corner?: ReactNode;
  /** A small chart or meter, between the rule and the footer. */
  children?: ReactNode;
  className?: string;
}) {
  const body = (
    <div className="flex h-full flex-col p-3.5 @min-[13rem]:p-5">
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3">
        <span
          className={cn(
            `stat-tile stat-tone-${tone} col-start-1 row-start-1 flex size-8 items-center justify-center rounded-[9px] text-white`,
            "@min-[13rem]:size-10 @min-[13rem]:rounded-[11px]",
          )}
        >
          <Icon className="size-4 @min-[13rem]:size-5" aria-hidden />
        </span>
        <div
          className="col-span-3 row-start-2 mt-3 min-w-0 @min-[13rem]:col-span-1 @min-[13rem]:col-start-2 @min-[13rem]:row-start-1 @min-[13rem]:mt-0 @min-[13rem]:self-center"
        >
          <p className="truncate text-[13px] font-medium @min-[13rem]:text-sm">{label}</p>
          {description && <p className="hidden truncate text-xs text-muted @min-[13rem]:block">{description}</p>}
        </div>
        {(corner ?? href) && (
          <div className="col-start-3 row-start-1">
            {corner ?? <ArrowUpRight className="size-4 text-muted/80 transition-colors group-hover:text-ink" aria-hidden />}
          </div>
        )}
      </div>
      <p
        className="mt-2.5 truncate text-[26px] leading-[30px] font-semibold tracking-tight tabular-nums @min-[13rem]:mt-6 @min-[13rem]:text-4xl @min-[13rem]:leading-10"
      >
        {value}
        {total != null && <span className="text-base font-normal text-muted @min-[13rem]:text-xl">/{total}</span>}
      </p>
      {unit && <p className="truncate text-xs text-muted @min-[13rem]:mt-0.5 @min-[13rem]:text-[15px]">{unit}</p>}
      {(footer || children) && (
        // mt-auto keeps the rule level across a row of cards whose upper parts differ.
        <div className="mt-auto pt-3 @min-[13rem]:pt-4">
          <div className="border-t border-dashed border-line" />
          {children && <div className="mt-3 @min-[13rem]:mt-3.5">{children}</div>}
          {footer && <p className="mt-2.5 text-xs text-muted @min-[13rem]:mt-3 @min-[13rem]:text-[13px]">{footer}</p>}
        </div>
      )}
    </div>
  );
  const frame = cn(
    "@container block h-full min-w-0 rounded-[18px] border border-line bg-surface shadow-[0_1px_2px_rgb(0_0_0/0.04),0_6px_20px_-10px_rgb(17_24_39/0.12)]",
    className,
  );
  return href ? (
    <Link
      href={href}
      className={cn(
        frame,
        "group outline-none transition-shadow hover:shadow-[0_1px_2px_rgb(0_0_0/0.05),0_10px_24px_-10px_rgb(17_24_39/0.2)] focus-visible:ring-3 focus-visible:ring-accent/25",
      )}
    >
      {body}
    </Link>
  ) : (
    <div className={frame}>{body}</div>
  );
}

/** A key figure inside a Stat footer: set in ink, the rest stays muted. */
export function StatEm({ children }: { children: ReactNode }) {
  return <span className="font-medium text-ink">{children}</span>;
}

/** "₹1,24,500" for a Stat value, with the rupee sign set small, like a unit. */
export function StatMoney({ paise }: { paise: number }) {
  const text = formatINR(paise);
  if (!text.startsWith("₹")) return text;
  return (
    <>
      <span className="mr-0.5 text-base font-medium text-muted @min-[13rem]:text-xl">₹</span>
      {text.slice(1)}
    </>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
  className,
}: {
  icon?: LucideIcon;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center rounded-xl border border-dashed border-line px-6 py-14 text-center text-muted",
        className,
      )}
    >
      {Icon && (
        <span className="mb-3 flex size-11 items-center justify-center rounded-xl bg-hover">
          <Icon className="size-5" aria-hidden />
        </span>
      )}
      {title && <p className="text-[13px] font-medium text-ink">{title}</p>}
      {children && <div className="mt-1 max-w-sm text-[13px]">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
