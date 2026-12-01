import { parseAmount } from '@/core/decimal';
import type { LineInput } from '@/core/invoice';

/** Database/AI invoice line -> engine input (strict decimal parsing; nothing guessed). */
export function toLineInput(l: {
  kind: string; quantity: unknown; unit_price: unknown; line_total: unknown; pack_count: unknown; pack_size: unknown;
  pack_unit: string | null; quantity_unit: string | null; catch_weight: boolean; confidence: string;
}): LineInput {
  const pos = (v: unknown) => { const d = parseAmount(v); return d && d.greaterThan(0) ? d : null; };
  return {
    kind: (['product', 'fee', 'credit', 'tax', 'other'].includes(l.kind) ? l.kind : 'other') as LineInput['kind'],
    quantity: parseAmount(l.quantity),
    unitPrice: parseAmount(l.unit_price),
    lineTotal: parseAmount(l.line_total),
    packCount: pos(l.pack_count),
    packSize: pos(l.pack_size),
    packUnit: l.pack_unit,
    quantityUnit: l.quantity_unit,
    catchWeight: l.catch_weight,
    confidence: (['high', 'medium', 'low'].includes(l.confidence) ? l.confidence : 'medium') as LineInput['confidence'],
  };
}
