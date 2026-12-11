// The structured shape a receipt formatter (a model, today) proposes. No DOM, no deps.
// It is transcription only: amounts are decimal strings exactly as printed, and every cent of
// arithmetic happens in `toReceiptText`. Nothing here is trusted until `validateReceiptJson` accepts it.

export interface ReceiptAddon {
  name: string;
  /** Decimal string for this add-on's whole line, e.g. "6.00". May be "0.00" or negative. */
  lineTotal: string;
}

export interface ReceiptItem {
  name: string;
  /** Whole number, 1 or more. */
  quantity: number;
  /** The whole line as printed (price x quantity), before add-ons, e.g. "15.00". */
  lineTotal: string;
  addons: ReceiptAddon[];
}

export type ChargeKind = 'tax' | 'tip' | 'fee' | 'discount';
export const CHARGE_KINDS: readonly ChargeKind[] = ['tax', 'tip', 'fee', 'discount'];

export interface ReceiptCharge {
  kind: ChargeKind;
  /** The label as printed. Optional: a default per kind is used when it is missing or blank. */
  name?: string;
  /** Decimal string. Tax, tip and fees are 0 or more. A discount may be given with either sign. */
  amount: string;
}

export interface ReceiptJSON {
  items: ReceiptItem[];
  charges: ReceiptCharge[];
  /** Totals printed on the receipt, used only to check the result. */
  printed: { subtotal?: string; total?: string };
  /** Anything the formatter could not place. Shown to the user, never parsed. */
  notes?: string[];
}

export type ValidationResult = { ok: true; value: ReceiptJSON } | { ok: false; errors: string[] };

export const LIMITS = {
  items: 200,
  addons: 20,
  charges: 20,
  notes: 20,
  nameLength: 120,
  noteLength: 300,
  quantity: 999,
  /** Dollars. Keeps every sum of cents a safe integer. */
  maxCents: 100_000_000,
} as const;

const AMOUNT = /^-?\d{1,9}(?:\.\d{1,2})?$/;

/** "12.5" -> 1250. Null for anything that is not a plain decimal (no "$", commas, or spaces). */
export function amountToCents(amount: unknown): number | null {
  if (typeof amount !== 'string' || !AMOUNT.test(amount)) return null;
  const negative = amount.startsWith('-');
  const [whole, fraction = ''] = amount.replace('-', '').split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (cents > LIMITS.maxCents) return null;
  return cents === 0 ? 0 : negative ? -cents : cents;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Collapse whitespace and control characters so a name can never break a receipt line. */
export function tidyName(name: string): string {
  let out = '';
  for (const ch of name) {
    const c = ch.codePointAt(0) ?? 0;
    out += c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029 ? ' ' : ch;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/**
 * Strict check of untrusted JSON (a model's answer). Unknown keys, wrong types, bad amounts and
 * out-of-range values are all errors, each reported with its path. Never throws.
 */
export function validateReceiptJson(input: unknown): ValidationResult {
  const errors: string[] = [];
  const err = (path: string, message: string) => errors.push(`${path}: ${message}`);

  const onlyKeys = (path: string, obj: Record<string, unknown>, allowed: readonly string[]) => {
    for (const key of Object.keys(obj))
      if (!allowed.includes(key)) err(path, `unknown key "${key}"`);
  };
  const text = (path: string, v: unknown, required: boolean): string | undefined => {
    if (v === undefined && !required) return undefined;
    if (typeof v !== 'string') return void err(path, 'must be a string');
    const tidy = tidyName(v);
    if (required && !tidy) return void err(path, 'must not be empty');
    if (tidy.length > LIMITS.nameLength)
      return void err(path, `is longer than ${LIMITS.nameLength}`);
    return tidy;
  };
  const amount = (path: string, v: unknown): string | undefined => {
    if (amountToCents(v) === null) {
      return void err(path, 'must be a plain decimal like "12.50" (at most two decimals)');
    }
    return v as string;
  };
  const list = (path: string, v: unknown, max: number): unknown[] => {
    if (!Array.isArray(v)) {
      err(path, 'must be an array');
      return [];
    }
    if (v.length > max) err(path, `has more than ${max} entries`);
    return v.slice(0, max);
  };

  if (!isRecord(input)) return { ok: false, errors: ['receipt: must be an object'] };
  onlyKeys('receipt', input, ['items', 'charges', 'printed', 'notes']);

  const items: ReceiptItem[] = [];
  for (const [i, raw] of list('items', input.items, LIMITS.items).entries()) {
    const path = `items[${i}]`;
    if (!isRecord(raw)) {
      err(path, 'must be an object');
      continue;
    }
    onlyKeys(path, raw, ['name', 'quantity', 'lineTotal', 'addons']);
    const name = text(`${path}.name`, raw.name, true);
    const q = raw.quantity;
    if (!Number.isInteger(q) || (q as number) < 1 || (q as number) > LIMITS.quantity) {
      err(`${path}.quantity`, `must be a whole number from 1 to ${LIMITS.quantity}`);
    }
    const lineTotal = amount(`${path}.lineTotal`, raw.lineTotal);
    const addons: ReceiptAddon[] = [];
    for (const [j, a] of list(`${path}.addons`, raw.addons ?? [], LIMITS.addons).entries()) {
      const ap = `${path}.addons[${j}]`;
      if (!isRecord(a)) {
        err(ap, 'must be an object');
        continue;
      }
      onlyKeys(ap, a, ['name', 'lineTotal']);
      const aName = text(`${ap}.name`, a.name, true);
      const aTotal = amount(`${ap}.lineTotal`, a.lineTotal);
      if (aName !== undefined && aTotal !== undefined)
        addons.push({ name: aName, lineTotal: aTotal });
    }
    if (name !== undefined && lineTotal !== undefined && Number.isInteger(q)) {
      items.push({ name, quantity: q as number, lineTotal, addons });
    }
  }

  const charges: ReceiptCharge[] = [];
  for (const [i, raw] of list('charges', input.charges ?? [], LIMITS.charges).entries()) {
    const path = `charges[${i}]`;
    if (!isRecord(raw)) {
      err(path, 'must be an object');
      continue;
    }
    onlyKeys(path, raw, ['kind', 'name', 'amount']);
    const kind = raw.kind;
    if (!CHARGE_KINDS.includes(kind as ChargeKind)) {
      err(`${path}.kind`, `must be one of ${CHARGE_KINDS.join(', ')}`);
    }
    const name = text(`${path}.name`, raw.name, false);
    const value = amount(`${path}.amount`, raw.amount);
    if (value !== undefined && kind !== 'discount' && (amountToCents(value) ?? 0) < 0) {
      err(`${path}.amount`, `${String(kind)} cannot be negative`);
    }
    if (CHARGE_KINDS.includes(kind as ChargeKind) && value !== undefined) {
      charges.push({ kind: kind as ChargeKind, ...(name ? { name } : {}), amount: value });
    }
  }

  const printed: ReceiptJSON['printed'] = {};
  if (input.printed !== undefined) {
    if (!isRecord(input.printed)) err('printed', 'must be an object');
    else {
      onlyKeys('printed', input.printed, ['subtotal', 'total']);
      for (const key of ['subtotal', 'total'] as const) {
        const v = input.printed[key];
        if (v === undefined) continue;
        const ok = amount(`printed.${key}`, v);
        if (ok !== undefined) printed[key] = ok;
      }
    }
  }

  let notes: string[] | undefined;
  if (input.notes !== undefined) {
    notes = [];
    for (const [i, n] of list('notes', input.notes, LIMITS.notes).entries()) {
      if (typeof n !== 'string') {
        err(`notes[${i}]`, 'must be a string');
        continue;
      }
      notes?.push(tidyName(n).slice(0, LIMITS.noteLength));
    }
  }

  // Bound the grand total, so downstream sums of cents stay exact.
  if (!errors.length) {
    let magnitude = 0;
    for (const item of items) {
      magnitude += Math.abs(amountToCents(item.lineTotal) ?? 0);
      for (const a of item.addons) magnitude += Math.abs(amountToCents(a.lineTotal) ?? 0);
    }
    for (const c of charges) magnitude += Math.abs(amountToCents(c.amount) ?? 0);
    if (magnitude > LIMITS.maxCents) err('receipt', 'amounts add up to more than this app handles');
  }
  if (!items.length && !errors.length) err('items', 'must have at least one item');

  return errors.length
    ? { ok: false, errors }
    : { ok: true, value: { items, charges, printed, ...(notes ? { notes } : {}) } };
}
