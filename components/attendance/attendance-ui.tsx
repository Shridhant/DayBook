import { Chip } from "@/components/ui/badge";
import type { DayState, MonthSummary, PersonKind, Place } from "@/lib/attendance";
import { formatDuration, formatTime } from "@/lib/time";
import type { Mark, Stretch } from "@/server/attendance";

/** How attendance reads everywhere: the front desk's list, the owner's month and an artist's own. */

type Tone = "neutral" | "accent" | "success" | "warning" | "danger";

const STATUS: Record<DayState["status"], { label: string; tone: Tone }> = {
  off: { label: "Not planned", tone: "neutral" },
  leave: { label: "On leave", tone: "neutral" },
  expected: { label: "Not due yet", tone: "neutral" },
  missing: { label: "Not in yet", tone: "danger" },
  in: { label: "In", tone: "success" },
  done: { label: "Finished", tone: "neutral" },
  no_out: { label: "No clock-out", tone: "warning" },
  absent: { label: "Absent", tone: "danger" },
};

/** `hideFinished`: in a list of past days nearly all are, so only the exceptions are marked. */
export function StatusChips({ state, kind, hideFinished = false }: { state: DayState; kind: PersonKind; hideFinished?: boolean }) {
  const { label, tone } = STATUS[state.status];
  // The front desk has no planned hours, so "not planned" would read like they shouldn't be there.
  const text = kind === "desk" && state.status === "off" ? "Not in" : label;
  return (
    <span className="flex flex-wrap gap-1">
      {!(hideFinished && state.status === "done") && <Chip tone={tone}>{text}</Chip>}
      {state.lateBy > 0 && <Chip tone="warning">{formatDuration(state.lateBy)} late</Chip>}
    </span>
  );
}

export const formatDistance = (metres: number) => (metres < 1000 ? `${metres} m` : `${(metres / 1000).toFixed(1)} km`);

function placeNote(place: Place | null, distanceM: number | null): { label: string; tone: Tone } | null {
  if (place === "away") return { label: `Away from studio${distanceM === null ? "" : `, ${formatDistance(distanceM)}`}`, tone: "warning" };
  if (place === "off") return { label: "No location", tone: "neutral" };
  if (place === "unsure") return { label: "Location unclear", tone: "neutral" };
  return null;
}

/** "11:02 am" and, when it isn't a plain tap at the studio, why. */
function MarkText({ mark }: { mark: Mark }) {
  const note = placeNote(mark.place, mark.distanceM);
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
      <span className="whitespace-nowrap tabular-nums">{formatTime(mark.minutes % 1440)}</span>
      {note && <Chip tone={note.tone}>{note.label}</Chip>}
      {mark.via !== "self" && <span className="text-xs text-muted">by {mark.by ?? (mark.via === "owner" ? "the owner" : "the front desk")}</span>}
    </span>
  );
}

export function StretchText({ stretch, showStudio }: { stretch: Stretch; showStudio: boolean }) {
  return (
    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
      <MarkText mark={stretch.in} />
      <span aria-hidden className="text-muted">
        –
      </span>
      {stretch.out ? <MarkText mark={stretch.out} /> : <span className="text-muted">…</span>}
      {showStudio && <span className="text-xs text-muted">{stretch.studio}</span>}
    </span>
  );
}

/** A month in five figures. Planned days, absence, leave and lateness need a rota, so not for the front desk. */
export function MonthFigures({ summary: s, kind }: { summary: MonthSummary; kind: PersonKind }) {
  const figures: [string, string][] = [
    ["Days worked", kind === "artist" ? `${s.worked} of ${s.scheduled}` : String(s.worked)],
    ["Hours", formatDuration(s.workedMin)],
    ...(kind === "artist"
      ? ([["Late", String(s.late)], ["Absent", String(s.absent)], ["On leave", String(s.leave)]] as [string, string][])
      : []),
  ];
  return (
    <dl className="card grid grid-cols-2 gap-x-4 gap-y-3 p-4 sm:flex sm:flex-wrap sm:gap-x-10">
      {figures.map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs text-muted">{label}</dt>
          <dd className="text-[17px] font-semibold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
