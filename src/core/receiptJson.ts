// A receipt as structured JSON, and its conversion to the text the parser reads.
// Pure, no DOM. Used later by the AI formatter; nothing in the app calls it yet.

export interface ReceiptAddon {
  name: string;
  /** The add-on's whole line as printed, e.g. "6.00". */
  lineTotal: string;
}

export interface ReceiptItem {
  name: string;
  quantity: number;
  /** The whole line as printed (unit price x quantity), before add-ons. */
  lineTotal: string;
  addons?: ReceiptAddon[];
}

export interface ReceiptCharge {
  kind: 'tax' | 'tip' | 'fee' | 'discount';
  name?: string;
  /** A discount may have either sign; it is always written as negative. */
  amount: string;
}

export interface ReceiptJSON {
  items: ReceiptItem[];
  charges?: ReceiptCharge[];
  /** Totals printed on the receipt, for checking the result. */
  printed?: { subtotal?: string; total?: string };
}

export type Validation = { ok: true; value: ReceiptJSON } | { ok: false; errors: string[] };

const AMOUNT = /^-?\d+(\.\d{1,2})?$/;
const KINDS = ['tax', 'tip', 'fee', 'discount'];

/** "12.5" -> 1250, "-5" -> -500. Null if not a plain decimal string. */
function toCents(amount: unknown): number | null {
  if (typeof amount !== 'string' || !AMOUNT.test(amount)) return null;
  const negative = amount.startsWith('-');
  const [whole, fraction = ''] = amount.replace('-', '').split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return negative ? -cents : cents;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isName = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** Check untrusted JSON (for example a model's answer). Collects every problem it finds. */
export function validateReceiptJson(input: unknown): Validation {
  const errors: string[] = [];
  if (!isObject(input)) return { ok: false, errors: ['receipt must be an object'] };

  if (!Array.isArray(input.items) || input.items.length === 0) {
    errors.push('items must be a non-empty array');
  } else {
    for (const [i, item] of input.items.entries()) {
      const at = `items[${i}]`;
      if (!isObject(item)) {
        errors.push(`${at} must be an object`);
        continue;
      }
      if (!isName(item.name)) errors.push(`${at}.name must be a non-empty string`);
      if (!Number.isInteger(item.quantity) || (item.quantity as number) < 1)
        errors.push(`${at}.quantity must be a whole number, 1 or more`);
      if (toCents(item.lineTotal) === null)
        errors.push(`${at}.lineTotal must be a decimal string like "12.50"`);
      const addons = item.addons ?? [];
      if (!Array.isArray(addons)) errors.push(`${at}.addons must be an array`);
      else
        for (const [j, addon] of addons.entries()) {
          if (!isObject(addon) || !isName(addon.name) || toCents(addon.lineTotal) === null)
            errors.push(`${at}.addons[${j}] needs a name and a decimal lineTotal`);
        }
    }
  }

  const charges = input.charges ?? [];
  if (!Array.isArray(charges)) {
    errors.push('charges must be an array');
  } else {
    for (const [i, charge] of charges.entries()) {
      const at = `charges[${i}]`;
      if (!isObject(charge) || !KINDS.includes(charge.kind as string))
        errors.push(`${at}.kind must be tax, tip, fee or discount`);
      else if (toCents(charge.amount) === null)
        errors.push(`${at}.amount must be a decimal string like "6.34"`);
      else if (charge.kind !== 'discount' && (toCents(charge.amount) as number) < 0)
        errors.push(`${at}.amount cannot be negative`);
    }
  }

  if (input.printed !== undefined) {
    if (!isObject(input.printed)) errors.push('printed must be an object');
    else
      for (const key of ['subtotal', 'total'] as const) {
        const v = input.printed[key];
        if (v !== undefined && toCents(v) === null)
          errors.push(`printed.${key} must be a decimal string`);
      }
  }

  return errors.length
    ? { ok: false, errors }
    : { ok: true, value: input as unknown as ReceiptJSON };
}

const clean = (name: string) => name.replace(/\s+/g, ' ').trim();

function money(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

/**
 * One row per item, with add-ons folded into the name and the line total divided by the quantity.
 * If it doesn't divide evenly, the extra cents go on a separate row: 10.00 over 3 becomes
 * "1x ... 3.34" and "2x ... 3.33". Then one row per charge. Expects validated input.
 */
export function toReceiptText(receipt: ReceiptJSON): string {
  const lines: string[] = [];
  const row = (quantity: number, name: string, unitC: number) => {
    // A name starting with a number would be read as a quantity, so those rows always say "1x".
    const prefix = quantity > 1 || /^\d/.test(name) ? `${quantity}x ` : '';
    lines.push(`${prefix}${name} ${money(unitC)}`);
  };

  for (const item of receipt.items) {
    const addons = item.addons ?? [];
    const name = clean([item.name, ...addons.map((a) => a.name)].join(' + '));
    const totalC =
      (toCents(item.lineTotal) ?? 0) +
      addons.reduce((sum, a) => sum + (toCents(a.lineTotal) ?? 0), 0);
    const base = Math.floor(totalC / item.quantity);
    const extra = totalC - base * item.quantity;
    if (extra > 0) row(extra, name, base + 1);
    if (item.quantity - extra > 0) row(item.quantity - extra, name, base);
  }

  for (const charge of receipt.charges ?? []) {
    const cents = toCents(charge.amount) ?? 0;
    if (cents === 0) continue;
    const label = clean(charge.name ?? '') || charge.kind[0].toUpperCase() + charge.kind.slice(1);
    row(1, label, charge.kind === 'discount' ? -Math.abs(cents) : cents);
  }
  return lines.join('\n');
}
