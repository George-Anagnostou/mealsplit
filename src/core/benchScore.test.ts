import { describe, expect, test } from 'vitest';
import { burritoA, burritoB } from './__fixtures__/receipt-json';
import {
  type FormatScore,
  percentile,
  scoreFormatting,
  summarizeLatencies,
  summarizeScores,
} from './benchScore';

describe('scoreFormatting', () => {
  test('a perfect text answer scores 1 everywhere', () => {
    const s = scoreFormatting({ actual: burritoB.expected, expected: burritoB.expected });
    expect(s).toMatchObject({
      schemaValid: null,
      parseValid: true,
      totalExact: true,
      actualTotalC: 3549,
      expectedTotalC: 3549,
      actualLines: 5,
      expectedLines: 5,
      lineCountMatch: true,
      amountMatch: 1,
      rowExact: 1,
      reconcilePass: null,
    });
  });

  test('a perfect JSON answer scores 1 and reconciles with the printed totals', () => {
    const s = scoreFormatting({ actual: burritoB.json, expected: burritoB.expected });
    expect(s).toMatchObject({
      schemaValid: true,
      totalExact: true,
      rowExact: 1,
      reconcilePass: true,
    });
  });

  test('JSON given as a string (what a model returns) is parsed and scored the same', () => {
    const s = scoreFormatting({ actual: JSON.stringify(burritoA.json), expected: burritoA.json });
    expect(s).toMatchObject({
      schemaValid: true,
      totalExact: true,
      amountMatch: 1,
      reconcilePass: true,
    });
  });

  test('a JSON answer can be checked against a JSON key', () => {
    expect(scoreFormatting({ actual: burritoA.json, expected: burritoA.json }).totalExact).toBe(
      true,
    );
  });

  test('a wrong total but the right row count', () => {
    const json = structuredClone(burritoB.json);
    json.items[1].lineTotal = '8.50';
    const s = scoreFormatting({ actual: json, expected: burritoB.expected });
    expect(s).toMatchObject({
      totalExact: false,
      actualTotalC: 3649,
      lineCountMatch: true,
      reconcilePass: false,
    });
    expect(s.amountMatch).toBeCloseTo(4 / 5);
    expect(s.rowExact).toBeCloseTo(4 / 5);
  });

  test('right amounts, differently worded names: amounts match, exact rows do not', () => {
    const actual =
      '2x Burrito w/ chicken and avocado 12.50\nBurrito w/ avocado 9.50\nSales Tax 2.54\nTip 3.45\n$5 off any purchase -5.00';
    const s = scoreFormatting({ actual, expected: burritoB.expected });
    expect(s.totalExact).toBe(true);
    expect(s.amountMatch).toBe(1);
    expect(s.rowExact).toBeCloseTo(3 / 5);
  });

  test('name matching ignores case and punctuation', () => {
    const s = scoreFormatting({ actual: 'SALES-TAX 2.54', expected: 'Sales Tax 2.54' });
    expect(s.rowExact).toBe(1);
  });

  test('missing and extra lines change the line count', () => {
    const missing = scoreFormatting({ actual: 'Tip 3.45', expected: burritoB.expected });
    expect(missing).toMatchObject({
      lineCountMatch: false,
      actualLines: 1,
      expectedLines: 5,
      totalExact: false,
    });
    expect(missing.amountMatch).toBeCloseTo(1 / 5);

    const extra = scoreFormatting({
      actual: `${burritoB.expected}\nSubtotal 34.50`,
      expected: burritoB.expected,
    });
    expect(extra).toMatchObject({
      lineCountMatch: false,
      actualLines: 6,
      amountMatch: 1,
      totalExact: false,
    });
  });

  test('unparseable text is invalid and scores nothing, without throwing', () => {
    const s = scoreFormatting({
      actual: 'Sure! Here is your receipt:\nBurrito 12.50\nTotal: ??',
      expected: burritoB.expected,
    });
    expect(s).toMatchObject({
      parseValid: false,
      totalExact: false,
      actualTotalC: null,
      actualLines: 0,
      lineCountMatch: false,
      amountMatch: 0,
      rowExact: 0,
    });
  });

  test('JSON that fails the schema is reported with its errors', () => {
    const s = scoreFormatting({ actual: { items: 'nope' }, expected: burritoB.expected });
    expect(s.schemaValid).toBe(false);
    expect(s.schemaErrors).toEqual(['items: must be an array']);
    expect(s).toMatchObject({ parseValid: false, totalExact: false, reconcilePass: null });
  });

  test('a string that looks like JSON but is not is scored as text', () => {
    const s = scoreFormatting({ actual: '{ not json', expected: burritoB.expected });
    expect(s).toMatchObject({ schemaValid: null, parseValid: false });
  });

  test('JSON whose printed subtotal disagrees fails reconciliation but can still total correctly', () => {
    const json = structuredClone(burritoB.json);
    json.printed.subtotal = '40.00';
    const s = scoreFormatting({ actual: json, expected: burritoB.expected });
    expect(s).toMatchObject({ totalExact: true, reconcilePass: false });
  });

  test('JSON with no printed totals has no reconcile verdict', () => {
    const json = { ...burritoB.json, printed: {} };
    expect(scoreFormatting({ actual: json, expected: burritoB.expected }).reconcilePass).toBeNull();
  });

  test('an empty key against an empty answer', () => {
    const s = scoreFormatting({ actual: '', expected: '' });
    expect(s.parseValid).toBe(false); // there is nothing to parse
  });
});

describe('summarizeScores', () => {
  const good = scoreFormatting({ actual: burritoB.json, expected: burritoB.expected });
  const text = scoreFormatting({ actual: burritoB.expected, expected: burritoB.expected });
  const bad = scoreFormatting({ actual: { items: 1 }, expected: burritoB.expected });

  test('rolls up rates, ignoring fields that do not apply', () => {
    const sum = summarizeScores([good, text, bad]);
    expect(sum.count).toBe(3);
    expect(sum.schemaValidRate).toBeCloseTo(1 / 2); // good yes, bad no, text n/a
    expect(sum.parseValidRate).toBeCloseTo(2 / 3);
    expect(sum.totalExactRate).toBeCloseTo(2 / 3);
    expect(sum.lineCountMatchRate).toBeCloseTo(2 / 3);
    expect(sum.amountMatch).toBeCloseTo(2 / 3);
    expect(sum.rowExact).toBeCloseTo(2 / 3);
    expect(sum.reconcilePassRate).toBe(1);
  });

  test('empty and text-only inputs', () => {
    expect(summarizeScores([])).toMatchObject({
      count: 0,
      schemaValidRate: null,
      reconcilePassRate: null,
      parseValidRate: 0,
    });
    expect(summarizeScores([text])).toMatchObject({
      schemaValidRate: null,
      reconcilePassRate: null,
      totalExactRate: 1,
    });
  });

  test('works on hand-built scores', () => {
    const base: FormatScore = { ...good, totalExact: false };
    expect(summarizeScores([base, good]).totalExactRate).toBe(0.5);
  });
});

describe('latency helpers', () => {
  test('nearest-rank percentiles', () => {
    const values = [30, 10, 20, 40, 50];
    expect(percentile(values, 50)).toBe(30);
    expect(percentile(values, 95)).toBe(50);
    expect(percentile(values, 0)).toBe(10);
    expect(percentile(values, 100)).toBe(50);
    expect(percentile(values, 250)).toBe(50);
    expect(percentile([7], 50)).toBe(7);
    expect(percentile([], 50)).toBeNaN();
    expect(values).toEqual([30, 10, 20, 40, 50]); // input is not reordered
  });

  test('summarizeLatencies', () => {
    expect(summarizeLatencies([22, 31, 28, 45])).toEqual({ count: 4, p50: 28, p95: 45, max: 45 });
    const none = summarizeLatencies([]);
    expect(none.count).toBe(0);
    expect(none.p50).toBeNaN();
    expect(none.max).toBeNaN();
  });
});
