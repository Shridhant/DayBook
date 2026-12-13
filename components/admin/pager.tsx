import Link from "next/link";
import { Button } from "@/components/ui/button";

/** "21–40 of 87" with Previous/Next links, for server-rendered lists paged by `?page=`. */
export function Pager({ page, pageSize, total, href }: { page: number; pageSize: number; total: number; href: (page: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  const first = Math.min(total, (page - 1) * pageSize + 1);
  const last = Math.min(total, page * pageSize);
  return (
    <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-3 text-muted">
      <span className="tabular-nums">
        {first}–{last} of {total}
      </span>
      <div className="flex gap-1.5">
        {page > 1 && (
          <Button asChild size="sm">
            <Link href={href(Math.min(page, pages) - 1)}>Previous</Link>
          </Button>
        )}
        {page < pages && (
          <Button asChild size="sm">
            <Link href={href(page + 1)}>Next</Link>
          </Button>
        )}
      </div>
    </nav>
  );
}

/** Query string from the defined values only. */
export function toQuery(values: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== undefined && value !== "") params.set(key, String(value));
  return params.size ? `?${params}` : "";
}
