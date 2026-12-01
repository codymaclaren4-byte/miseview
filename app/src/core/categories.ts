import { Decimal, parseAmount, type Decimal as D } from './decimal';

// Spending categories for invoice lines. Must match the check constraints on
// invoice_lines.category and ingredients.category.
// `inFoodCost`: whether purchases in this category count toward food cost on the weekly P&L.
// Alcohol is tracked separately (pour cost), and non-food items never count.
export const CATEGORIES = [
  { id: 'produce', label: 'Produce', group: 'food', inFoodCost: true },
  { id: 'meat', label: 'Meat', group: 'food', inFoodCost: true },
  { id: 'poultry', label: 'Poultry', group: 'food', inFoodCost: true },
  { id: 'seafood', label: 'Seafood', group: 'food', inFoodCost: true },
  { id: 'dairy', label: 'Dairy & eggs', group: 'food', inFoodCost: true },
  { id: 'bakery', label: 'Bakery & bread', group: 'food', inFoodCost: true },
  { id: 'dry_goods', label: 'Dry goods & pantry', group: 'food', inFoodCost: true },
  { id: 'frozen', label: 'Frozen', group: 'food', inFoodCost: true },
  { id: 'beverage', label: 'Beverages (non-alcoholic)', group: 'beverage', inFoodCost: true },
  { id: 'alcohol', label: 'Beer, wine & spirits', group: 'beverage', inFoodCost: false },
  { id: 'packaging', label: 'Packaging & to-go', group: 'non_food', inFoodCost: false },
  { id: 'supplies', label: 'Cleaning & supplies', group: 'non_food', inFoodCost: false },
  { id: 'equipment', label: 'Equipment & smallwares', group: 'non_food', inFoodCost: false },
  { id: 'other', label: 'Other', group: 'non_food', inFoodCost: false },
] as const;

export type CategoryId = (typeof CATEGORIES)[number]['id'];
export const CATEGORY_IDS = CATEGORIES.map((c) => c.id) as [CategoryId, ...CategoryId[]];

/** True if purchases in this category count toward food cost. Unknown categories don't. */
export function countsInFoodCost(category: string): boolean {
  return CATEGORIES.find((c) => c.id === category)?.inFoodCost ?? false;
}

/** True for categories that are not food or drink at all (equipment, cleaning, packaging, other). */
export function isNonFood(category: string): boolean {
  return (CATEGORIES.find((c) => c.id === category)?.group ?? 'non_food') === 'non_food';
}

// Labels for spending rows that aren't product categories.
const EXTRA: Record<string, string> = {
  fee: 'Delivery & fees',
  tax: 'Tax (itemized)',
  other_kind: 'Other charges',
  unitemized: 'Tax & charges not itemized',
};

export function categoryLabel(id: string): string {
  return CATEGORIES.find((c) => c.id === id)?.label ?? EXTRA[id] ?? id;
}

// ---------------------------------------------------------------------------
// Splitting purchases into what counts as food cost and what doesn't
// ---------------------------------------------------------------------------
export type PurchaseLine = { kind: string; category: string; lineTotal: unknown };
export type PurchaseInvoice = { total: unknown; lines: PurchaseLine[] };

export type PurchaseSplit = {
  food: D;        // food + non-alcoholic beverage lines (credits included, negative)
  alcohol: D;
  nonFood: D;     // equipment, cleaning, packaging, other
  taxAndFees: D;  // tax, delivery/fuel/deposit fees, other charges
  unitemized: D;  // invoice total minus its lines (e.g. tax printed only in the footer)
  billed: D;      // invoice totals (lines if no total was printed)
};

/** Splits approved invoices into food cost and everything else. Exact decimals; nothing guessed. */
export function splitPurchases(invoices: PurchaseInvoice[]): PurchaseSplit {
  const z = () => new Decimal(0);
  const out: PurchaseSplit = { food: z(), alcohol: z(), nonFood: z(), taxAndFees: z(), unitemized: z(), billed: z() };
  for (const inv of invoices) {
    let itemized = z();
    for (const l of inv.lines) {
      const amt = parseAmount(l.lineTotal) ?? z();
      itemized = itemized.plus(amt);
      if (l.kind === 'product' || l.kind === 'credit') {
        if (countsInFoodCost(l.category)) out.food = out.food.plus(amt);
        else if (l.category === 'alcohol') out.alcohol = out.alcohol.plus(amt);
        else out.nonFood = out.nonFood.plus(amt);
      } else {
        out.taxAndFees = out.taxAndFees.plus(amt);
      }
    }
    const total = parseAmount(inv.total);
    out.billed = out.billed.plus(total ?? itemized);
    if (total) out.unitemized = out.unitemized.plus(total.minus(itemized));
  }
  return out;
}
