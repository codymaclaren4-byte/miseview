// Fryer oil cost per fried order. Pure function over exact decimals. No I/O, no AI.
//
// For one oil (fryers sharing the same oil ingredient), over a recent window (normally 8 weeks):
//   oil dumped   = oil changes x fryer size              (schedule: window days / every N days; log: changes logged)
//   top-off      = oil bought - oil dumped                (what food carried out; never below zero)
//   each fryer's oil = its dumps + its share of top-off by weight fried
//   oil per gram fried (per fryer) = that oil / weight fried in it
//   oil cost per order = grams fried per order x oil per gram x oil price per gram
// Anything that doesn't add up is flagged, never smoothed over.
import { Decimal, type Decimal as D } from './decimal';

/** Typical densities (g per ml) of frying fats, used to convert fryer sizes and jugs between weight and volume. */
export const OIL_TYPES = {
  canola: { label: 'Canola', density: '0.915' },
  soybean: { label: 'Soybean', density: '0.917' },
  vegetable: { label: 'Vegetable blend', density: '0.92' },
  peanut: { label: 'Peanut', density: '0.912' },
  sunflower: { label: 'Sunflower', density: '0.918' },
  rice_bran: { label: 'Rice bran', density: '0.918' },
  cottonseed: { label: 'Cottonseed', density: '0.918' },
  shortening: { label: 'Shortening (solid)', density: '0.91' },
  tallow: { label: 'Beef tallow', density: '0.90' },
  other: { label: 'Other / not sure', density: '0.92' },
} as const;
export type OilType = keyof typeof OIL_TYPES;

/** Labels for equipment other than fryers. */
export const EQUIPMENT_KIND_LABELS = { griddle: 'Griddle / flat-top', grill: 'Grill / charbroiler', smoker: 'Smoker', soda: 'Soda fountain', oven: 'Oven', other: 'Other' } as const;

export type FryerIn = {
  id: string;
  name: string;
  capacityG: D | null;        // one fill, in grams of oil
  changes: D;                 // oil changes in the window (can be fractional for a schedule)
  mode: 'schedule' | 'log';
  items: { menuItemId: string; friedG: D }[]; // grams one order puts through the oil
};

export type OilFlag =
  | { kind: 'no_price' }
  | { kind: 'no_capacity'; fryer: string }
  | { kind: 'no_fried_sales' }
  | { kind: 'fryer_no_sales'; fryer: string }
  | { kind: 'no_purchases' }
  | { kind: 'bought_less'; boughtG: D; dumpedG: D }
  | { kind: 'bought_much_more'; pctMore: D }
  | { kind: 'no_changes_logged'; fryer: string }
  | { kind: 'short_history'; days: number };

export type FryerOut = { id: string; name: string; dumpedG: D; topOffG: D; oilG: D; friedG: D; costPerKgFried: D | null };
export type OilResult = { perOrder: Map<string, D>; fryers: FryerOut[]; flags: OilFlag[]; boughtG: D; dumpedG: D; topOffG: D };

export const MIN_HISTORY_DAYS = 14;

export function computeFryerOil(input: {
  fryers: FryerIn[];
  soldQty: Map<string, D>;    // menu item -> orders sold in the window
  boughtG: D;                 // grams of this oil bought (approved invoices) in the window
  pricePerG: D | null;        // current price of this oil per gram
  windowDays: number;
}): OilResult {
  const zero = new Decimal(0);
  const flags: OilFlag[] = [];
  const empty = (): OilResult => ({ perOrder: new Map(), fryers: [], flags, boughtG: input.boughtG, dumpedG: zero, topOffG: zero });
  if (input.windowDays < MIN_HISTORY_DAYS) { flags.push({ kind: 'short_history', days: input.windowDays }); return empty(); }
  if (!input.pricePerG) { flags.push({ kind: 'no_price' }); return empty(); }

  const rows = input.fryers.map((f) => {
    const fried = f.items.reduce((s, it) => s.plus(it.friedG.times(input.soldQty.get(it.menuItemId) ?? zero)), zero);
    if (!f.capacityG) flags.push({ kind: 'no_capacity', fryer: f.name });
    if (f.mode === 'log' && f.changes.isZero()) flags.push({ kind: 'no_changes_logged', fryer: f.name });
    const dumped = f.capacityG ? f.capacityG.times(f.changes) : zero;
    if (fried.isZero() && dumped.greaterThan(0)) flags.push({ kind: 'fryer_no_sales', fryer: f.name });
    return { f, fried, dumped };
  });
  const totalFried = rows.reduce((s, r) => s.plus(r.fried), zero);
  const dumpedG = rows.reduce((s, r) => s.plus(r.dumped), zero);
  if (totalFried.isZero()) { flags.push({ kind: 'no_fried_sales' }); return { ...empty(), dumpedG }; }

  let topOffG = zero;
  if (input.boughtG.isZero()) flags.push({ kind: 'no_purchases' });
  else if (input.boughtG.lessThan(dumpedG)) flags.push({ kind: 'bought_less', boughtG: input.boughtG, dumpedG });
  else {
    topOffG = input.boughtG.minus(dumpedG);
    // More than double what the oil changes explain: changes probably weren't all logged, or oil is used elsewhere.
    if (dumpedG.greaterThan(0) && topOffG.greaterThan(dumpedG)) flags.push({ kind: 'bought_much_more', pctMore: topOffG.dividedBy(dumpedG).times(100) });
    if (dumpedG.isZero()) flags.push({ kind: 'bought_much_more', pctMore: new Decimal(100) });
  }

  const perOrder = new Map<string, D>();
  const fryers: FryerOut[] = rows.map(({ f, fried, dumped }) => {
    const topOff = topOffG.times(fried).dividedBy(totalFried);
    const oil = dumped.plus(topOff);
    if (fried.greaterThan(0)) {
      const perGram = oil.dividedBy(fried); // grams of oil per gram fried
      for (const it of f.items) {
        const cost = it.friedG.times(perGram).times(input.pricePerG!);
        perOrder.set(it.menuItemId, (perOrder.get(it.menuItemId) ?? zero).plus(cost));
      }
    }
    return { id: f.id, name: f.name, dumpedG: dumped, topOffG: topOff, oilG: oil, friedG: fried,
      costPerKgFried: fried.greaterThan(0) ? oil.dividedBy(fried).times(1000).times(input.pricePerG!) : null };
  });
  return { perOrder, fryers, flags, boughtG: input.boughtG, dumpedG, topOffG };
}

export const OIL_FLAG_TEXT = (f: OilFlag, fmtWeight: (g: D) => string): string => {
  switch (f.kind) {
    case 'no_price': return 'No price yet for this oil. Match an oil purchase to it on an invoice.';
    case 'no_capacity': return `${f.fryer}: enter how much oil it holds.`;
    case 'no_fried_sales': return 'No fried items sold in this period yet, so oil per order can’t be worked out. Import sales and match them to the menu.';
    case 'fryer_no_sales': return `${f.fryer}: oil was changed but none of its fried items sold. Check which menu items are fried in it.`;
    case 'no_purchases': return 'No oil bought in this period. Oil changes are counted, but top-off oil isn’t included until oil invoices are added.';
    case 'bought_less': return `You bought ${fmtWeight(f.boughtG)} of oil but dumped ${fmtWeight(f.dumpedG)}. Some oil invoices may be missing, or oil came from earlier stock.`;
    case 'bought_much_more': return `You bought ${f.pctMore.toFixed(0)}% more oil than your oil changes explain. Oil changes may not all be logged, or this oil is used for something else.`;
    case 'no_changes_logged': return `${f.fryer}: no oil changes logged in this period. Tap “Oil changed” each time the oil is changed.`;
    case 'short_history': return `Oil changes have been logged for ${f.days} day${f.days === 1 ? '' : 's'} so far. Oil per order for this oil is worked out once there are ${MIN_HISTORY_DAYS} days of logs (${MIN_HISTORY_DAYS - f.days} to go).`;
  }
};
