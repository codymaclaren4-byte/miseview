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
  { id: 'other', label: 'Other (not food)', group: 'non_food', inFoodCost: false },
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

// ---------------------------------------------------------------------------
// Safety net for the AI's category: food words on a line marked non-food
// ---------------------------------------------------------------------------
// Whole words (after splitting on anything that isn't a letter). Abbreviations seen on invoices and receipts included.
const FOOD_WORDS = new Set([
  // bakery
  'bun', 'buns', 'brioche', 'roll', 'rolls', 'club', 'bread', 'breads', 'loaf', 'loaves', 'bagel', 'bagels', 'baguette', 'ciabatta',
  'focaccia', 'sourdough', 'tortilla', 'tortillas', 'pita', 'croissant', 'croissants', 'muffin', 'muffins', 'hoagie', 'sub', 'kaiser',
  'pretzel', 'naan', 'biscuit', 'biscuits', 'dough', 'cake', 'pie', 'cookie', 'cookies',
  // meat, poultry, seafood
  'chicken', 'chkn', 'chix', 'beef', 'bf', 'pork', 'bacon', 'ham', 'sausage', 'turkey', 'trky', 'steak', 'brisket', 'ribs', 'wings',
  'wing', 'breast', 'brst', 'thigh', 'thighs', 'ground', 'patty', 'patties', 'salami', 'pepperoni', 'prosciutto', 'lamb', 'veal',
  'fish', 'salmon', 'tuna', 'cod', 'shrimp', 'crab', 'lobster', 'scallops', 'tilapia', 'clams', 'mussels', 'oysters',
  // dairy & eggs
  'cheese', 'chs', 'cheddar', 'mozzarella', 'mozz', 'parmesan', 'provolone', 'swiss', 'feta', 'milk', 'cream', 'butter', 'yogurt',
  'egg', 'eggs',
  // produce
  'lettuce', 'romaine', 'tomato', 'tomatoes', 'onion', 'onions', 'potato', 'potatoes', 'pepper', 'peppers', 'garlic', 'carrot',
  'carrots', 'celery', 'cucumber', 'spinach', 'kale', 'cabbage', 'mushroom', 'mushrooms', 'avocado', 'avocados', 'lemon', 'lemons',
  'lime', 'limes', 'apple', 'apples', 'banana', 'bananas', 'berries', 'strawberries', 'herbs', 'cilantro', 'parsley', 'basil',
  'jalapeno', 'jalapenos', 'corn', 'beans', 'broccoli',
  // pantry & frozen
  'oil', 'evoo', 'canola', 'shortening', 'flour', 'sugar', 'salt', 'rice', 'pasta', 'noodles', 'sauce', 'mayo', 'mayonnaise',
  'ketchup', 'mustard', 'vinegar', 'dressing', 'spice', 'seasoning', 'honey', 'syrup', 'jam', 'pickles', 'olives', 'fries',
  'chips', 'crackers', 'cereal', 'oats', 'nuts', 'peanut', 'chocolate', 'vanilla', 'broth', 'stock', 'soup', 'salsa',
  // beverages
  'coffee', 'tea', 'juice', 'soda', 'cola', 'lemonade',
]);
// Words that make a line clearly NOT food even if a food word appears ("BUN PAN", "STOCK POT", "OIL FILTER").
const NOT_FOOD_WORDS = new Set([
  'pan', 'pans', 'pot', 'pots', 'tray', 'trays', 'rack', 'racks', 'filter', 'filters', 'container', 'containers', 'lid', 'lids',
  'bag', 'bags', 'box', 'boxes', 'cup', 'cups', 'glove', 'gloves', 'wrap', 'foil', 'cutter', 'knife', 'knives', 'slicer',
  'dispenser', 'warmer', 'brush', 'scoop', 'tongs', 'ladle', 'whisk', 'board', 'boards', 'label', 'labels', 'liner', 'liners',
  'cleaner', 'degreaser', 'sanitizer', 'detergent', 'soap', 'towel', 'towels', 'napkin', 'napkins', 'straw', 'straws', 'plate',
  'plates', 'bowl', 'bowls', 'fork', 'forks', 'spoon', 'spoons', 'machine', 'fryer', 'oven', 'mixer', 'scale', 'thermometer',
]);

export type CategoryCheck = 'looks_like_food' | null;

/**
 * Deterministic second opinion on the AI's category. Returns 'looks_like_food' when a product/credit line
 * is in a category that isn't counted as food cost but its description contains a food word and no
 * equipment/supply word. Alcohol is left alone (wine names are often food words, e.g. "Butter Chardonnay").
 */
export function checkCategory(description: string, category: string, kind: string): CategoryCheck {
  if (kind !== 'product' && kind !== 'credit') return null;
  if (countsInFoodCost(category) || category === 'alcohol') return null;
  const words = description.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  if (words.some((w) => NOT_FOOD_WORDS.has(w))) return null;
  return words.some((w) => FOOD_WORDS.has(w)) ? 'looks_like_food' : null;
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
