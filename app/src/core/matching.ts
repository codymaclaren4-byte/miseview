// Helpers for matching purchased items to ingredients. Suggestions only; a person confirms.
import { normalizeUnit, dimensionOf, type Dimension } from './units';

const STOP = new Set(['the', 'and', 'of', 'with', 'in', 'for', 'a', 'an', 'case', 'cs', 'bag', 'box', 'pk', 'pack', 'ct', 'ea', 'each', 'lb', 'lbs', 'oz', 'gal', 'qt', 'pt', 'kg', 'g', 'ml', 'l', 'dz', 'doz', 'dozen', 'pcs', 'pc', 'fresh', 'frozen', 'grade', 'premium', 'select', 'fancy', 'bulk', 'single', 'x']);

/** Lower-case words without pack sizes, numbers and filler words. */
export function nameTokens(text: string): string[] {
  return text.toLowerCase()
    .replace(/\d+([./]\d+)?\s*(#|lbs?|oz|gal|qt|pt|kg|g|ml|l|ct|pcs?|dz)\b/g, ' ')
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w));
}

/** Similarity 0..1 between a purchased description and an ingredient name (share of the name's words found). */
export function similarity(description: string, ingredientName: string): number {
  const a = new Set(nameTokens(description));
  const b = nameTokens(ingredientName);
  if (!a.size || !b.length) return 0;
  const hits = b.filter((w) => a.has(w) || a.has(w.replace(/s$/, '')) || a.has(`${w}s`)).length;
  const coverage = hits / b.length;
  const precision = hits / a.size;
  return Math.round((coverage * 0.7 + precision * 0.3) * 100) / 100;
}

export function bestMatches<T extends { id: string; name: string }>(description: string, ingredients: T[], limit = 3, min = 0.5) {
  return ingredients
    .map((i) => ({ ingredient: i, score: similarity(description, i.name) }))
    .filter((m) => m.score >= min)
    .sort((x, y) => y.score - x.score)
    .slice(0, limit);
}

/** A tidy default ingredient name from an invoice description, e.g. "CANOLA OIL CLEAR FRY 4/1GAL" -> "Canola oil clear fry". */
export function suggestName(description: string): string {
  const words = description
    .replace(/\b\d+([./]\d+)?\s*(#|lbs?|oz|gal|qt|pt|kg|g|ml|l|ct|pcs?|dz)\b/gi, ' ')
    .replace(/\b(case of|cs|pk|pack of|bag|box)\b.*$/i, ' ')
    .replace(/[^A-Za-z&'\s-]/g, ' ')
    .trim().split(/\s+/).filter(Boolean).slice(0, 6).join(' ').toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : description.slice(0, 60);
}

/** The dimension to measure an ingredient in, from how it was bought. */
export function suggestDimension(packUnit: string | null, quantityUnit: string | null): Dimension | null {
  const u = normalizeUnit(packUnit) ?? normalizeUnit(quantityUnit);
  return u ? dimensionOf(u) : null;
}

/** Name key: case, accents and punctuation ignored; letters of any language kept. */
export const keyOf = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 200);
