import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { formatMonth, shiftMonth, type MonthKey } from "@/lib/attendance";

/** Previous and next month. `href` gives a month's address; the future has nothing to show. */
export function MonthNav({ month, current, href }: { month: MonthKey; current: MonthKey; href: (month: MonthKey) => string }) {
  return (
    <div className="flex items-center gap-1.5">
      <Button asChild size="icon" aria-label="Previous month">
        <Link href={href(shiftMonth(month, -1))}>
          <ChevronLeft />
        </Link>
      </Button>
      <span className="min-w-32 text-center text-[13px] font-medium">{formatMonth(month)}</span>
      {month < current ? (
        <Button asChild size="icon" aria-label="Next month">
          <Link href={href(shiftMonth(month, 1))}>
            <ChevronRight />
          </Link>
        </Button>
      ) : (
        <Button size="icon" aria-label="Next month" disabled>
          <ChevronRight />
        </Button>
      )}
    </div>
  );
}
