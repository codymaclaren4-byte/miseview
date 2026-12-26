import { describe, expect, it } from 'vitest';
import { readWeekData } from './read';
import type { WeekData } from './week';

describe('saved P&L weeks', () => {
  const saved = (over: Partial<WeekData>) => ({ invoiceCount: 3, actualPct: '31.2', theoreticalPct: '29', ...over }) as unknown as WeekData;
  it('shows food cost as unknown for a saved week with sales but no approved invoices', () => {
    expect(readWeekData(saved({ invoiceCount: 0, actualPct: '0' })).actualPct).toBeNull();
  });
  it('leaves every other saved number exactly as it was', () => {
    const w = saved({});
    expect(readWeekData(w)).toBe(w);
    expect(readWeekData(saved({ invoiceCount: 0, actualPct: '0' })).theoreticalPct).toBe('29');
  });
});
