// ReceiptJSON -> the explicit text the parser reads: `[quantity] name signed-unit-price`.
// Pure. The output always round-trips through `parseReceipt`, and its rows add up to exactly the
// receipt's items (add-ons folded in) plus its tax, tip, fee and discount charges.
import { dollars } from './money';
import {
  amountToCents,
  type ChargeKind,
  type ReceiptCharge,
  type ReceiptItem,
  type ReceiptJSON,
  tidyName,
} from './receiptJson';

const DEFAULT_LABEL: Record<ChargeKind, string> = {
  tax: 'Tax',
  tip: 'Tip',
  fee: 'Fee',
  discount: 'Discount',
};

export interface ReceiptRow {
  kind: 'item' | ChargeKind;
  quantity: number;
  name: string;
  unitC: number;
}

const cents = (amount: string): number => {
  const c = amountToCents(amount);
  if (c === null)
    throw new RangeError(`Invalid amount "${amount}". Run validateReceiptJson first.`);
  return c;
};

/** The name with its add-ons folded in: "Burrito + Chicken + No Egg". */
export function itemLabel(item: ReceiptItem): string {
  return [item.name, ...item.addons.map((a) => a.name)].map(tidyName).filter(Boolean).join(' + ');
}

/** What the item costs in all: its own line plus every add-on. */
export function itemTotalC(item: ReceiptItem): number {
  return item.addons.reduce((sum, a) => sum + cents(a.lineTotal), cents(item.lineTotal));
}

/** Sum of every item and add-on, before charges. This is what a printed subtotal should equal. */
export function itemsTotalC(json: ReceiptJSON): number {
  return json.items.reduce((sum, item) => sum + itemTotalC(item), 0);
}

/** Charges as signed cents: a discount is always negative, the rest as given. */
export function chargeC(charge: ReceiptCharge): number {
  const c = cents(charge.amount);
  return charge.kind === 'discount' ? -Math.abs(c) : c;
}

export function chargesTotalC(json: ReceiptJSON): number {
  return json.charges.reduce((sum, c) => sum + chargeC(c), 0);
}

/** Everything the parser should add up to: items, add-ons and charges. */
export function expectedTotalC(json: ReceiptJSON): number {
  return itemsTotalC(json) + chargesTotalC(json);
}

/**
 * Turn a line total into unit prices. If it does not divide evenly, the remainder cents go one each
 * to the first rows (the dearer ones), so the rows always sum to the line total exactly:
 * 10.00 over 3 -> 1 x 3.34 and 2 x 3.33.
 */
export function unitRows(totalC: number, quantity: number): { quantity: number; unitC: number }[] {
  const base = Math.floor(totalC / quantity);
  const extra = totalC - base * quantity; // 0 <= extra < quantity, also for negative totals
  const rows: { quantity: number; unitC: number }[] = [];
  if (extra > 0) rows.push({ quantity: extra, unitC: base + 1 });
  if (quantity - extra > 0) rows.push({ quantity: quantity - extra, unitC: base });
  return rows;
}

/** The structured rows, in order: items first (add-ons folded in), then charges. */
export function toReceiptRows(json: ReceiptJSON): ReceiptRow[] {
  const rows: ReceiptRow[] = [];
  for (const item of json.items) {
    const name = itemLabel(item);
    for (const r of unitRows(itemTotalC(item), item.quantity)) {
      rows.push({ kind: 'item', quantity: r.quantity, name, unitC: r.unitC });
    }
  }
  for (const charge of json.charges) {
    const c = chargeC(charge);
    if (c === 0) continue; // a $0.00 tax or tip row would only be noise
    rows.push({
      kind: charge.kind,
      quantity: 1,
      name: tidyName(charge.name ?? '') || DEFAULT_LABEL[charge.kind],
      unitC: c,
    });
  }
  return rows;
}

/** A leading number would be read as a quantity ("4 Bacon Strips"), so such rows say "1x". */
const startsWithNumber = (name: string): boolean => /^[+-]?\d/.test(name);

export function formatRow(row: ReceiptRow): string {
  const prefix = row.quantity > 1 || startsWithNumber(row.name) ? `${row.quantity}x ` : '';
  return `${prefix}${row.name} ${dollars(row.unitC)}`;
}

/**
 * The text to put in the receipt box. Subtotal and total lines are never emitted (they would be
 * counted as items); they stay in `json.printed` for `reconcileReceipt`. Expects validated input.
 */
export function toReceiptText(json: ReceiptJSON): string {
  return toReceiptRows(json).map(formatRow).join('\n');
}
