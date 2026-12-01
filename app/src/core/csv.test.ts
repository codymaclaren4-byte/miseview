import { describe, expect, it } from 'vitest';
import { detectDateOrder, detectMapping, extractSales, itemKeyOf, parseCsv, parseSaleDate, regionDateOrder } from './csv';
import { keyOf } from './matching';

describe('parseCsv', () => {
  it('handles quotes, escaped quotes, commas and newlines inside quotes, BOM, CRLF', () => {
    const text = '﻿Item,Qty,"Net Sales"\r\n"Burger, double",2,"$1,024.50"\r\n"Say ""hi""",1,3.00\r\n"Two\nlines",1,1\r\n\r\n';
    expect(parseCsv(text)).toEqual([
      ['Item', 'Qty', 'Net Sales'],
      ['Burger, double', '2', '$1,024.50'],
      ['Say "hi"', '1', '3.00'],
      ['Two\nlines', '1', '1'],
    ]);
  });
  it('detects semicolon and tab delimiters', () => {
    expect(parseCsv('a;b\n1;2')).toEqual([['a', 'b'], ['1', '2']]);
    expect(parseCsv('a\tb\n1\t2')).toEqual([['a', 'b'], ['1', '2']]);
  });
});

describe('detectMapping', () => {
  it('finds common POS column names, preferring net sales over gross', () => {
    const rows = parseCsv('Date,Category,Item,Items Sold,Gross Sales,Net Sales\n11/24/2026,Food,Burger,10,$130.00,$120.00');
    expect(detectMapping(rows)).toEqual({ date: 0, item: 2, quantity: 3, net_sales: 5, headerRow: 0 });
  });
  it('skips report titles above the header row', () => {
    const rows = parseCsv('Sales by item\nNov 23 - Nov 29\nItem Name,Qty,Net\nFries,4,16.00');
    expect(detectMapping(rows)).toMatchObject({ item: 0, quantity: 1, net_sales: 2, headerRow: 2, date: null });
  });
});

describe('parseSaleDate', () => {
  it.each([
    ['2026-11-28', '2026-11-28'], ['2026-11-28T21:15:00-05:00', '2026-11-28'], ['2026-11-28 14:03:22', '2026-11-28'],
    ['11/28/2026', '2026-11-28'], ['1/5/26', '2026-01-05'], ['11/28/2026 9:41 PM', '2026-11-28'],
    ['Nov 28, 2026', '2026-11-28'], ['November 28 2026', '2026-11-28'], ['Sept 3, 2026', '2026-09-03'],
  ])('%s -> %s', (raw, iso) => expect(parseSaleDate(raw)).toBe(iso));
  it.each([['2/30/2026'], ['13/01/2026'], ['tomorrow'], [''], ['28.11.2026']])('rejects %s', (raw) => expect(parseSaleDate(raw)).toBeNull());
});

describe('extractSales', () => {
  it('reads rows exactly, skips totals and reports unreadable rows instead of guessing', () => {
    const rows = parseCsv([
      'Date,Item,Qty,Net Sales',
      '11/24/2026,Fried Chicken Sandwich,10,"$125.00"',
      '11/25/2026,Fried Chicken Sandwich,3,37.50',
      '11/25/2026,Lemonade,4,"(2.00)"',
      '11/26/2026,Fries,two,8.00',
      '13/40/2026,Fries,1,4.00',
      ',,,',
      'Total,,17,160.50',
    ].join('\n'));
    const r = extractSales(rows, detectMapping(rows));
    expect(r.rows.map((x) => [x.date, x.item, x.quantity.toString(), x.netSales.toString()])).toEqual([
      ['2026-11-24', 'Fried Chicken Sandwich', '10', '125'],
      ['2026-11-25', 'Fried Chicken Sandwich', '3', '37.5'],
      ['2026-11-25', 'Lemonade', '4', '-2'],
    ]);
    expect(r.totalNet.toFixed(2)).toBe('160.50');
    expect(r.dateRange).toEqual({ from: '2026-11-24', to: '2026-11-25' });
    expect(r.skipped.map((s) => s.reason)).toEqual([
      'Quantity not a number (“two”)', 'Date not recognized (“13/40/2026”)', 'Total row',
    ]);
  });
});

describe('dates from around the world (review findings)', () => {
  it('day-first exports are detected from the column, never silently swapped', () => {
    expect(detectDateOrder(['05/11/2026', '13/11/2026', '30/11/2026'], 'mdy')).toEqual({ order: 'dmy', certain: true });
    expect(detectDateOrder(['11/05/2026', '11/13/2026'], 'dmy')).toEqual({ order: 'mdy', certain: true });
    expect(detectDateOrder(['05/11/2026', '06/11/2026'], 'dmy')).toEqual({ order: 'dmy', certain: false }); // ambiguous: region decides, shown to confirm
    expect(parseSaleDate('05/11/2026', { order: 'dmy' })).toBe('2026-11-05');
    expect(parseSaleDate('05.11.2026', { order: 'dmy' })).toBe('2026-11-05');
    expect(parseSaleDate('05/11/2026')).toBe('2026-05-11');
  });
  it('region default: US/Canada month-first, elsewhere day-first', () => {
    expect(regionDateOrder('America/Chicago')).toBe('mdy');
    expect(regionDateOrder('Europe/London')).toBe('dmy');
    expect(regionDateOrder('Australia/Sydney')).toBe('dmy');
    expect(regionDateOrder(null)).toBe('mdy');
  });
  it('timestamps with a zone land on the restaurant’s local day (Sunday 10:15 pm in New York stays Sunday)', () => {
    expect(parseSaleDate('2026-11-30T03:15:00Z', { timeZone: 'America/New_York' })).toBe('2026-11-29');
    expect(parseSaleDate('2026-11-30 03:15:00+00:00', { timeZone: 'America/New_York' })).toBe('2026-11-29');
    expect(parseSaleDate('2026-11-29T22:15:00-0500', { timeZone: 'America/New_York' })).toBe('2026-11-29');
    expect(parseSaleDate('2026-11-30T03:15:00', { timeZone: 'America/New_York' })).toBe('2026-11-30'); // no zone: as printed
  });
  it('extractSales uses the chosen order for the whole file', () => {
    const rows = parseCsv('Date,Item,Qty,Net Sales\n05/11/2026,Burger,2,20.00\n13/11/2026,Burger,1,10.00');
    const r = extractSales(rows, { date: 0, item: 1, quantity: 2, net_sales: 3, headerRow: 0 }, { order: 'dmy' });
    expect(r.dateRange).toEqual({ from: '2026-11-05', to: '2026-11-13' });
    expect(r.skipped).toEqual([]);
  });
});

describe('item names in any language (review findings)', () => {
  it('keeps non-English letters and ignores accents, case and punctuation', () => {
    expect(itemKeyOf('Phở Bò')).toBe('pho bo');
    expect(itemKeyOf('宫保鸡丁')).toBe('宫保鸡丁');
    expect(itemKeyOf('Ελληνική Σαλάτα')).not.toBe('');
    expect(itemKeyOf('宫保鸡丁')).not.toBe(itemKeyOf('麻婆豆腐')); // different dishes stay different
    expect(itemKeyOf('Crème Brûlée!')).toBe('creme brulee');
    expect(keyOf('Jalapeño Poppers')).toBe('jalapeno poppers');
    expect(itemKeyOf('Chicken Sandwich')).toBe('chicken sandwich'); // plain English unchanged
  });
});
