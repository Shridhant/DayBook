import { Download } from "lucide-react";
import Link from "next/link";
import { Chip } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { MonthKey } from "@/lib/attendance";
import { formatDuration } from "@/lib/time";
import type { PersonMonth } from "@/server/attendance";

/** The owner's salary sheet: one line per person. A name opens their days. */
export function MonthTable({ month, people }: { month: MonthKey; people: PersonMonth[] }) {
  return (
    <div className="space-y-3">
      <div className="card thin-scroll overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className="th">Name</th>
              <th className="th text-right">Worked</th>
              <th className="th text-right">Hours</th>
              <th className="th text-right">Late</th>
              <th className="th text-right">Absent</th>
              <th className="th text-right">Leave</th>
              <th className="th">To check</th>
            </tr>
          </thead>
          <tbody>
            {people.map(({ person, key, name, summary: s }) => {
              const planned = (n: number) => (person.kind === "artist" ? n : "–");
              return (
                <tr key={key} className="hover:bg-canvas/60">
                  <td className="td min-w-36">
                    <Link href={`/admin/attendance?tab=month&month=${month}&person=${key}`} className="font-medium hover:underline">
                      {name}
                    </Link>
                    {person.kind === "desk" && <span className="block text-xs text-muted">Front desk</span>}
                  </td>
                  <td className="td text-right whitespace-nowrap tabular-nums">
                    {s.worked}
                    {person.kind === "artist" && <span className="text-muted"> of {s.scheduled}</span>}
                  </td>
                  <td className="td text-right whitespace-nowrap tabular-nums">{formatDuration(s.workedMin)}</td>
                  <td className="td text-right tabular-nums">{planned(s.late)}</td>
                  <td className="td text-right tabular-nums">{planned(s.absent)}</td>
                  <td className="td text-right tabular-nums">{planned(s.leave)}</td>
                  <td className="td">
                    <span className="flex flex-wrap gap-1 py-1">
                      {s.noOut > 0 && <Chip tone="warning">{s.noOut} no clock-out</Chip>}
                      {s.away > 0 && <Chip tone="warning">{s.away} away from studio</Chip>}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-xl text-xs text-muted">
          Days are counted from the first time anyone clocked in. A day without a clock-out adds no hours until you fill it in. The front desk has no planned shifts, so only their days and hours are
          counted.
        </p>
        <Button asChild>
          <a href={`/api/admin/attendance?month=${month}`} download>
            <Download /> Download for salaries
          </a>
        </Button>
      </div>
    </div>
  );
}
