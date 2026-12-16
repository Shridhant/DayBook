export interface WeeklyShift {
  weekday: number;
  /** "HH:MM" */
  start: string;
  end: string;
  locationId: string;
}

/**
 * Adds `added` to a week of shifts, trimming what it overlaps. Someone at one studio all day who
 * starts at another at 3 pm keeps the first until then.
 */
export function fitShifts(current: WeeklyShift[], added: WeeklyShift[]): WeeklyShift[] {
  // "HH:MM" strings sort like the times they stand for.
  const kept = added.reduce(
    (shifts, a) =>
      shifts.flatMap((s) => {
        if (s.weekday !== a.weekday || s.end <= a.start || s.start >= a.end) return [s];
        const before = s.start < a.start ? [{ ...s, end: a.start }] : [];
        const after = s.end > a.end ? [{ ...s, start: a.end }] : [];
        return [...before, ...after];
      }),
    current,
  );
  return [...kept, ...added];
}
