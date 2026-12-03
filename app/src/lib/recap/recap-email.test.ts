import { describe, expect, it } from 'vitest';
import type { Recap } from '@/core/recap';
import { recapEmail } from './email';
import { localClock, recapDue, recapWeekFor, weekIsFinal } from './schedule';
import { unsubscribeUrl, validUnsubscribe } from './unsubscribe';

// Synthetic recap (shape as built by core/recap).
const recap: Recap = {
  version: 1, weekStart: '2026-11-23', weekEnd: '2026-11-29', computedAt: '2026-11-30T12:00:00Z', hasSales: true,
  foodSales: '11338.10', purchases: '2456.80', theoretical: '2982.00', actualPct: '21.67', theoreticalPct: '26.3', target: '30',
  headline: 'Food cost was 21.7% last week (target 30.0%) on $11,338 of food sales.',
  items: [{ kind: 'menu', weekly: '136.00', title: 'Raise <Ribeye> & Frites from $36.00 to $40.00', detail: 'It’s at 43.9% food cost.', href: '/menu' }],
  savings: [{ kind: 'saving', weekly: '31.20', title: 'Avocados: price down 31.3% since Oct 4', detail: '', href: '/ingredients/x' }],
  notes: ['1 dish you sold isn’t fully costed yet (Soup), so recipe-based numbers are understated.'],
};

describe('weekly recap email', () => {
  const mail = recapEmail(recap, 'Joe\'s <Diner>', 'https://app.example.test', 'https://app.example.test/api/recap/unsubscribe?u=1&t=2');

  it('subject names the restaurant, the food cost and the week', () => {
    expect(mail.subject).toBe('Joe\'s <Diner>: food cost 21.7% last week (Nov 23 – Nov 29)');
  });
  it('text has every item with its dollars, links and the way to stop the emails', () => {
    expect(mail.text).toContain('1. $136 a week: Raise <Ribeye> & Frites from $36.00 to $40.00');
    expect(mail.text).toContain('https://app.example.test/menu');
    expect(mail.text).toContain('Good news: Avocados: price down 31.3% since Oct 4 (saved about $31 last week).');
    expect(mail.text).toContain('Stop these emails: https://app.example.test/api/recap/unsubscribe?u=1&t=2');
    expect(mail.text).toContain('isn’t accounting, tax or financial advice');
  });
  it('escapes restaurant and dish names in the HTML', () => {
    expect(mail.html).toContain('Joe&#39;s &lt;Diner&gt;');
    expect(mail.html).toContain('Raise &lt;Ribeye&gt; &amp; Frites');
    expect(mail.html).not.toContain('<Diner>');
    expect(mail.html).toContain('href="https://app.example.test/api/recap/unsubscribe?u=1&amp;t=2"');
  });
});

describe('recap email timing', () => {
  it('is due Monday or Tuesday from 7 a.m. in the restaurant’s time zone, never at night', () => {
    // 2026-11-30 is a Monday. 12:30 UTC = 7:30 New York, 4:30 Los Angeles.
    const t = new Date('2026-11-30T12:30:00Z');
    expect(localClock('America/New_York', t)).toEqual({ date: '2026-11-30', weekday: 1, hour: 7 });
    expect(recapDue(localClock('America/New_York', t))).toBe(true);
    expect(recapDue(localClock('America/Los_Angeles', t))).toBe(false);
    expect(recapDue({ weekday: 2, hour: 7 })).toBe(true);
    expect(recapDue({ weekday: 2, hour: 0 })).toBe(false); // no midnight catch-up
    expect(recapDue({ weekday: 3, hour: 9 })).toBe(false);
  });
  it('falls back to US Eastern for an unknown time zone', () => {
    expect(localClock('Not/AZone', new Date('2026-11-30T12:30:00Z'))).toEqual({ date: '2026-11-30', weekday: 1, hour: 7 });
  });
  it('covers the latest week that ended by Sunday, the same on Monday and Tuesday, for any week start', () => {
    expect(recapWeekFor('2026-11-30', 1)).toBe('2026-11-23'); // Monday-start: Nov 23–29
    expect(recapWeekFor('2026-12-01', 1)).toBe('2026-11-23'); // Tuesday catch-up: same week
    expect(recapWeekFor('2026-11-30', 0)).toBe('2026-11-22'); // Sunday-start: Nov 22–28
    expect(recapWeekFor('2026-11-30', 2)).toBe('2026-11-17'); // Tuesday-start: Nov 17–23 (Nov 24–30 isn't over)
    expect(recapWeekFor('2026-12-01', 2)).toBe('2026-11-17'); // ...and not Nov 24 on Tuesday either
  });
  it('a week is final the same day the P&L freezes it (the day after it ends is over)', () => {
    expect(weekIsFinal('2026-11-23', '2026-11-30')).toBe(false);
    expect(weekIsFinal('2026-11-23', '2026-12-01')).toBe(true);
  });
});

describe('stop-emails link', () => {
  const id = '0b0d3c1e-5f2a-4c7b-9e8d-1a2b3c4d5e6f';
  it('only works with the signature made for that person', () => {
    process.env.SUPABASE_SECRET_KEY = 'test-only-secret-key-not-real';
    const url = new URL(unsubscribeUrl('https://app.example.test', id));
    const t = url.searchParams.get('t');
    expect(url.searchParams.get('u')).toBe(id);
    expect(validUnsubscribe(id, t)).toBe(true);
    expect(validUnsubscribe('1b0d3c1e-5f2a-4c7b-9e8d-1a2b3c4d5e6f', t)).toBe(false);
    expect(validUnsubscribe(id, `${t}x`)).toBe(false);
    expect(validUnsubscribe(id, null)).toBe(false);
    expect(validUnsubscribe('not-a-uuid', t)).toBe(false);
  });
});
