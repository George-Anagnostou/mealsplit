// Test-only helpers: load the synthetic receipt fixtures. Not imported by app code.
import burritoAExpected from './burrito-a.expected.txt?raw';
import burritoAJson from './burrito-a.json?raw';
import burritoARaw from './burrito-a.raw.txt?raw';
import burritoBExpected from './burrito-b.expected.txt?raw';
import burritoBJson from './burrito-b.json?raw';
import burritoBRaw from './burrito-b.raw.txt?raw';
import oddCentsJson from './odd-cents.json?raw';
import { type ReceiptJSON, validateReceiptJson } from '../../receiptJson';

function load(raw: string): ReceiptJSON {
  const checked = validateReceiptJson(JSON.parse(raw));
  if (!checked.ok) throw new Error(`Bad fixture: ${checked.errors.join('; ')}`);
  return checked.value;
}

export const burritoA = {
  raw: burritoARaw,
  json: load(burritoAJson),
  expected: burritoAExpected.trim(),
  /** 78.50 items + 6.34 tax + 7.85 tip - 5.00 discount */
  totalC: 8769,
  itemsC: 7850,
};
export const burritoB = {
  raw: burritoBRaw,
  json: load(burritoBJson),
  expected: burritoBExpected.trim(),
  totalC: 3549,
  itemsC: 3450,
};
export const oddCents = { json: load(oddCentsJson), itemsC: 999, totalC: 1198 };
