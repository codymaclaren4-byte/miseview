// Spending categories for invoice lines. Must match the check constraint on invoice_lines.category.
export const CATEGORIES = [
  { id: 'produce', label: 'Produce', group: 'food' },
  { id: 'meat', label: 'Meat', group: 'food' },
  { id: 'poultry', label: 'Poultry', group: 'food' },
  { id: 'seafood', label: 'Seafood', group: 'food' },
  { id: 'dairy', label: 'Dairy & eggs', group: 'food' },
  { id: 'bakery', label: 'Bakery & bread', group: 'food' },
  { id: 'dry_goods', label: 'Dry goods & pantry', group: 'food' },
  { id: 'frozen', label: 'Frozen', group: 'food' },
  { id: 'beverage', label: 'Beverages (non-alcoholic)', group: 'beverage' },
  { id: 'alcohol', label: 'Beer, wine & spirits', group: 'beverage' },
  { id: 'packaging', label: 'Packaging & to-go', group: 'non_food' },
  { id: 'supplies', label: 'Cleaning & supplies', group: 'non_food' },
  { id: 'other', label: 'Other', group: 'non_food' },
] as const;

export type CategoryId = (typeof CATEGORIES)[number]['id'];
export const CATEGORY_IDS = CATEGORIES.map((c) => c.id) as [CategoryId, ...CategoryId[]];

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
