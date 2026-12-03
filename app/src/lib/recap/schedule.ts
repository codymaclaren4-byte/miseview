// When the Monday recap email is due, and which week it covers, in each restaurant's own time zone. Pure (no I/O).
import { addDays, weekStart } from '@/core/costing';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Local date (YYYY-MM-DD), weekday (0 = Sunday) and hour in a time zone; US Eastern if the zone is unknown. */
export function localClock(timeZone: string | null, now: Date): { date: string; weekday: number; hour: number } {
  const read = (tz: string) => {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(now);
    const get = (t: string) => p.find((x) => x.type === t)?.value ?? '';
    return { date: `${get('year')}-${get('month')}-${get('day')}`, weekday: DAYS.indexOf(get('weekday')), hour: Number(get('hour')) };
  };
  try { return read(timeZone || 'America/New_York'); } catch { return read('America/New_York'); }
}

/** Monday or Tuesday (catch-up), from 7 a.m. local time. Never in the middle of the night. */
export const recapDue = ({ weekday, hour }: { weekday: number; hour: number }) => (weekday === 1 || weekday === 2) && hour >= 7;

/**
 * The week a Monday/Tuesday email covers: the latest week (by the restaurant's own week start) that ended on or
 * before the Sunday just gone. The same on Monday and on Tuesday, so the catch-up never picks a different week.
 */
export function recapWeekFor(localDate: string, weekStartsOn: number): string {
  const dow = new Date(`${localDate}T12:00:00Z`).getUTCDay();
  const monday = addDays(localDate, -((dow + 6) % 7));
  const sunday = addDays(monday, -1);
  const ws = weekStart(sunday, weekStartsOn);
  return addDays(ws, 6) === sunday ? ws : addDays(ws, -7);
}

/** Same rule as the weekly P&L freeze: a week is final once the day after it ends is over. */
export const weekIsFinal = (weekStartDate: string, localDate: string) => addDays(weekStartDate, 7) < localDate;
