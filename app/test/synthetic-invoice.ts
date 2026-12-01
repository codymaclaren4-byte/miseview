// Builds a SYNTHETIC supplier invoice PDF for tests. Not a real supplier or real prices.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export type SyntheticLine = { code: string; desc: string; pack: string; qty: string; unit: string; price: string; total: string };

export const SYNTHETIC_LINES: SyntheticLine[] = [
  { code: '10021', desc: 'CANOLA OIL CLEAR FRY', pack: '4/1 GAL', qty: '2', unit: 'CS', price: '52.00', total: '104.00' },
  { code: '20450', desc: 'FLOUR ALL PURPOSE', pack: '50 LB', qty: '1', unit: 'BAG', price: '31.60', total: '31.60' },
  { code: '33012', desc: 'CHICKEN BREAST BNLS SKNLS', pack: '40 LB', qty: '11.38', unit: 'LB', price: '4.89', total: '55.65' },
  { code: '41007', desc: 'TOMATO DICED IN JUICE', pack: '6/#10', qty: '3', unit: 'CS', price: '38.25', total: '114.75' },
  { code: '58800', desc: 'EGGS LARGE GRADE A', pack: '15 DZ', qty: '2', unit: 'CS', price: '41.10', total: '82.20' },
];

export async function syntheticInvoicePdf(opts: { invoiceNumber: string; lines?: SyntheticLine[]; fee?: string; total?: string }) {
  const lines = opts.lines ?? SYNTHETIC_LINES;
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const text = (s: string, x: number, y: number, f = font, size = 10) => page.drawText(s, { x, y, size, font: f, color: rgb(0, 0, 0) });

  text('SAMPLE PRODUCE & SUPPLY CO. (SYNTHETIC TEST DATA)', 40, 740, bold, 14);
  text('100 Test Road, Exampleville, ST 00000', 40, 722);
  text(`INVOICE # ${opts.invoiceNumber}`, 400, 740, bold, 12);
  text('INVOICE DATE: 11/28/2026', 400, 722);
  text('SHIP TO: Test Kitchen (synthetic)', 40, 690);

  let y = 650;
  const cols = [40, 95, 290, 360, 400, 450, 520];
  ['ITEM', 'DESCRIPTION', 'PACK', 'QTY', 'UNIT', 'PRICE', 'AMOUNT'].forEach((h, i) => text(h, cols[i], y, bold, 9));
  y -= 18;
  for (const l of lines) {
    [l.code, l.desc, l.pack, l.qty, l.unit, l.price, l.total].forEach((v, i) => text(v, cols[i], y, font, 9));
    y -= 16;
  }
  const sum = lines.reduce((s, l) => s + Math.round(Number(l.total) * 100), 0); // test fixture only
  const subtotal = (sum / 100).toFixed(2);
  const fee = opts.fee ?? '12.00';
  y -= 10;
  text('FUEL SURCHARGE', 290, y, font, 9); text(fee, 520, y, font, 9); y -= 16;
  text('SUBTOTAL', 290, y, bold, 9); text(subtotal, 520, y, font, 9); y -= 16;
  text('TAX', 290, y, bold, 9); text('0.00', 520, y, font, 9); y -= 16;
  text('TOTAL DUE', 290, y, bold, 10); text(opts.total ?? ((sum + Math.round(Number(fee) * 100)) / 100).toFixed(2), 520, y, bold, 10);
  return Buffer.from(await doc.save());
}
