import { describe, expect, test } from 'vitest';
import { burritoA, burritoB, oddCents } from './__fixtures__/receipt-json';
import { parseReceipt } from './parser';
import type { ReceiptJSON } from './receiptJson';
import { reconcileReceipt } from './receiptReconcile';
import { toReceiptText } from './receiptText';

const run = (json: ReceiptJSON) => reconcileReceipt(json, parseReceipt(toReceiptText(json)));

describe('reconcileReceipt', () => {
  test('receipt B reconciles to the printed subtotal and total ($35.49)', () => {
    expect(run(burritoB.json)).toEqual({
      status: 'match',
      mismatches: [],
      printedSubtotalC: 3450,
      printedTotalC: 3549,
    });
  });

  test('receipt A matches its printed subtotal, and has no printed total to check', () => {
    const r = run(burritoA.json);
    expect(r.status).toBe('match');
    expect(r.printedTotalC).toBeNull();
    expect(r.printedSubtotalC).toBe(7850);
  });

  test('the odd-cents fixture reconciles', () => {
    expect(run(oddCents.json).status).toBe('match');
  });

  test('no printed totals means unchecked, never a false match', () => {
    const json: ReceiptJSON = { ...burritoB.json, printed: {} };
    expect(run(json)).toEqual({
      status: 'unchecked',
      mismatches: [],
      printedSubtotalC: null,
      printedTotalC: null,
    });
  });

  test('a misread item price is reported against the printed subtotal and total', () => {
    const json = structuredClone(burritoB.json);
    json.items[1].lineTotal = '8.50'; // really 7.50
    const r = run(json);
    expect(r.status).toBe('mismatch');
    expect(r.mismatches.map((m) => [m.kind, m.diffC])).toEqual([
      ['printed-total', 100],
      ['printed-subtotal', 100],
    ]);
    expect(r.mismatches[0].message).toBe(
      'The text adds up to $36.49 but the receipt total is $35.49 (over by $1.00).',
    );
    expect(r.mismatches[1].message).toContain(
      'The items add up to $35.50 but the receipt subtotal is $34.50 (over by $1.00)',
    );
  });

  test('a misread charge is pinned on the charges, not the items', () => {
    const json = structuredClone(burritoB.json);
    json.charges[1].amount = '4.45'; // tip really 3.45
    const r = run(json);
    expect(r.mismatches.map((m) => m.kind)).toEqual(['printed-total', 'printed-arithmetic']);
    expect(r.mismatches[1].message).toContain('Check the charges.');
    expect(r.mismatches[1].diffC).toBe(100);
  });

  test('a short total reads "under"', () => {
    const json = structuredClone(burritoB.json);
    json.items[1].lineTotal = '6.50';
    expect(run(json).mismatches[0].message).toContain('under by $1.00');
  });

  test('text that does not parse is a mismatch with a clear message', () => {
    const bad = reconcileReceipt(burritoB.json, parseReceipt('this is not a receipt'));
    expect(bad.status).toBe('mismatch');
    expect(bad.mismatches[0]).toMatchObject({
      kind: 'parse-errors',
      expectedC: null,
      actualC: null,
    });
    expect(bad.mismatches[0].message).toBe(
      "The proposed text has 1 line(s) the parser can't read (first: line 1).",
    );
  });

  test('an empty parse still fails cleanly', () => {
    const empty = { source: '', items: [], errors: [], subtotalC: null };
    expect(reconcileReceipt(burritoB.json, empty).mismatches[0].message).toBe(
      "The proposed text can't be read.",
    );
  });

  test('a parse that disagrees with the converted JSON is flagged', () => {
    const wrong = parseReceipt(`${toReceiptText(burritoB.json)}\nExtra 1.00`);
    const r = reconcileReceipt(burritoB.json, wrong);
    expect(r.mismatches.map((m) => m.kind)).toEqual(['converted-total', 'printed-total']);
  });
});
