// Builds a SYNTHETIC supplier invoice PDF for tests. Not a real supplier or real prices.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export type SyntheticLine = { code: string; desc: string; pack: string; qty: string; unit: string; price: string; total: string };

/** A SYNTHETIC recipe sheet: a marinade that states what it covers, and a sauce that doesn't. */
export async function syntheticRecipePdf() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let y = 740;
  const t = (s: string, f = font, size = 11) => { page.drawText(s, { x: 50, y, size, font: f, color: rgb(0, 0, 0) }); y -= size + 7; };
  t('TEST KITCHEN PREP BOOK (SYNTHETIC TEST DATA)', bold, 14); y -= 8;
  t('Chicken Marinade', bold, 13);
  t('Enough for 40 lbs chicken breast');
  t('1 gal canola oil'); t('2 cups lemon juice'); t('1/2 cup kosher salt'); t('1/4 cup garlic, minced');
  t('Whisk together. Marinate chicken overnight.'); y -= 12;
  t('Burger Sauce', bold, 13);
  t('Makes 2 quarts');
  t('6 cups mayonnaise'); t('1 1/2 cups ketchup'); t('1 cup pickle relish');
  t('Mix well. Keeps 5 days.');
  return Buffer.from(await doc.save());
}

export const SYNTHETIC_LINES: SyntheticLine[] = [
  { code: '10021', desc: 'CANOLA OIL CLEAR FRY', pack: '4/1 GAL', qty: '2', unit: 'CS', price: '52.00', total: '104.00' },
  { code: '20450', desc: 'FLOUR ALL PURPOSE', pack: '50 LB', qty: '1', unit: 'BAG', price: '31.60', total: '31.60' },
  { code: '33012', desc: 'CHICKEN BREAST BNLS SKNLS', pack: '40 LB', qty: '11.38', unit: 'LB', price: '4.89', total: '55.65' },
  { code: '41007', desc: 'TOMATO DICED IN JUICE', pack: '6/#10', qty: '3', unit: 'CS', price: '38.25', total: '114.75' },
  { code: '58800', desc: 'EGGS LARGE GRADE A', pack: '15 DZ', qty: '2', unit: 'CS', price: '41.10', total: '82.20' },
];

/**
 * A SYNTHETIC narrow store receipt (restaurant-supply-store style) with food, equipment, cleaning,
 * alcohol, an instant saving, a bag fee and fake card details. Hand-checked: lines sum to 247.80,
 * tax 8.43, total 256.23. Food = 77.98 - 5.00 + 45.50 = 118.48. Non-food = 64.99 + 21.98 + 18.25 = 105.22.
 */
export async function syntheticReceiptPdf() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([240, 520]);
  const font = await doc.embedFont(StandardFonts.Courier);
  const bold = await doc.embedFont(StandardFonts.CourierBold);
  let y = 495;
  const row = (left: string, right = '', f = font) => {
    page.drawText(left, { x: 12, y, size: 8, font: f, color: rgb(0, 0, 0) });
    if (right) page.drawText(right, { x: 228 - f.widthOfTextAtSize(right, 8), y, size: 8, font: f, color: rgb(0, 0, 0) });
    y -= 13;
  };
  row('SYNTHETIC SUPPLY DEPOT', '', bold);
  row('(TEST DATA - NOT A REAL STORE)');
  row('STORE 0000  EXAMPLEVILLE ST');
  row('11/30/2026 14:22', 'TRANS# 4471-22');
  y -= 6;
  row('CLR FRY OIL 35#');
  row('  2 @ 38.99', '77.98');
  row('  INSTANT SAVINGS', '5.00-');
  row('CHKN BRST BNLS 10#', '45.50');
  row('12QT SS STOCK POT', '64.99');
  row('HALF SHEET PAN 2PK', '21.98');
  row('QUAT SANITIZER 1GAL', '18.25');
  row('CABERNET SAUV 750ML', '24.00');
  row('BAG FEE', '0.10');
  y -= 6;
  row('SUBTOTAL', '247.80', bold);
  row('TAX', '8.43');
  row('TOTAL', '256.23', bold);
  y -= 6;
  row('VISA ************4242', '256.23');
  row('AUTH 778812   MEMBER# 99887766');
  row('THANK YOU FOR SHOPPING');
  return Buffer.from(await doc.save());
}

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
