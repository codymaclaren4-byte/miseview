import Anthropic from '@anthropic-ai/sdk';

const anthropic = new Anthropic({ timeout: 110_000, maxRetries: 1 });
const MODEL = 'claude-sonnet-5-5';

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const MAX_FILE_BYTES = 7 * 1024 * 1024;
const RATE = { windowMs: 10 * 60_000, max: 12 };
const hits = new Map(); // per-instance cache for basic abuse protection

const BASE_UNITS = ['lb', 'oz', 'kg', 'g', 'gal', 'qt', 'pt', 'fl oz', 'l', 'ml', 'ea', 'dozen'];

const tool = {
  name: 'record_invoice',
  description: 'Record the supplier invoice data read from the document.',
  input_schema: {
    type: 'object',
    properties: {
      is_invoice: { type: 'boolean', description: 'True if this document is a supplier invoice, delivery ticket or receipt for purchased goods.' },
      reason: { type: ['string', 'null'], description: 'If is_invoice is false or the document is unreadable: one short, friendly sentence (under 20 words) telling the restaurant owner what is wrong, e.g. "This looks like a menu, not a supplier invoice."' },
      supplier: { type: ['string', 'null'] },
      invoice_number: { type: ['string', 'null'] },
      invoice_date: { type: ['string', 'null'], description: 'ISO date YYYY-MM-DD if it can be determined.' },
      currency: { type: ['string', 'null'], description: 'ISO currency code, e.g. USD.' },
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: ['product', 'fee', 'credit'], description: 'fee = delivery, fuel surcharge, deposit; credit = returns or discounts.' },
            description: { type: 'string', description: 'Line description exactly as printed.' },
            ingredient: { type: 'string', description: 'Short, plain kitchen name for the ingredient, e.g. "Chicken breast, boneless" or "Canola oil".' },
            item_code: { type: ['string', 'null'] },
            pack: { type: ['string', 'null'], description: 'Pack size as printed, e.g. "4/1 GAL", "40 LB", "6/#10".' },
            quantity: { type: ['number', 'null'], description: 'Quantity shipped/billed.' },
            quantity_unit: { type: ['string', 'null'], description: 'Unit the quantity is billed in, e.g. case, lb, ea, bag.' },
            unit_price: { type: ['number', 'null'], description: 'Price per billed unit as printed.' },
            line_total: { type: ['number', 'null'], description: 'Extended line amount as printed.' },
            base_unit: { type: ['string', 'null'], enum: [...BASE_UNITS, null], description: 'The natural kitchen unit to price this ingredient by.' },
            base_units_per_billed_unit: { type: ['number', 'null'], description: 'How many base_unit are in ONE billed unit, from the pack size. e.g. case of 4/1 gal = 4 (gal); 40 lb case = 40 (lb); if billed per lb already = 1. Null if it cannot be determined.' },
            confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          },
          required: ['kind', 'description', 'ingredient', 'quantity', 'unit_price', 'line_total', 'base_unit', 'base_units_per_billed_unit', 'confidence'],
        },
      },
      subtotal: { type: ['number', 'null'] },
      tax: { type: ['number', 'null'] },
      total: { type: ['number', 'null'] },
    },
    required: ['is_invoice', 'items'],
  },
};

const SYSTEM = `You read restaurant supplier invoices (food distributors, produce, meat, dairy, bakery, beverage and paper suppliers) and extract every purchased line accurately.
Rules:
- Read only what is printed. Never invent or guess values; use null when a value is missing or unreadable, and lower the confidence.
- Include every line item. Mark delivery charges, fuel surcharges and deposits as "fee"; returns, credits and discounts as "credit" with negative amounts.
- Use the pack size to work out base_units_per_billed_unit. Typical formats: "4/1 GAL" = 4 gal, "6/#10" = 6 ea cans, "2/5 LB" = 10 lb, "12 CT" = 12 ea, "40#" = 40 lb. For catch-weight items billed per lb, the quantity is pounds and base_units_per_billed_unit is 1.
- Pick the base_unit a cook would cost the ingredient in: weight for meat, cheese and dry goods; volume for liquids sold by volume; ea for countable items like buns or eggs.
- Numbers must be plain numbers without currency symbols.
Always respond by calling the record_invoice tool.`;

const round = (n, d = 2) => (n == null || !Number.isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d);

function enrich(data) {
  const items = (data.items || []).map((it) => {
    const qty = Number.isFinite(it.quantity) ? it.quantity : null;
    let unit = Number.isFinite(it.unit_price) ? it.unit_price : null;
    const total = Number.isFinite(it.line_total) ? it.line_total : null;
    if (unit == null && total != null && qty) unit = total / qty;
    const per = Number.isFinite(it.base_units_per_billed_unit) && it.base_units_per_billed_unit > 0 ? it.base_units_per_billed_unit : null;
    const costPerBase = it.kind === 'product' && unit != null && per ? unit / per : null;
    const expected = qty != null && unit != null ? qty * unit : null;
    const mathOk = expected == null || total == null ? null : Math.abs(expected - total) <= Math.max(0.02, Math.abs(total) * 0.01);
    return {
      kind: it.kind,
      description: it.description,
      ingredient: it.ingredient,
      item_code: it.item_code ?? null,
      pack: it.pack ?? null,
      quantity: qty,
      quantity_unit: it.quantity_unit ?? null,
      unit_price: round(unit, 4),
      line_total: round(total),
      base_unit: it.base_unit ?? null,
      base_units_per_billed_unit: per,
      cost_per_base_unit: round(costPerBase, 4),
      math_ok: mathOk,
      confidence: it.confidence || 'medium',
    };
  });
  const lineSum = round(items.reduce((s, i) => s + (i.line_total || 0), 0));
  const subtotal = Number.isFinite(data.subtotal) ? data.subtotal : null;
  return {
    is_invoice: !!data.is_invoice,
    reason: data.reason ?? null,
    supplier: data.supplier ?? null,
    invoice_number: data.invoice_number ?? null,
    invoice_date: data.invoice_date ?? null,
    currency: data.currency || 'USD',
    items,
    subtotal: round(subtotal),
    tax: round(data.tax),
    total: round(data.total),
    line_sum: lineSum,
    subtotal_ok: subtotal == null ? null : Math.abs(lineSum - subtotal) <= 0.05,
  };
}

async function extract(mediaType, b64) {
  const source = { type: 'base64', media_type: mediaType, data: b64 };
  const msg = await anthropic.messages.create({
    model: MODEL,
    max_tokens: 8000,
    system: SYSTEM,
    tools: [tool],
    tool_choice: { type: 'auto' },
    messages: [{
      role: 'user',
      content: [
        mediaType === 'application/pdf' ? { type: 'document', source } : { type: 'image', source },
        { type: 'text', text: 'Extract this supplier invoice.' },
      ],
    }],
  });
  const use = msg.content.find((c) => c.type === 'tool_use');
  if (!use) throw new Error('No structured result returned');
  return enrich(use.input);
}

const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

function limited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < RATE.windowMs);
  if (list.length >= RATE.max) { hits.set(ip, list); return true; }
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < RATE.windowMs)) hits.delete(k);
  return false;
}

// Checks the decoded leading bytes match the declared file type.
function signatureMatches(mediaType, b64) {
  let head;
  try { head = Buffer.from(b64.slice(0, 24), 'base64'); } catch { return false; }
  const hex = head.toString('hex');
  switch (mediaType) {
    case 'image/jpeg': return hex.startsWith('ffd8ff');
    case 'image/png': return hex.startsWith('89504e470d0a1a0a');
    case 'image/gif': return hex.startsWith('47494638');
    case 'image/webp': return hex.startsWith('52494646') && head.subarray(8, 12).toString('ascii') === 'WEBP';
    case 'application/pdf': return head.subarray(0, 5).toString('ascii') === '%PDF-';
    default: return false;
  }
}

async function scanInvoice(req, context) {
  if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405);
  if (!(req.headers.get('content-type') || '').includes('application/json')) return json({ error: 'The upload could not be read.' }, 415);
  const len = Number(req.headers.get('content-length') || 0);
  if (len > MAX_FILE_BYTES * 1.4 + 4096) return json({ error: 'That file is too large. Please use a file under 7 MB.' }, 413);
  if (limited(context?.ip || 'unknown')) return json({ error: 'You have scanned a lot of invoices in a short time. Please wait a few minutes and try again.' }, 429);

  let body;
  try { body = await req.json(); } catch { return json({ error: 'The upload could not be read.' }, 400); }
  const { mediaType, data } = body || {};
  if (!(IMAGE_TYPES.has(mediaType) || mediaType === 'application/pdf')) return json({ error: 'Please upload a photo (JPEG, PNG, WebP) or a PDF.' }, 415);
  if (typeof data !== 'string' || !data.length || !/^[A-Za-z0-9+/=]+$/.test(data.slice(0, 200))) return json({ error: 'The upload could not be read.' }, 400);
  if (data.length * 0.75 > MAX_FILE_BYTES) return json({ error: 'That file is too large. Please use a file under 7 MB.' }, 413);
  if (!signatureMatches(mediaType, data)) return json({ error: 'That file doesn’t look like a valid photo or PDF. Please try another file.' }, 415);

  // Stream so the response starts immediately while the model reads the invoice.
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(ctrl) {
      const send = (o) => ctrl.enqueue(enc.encode(JSON.stringify(o) + '\n'));
      send({ type: 'status', stage: 'reading' });
      const ping = setInterval(() => send({ type: 'ping' }), 4000);
      try {
        const result = await extract(mediaType, data);
        send({ type: 'result', result });
      } catch (err) {
        console.error('scan failed', err?.status, err?.message);
        const busy = err?.status === 429 || err?.status === 529;
        send({ type: 'error', error: busy ? 'The scanner is busy right now. Please try again in a minute.' : 'We could not read that invoice. Please try a clearer, well-lit photo.' });
      } finally {
        clearInterval(ping);
        ctrl.close();
      }
    },
  });
  return new Response(stream, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' } });
}

export default async (req, context) => {
  const { pathname } = new URL(req.url);
  if (pathname === '/api/scan-invoice') return scanInvoice(req, context);
  return json({ error: 'Not found' }, 404);
};

export const config = { path: '/api/*' };
