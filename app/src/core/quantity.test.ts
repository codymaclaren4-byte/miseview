import { describe, expect, it } from 'vitest';
import { normalizeAmount, parseQuantity } from './quantity';

describe('parseQuantity', () => {
  it.each([
    ['2', '2'], ['0.25', '0.25'], ['.5', '0.5'], ['1/2', '0.5'], ['1 1/2', '1.5'], ['3/4', '0.75'],
    ['½', '0.5'], ['1½', '1.5'], ['2 ¼', '2.25'], ['1,000', '1000'],
  ])('%s -> %s', (raw, out) => expect(parseQuantity(raw)!.toString()).toBe(out));
  it('keeps thirds exact enough (1/3 = 0.333…)', () => {
    expect(parseQuantity('1/3')!.toFixed(6)).toBe('0.333333');
  });
  it.each([['2-3'], ['2 to 3'], ['1 or 2'], ['a pinch'], ['to taste'], [''], [null], ['1/0'], ['some'], ['½ x']])('rejects %s', (raw) => {
    expect(parseQuantity(raw as string | null)).toBeNull();
  });
});

describe('normalizeAmount', () => {
  it.each([['1/2', '0.5'], ['1 1/2', '1.5'], ['½', '0.5'], ['1,000', '1000'], ['1/3', '0.3333'], [' 2 ', '2']])('%s -> %s', (raw, out) => expect(normalizeAmount(raw)).toBe(out));
  it.each([['0'], ['0.00001'], ['-1'], ['2-3'], ['abc'], [''], ['100000000']])('rejects %s', (raw) => expect(normalizeAmount(raw)).toBeNull());
});
