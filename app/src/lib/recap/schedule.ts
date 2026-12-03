// When the Monday recap email is due, in each restaurant's own time zone. Pure (no I/O).
/** Weekday (0 = Sunday) and hour in a restaurant's time zone; US Eastern if the zone is unknown. */
export function localWeekdayHour(timeZone: string | null, now: Date): { weekday: number; hour: number } {
  const parts = (tz: string) => {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(now);
    const wd = p.find((x) => x.type === 'weekday')?.value ?? '';
    return { weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(wd), hour: Number(p.find((x) => x.type === 'hour')?.value ?? 0) };
  };
  try { return parts(timeZone || 'America/New_York'); } catch { return parts('America/New_York'); }
}

/** Monday from 7 a.m. local time; Tuesday as a catch-up if Monday's runs couldn't get to everyone. */
export const recapDue = ({ weekday, hour }: { weekday: number; hour: number }) => (weekday === 1 && hour >= 7) || weekday === 2;
