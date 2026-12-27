import { expect, test } from 'vitest';
import { parseReceipt } from './parser';
import { type ReceiptJSON, toReceiptText, validateReceiptJson } from './receiptJson';

const burrito: ReceiptJSON = {
  items: [
    {
      name: 'Burrito',
      quantity: 2,
      lineTotal: '15.00',
      addons: [
        { name: 'Sausage', lineTotal: '6.00' },
        { name: 'Avocado', lineTotal: '4.00' },
      ],
    },
    { name: '4 Bacon Strips', quantity: 1, lineTotal: '3.00' },
  ],
  charges: [
    { kind: 'tax', name: 'Sales Tax', amount: '2.10' },
    { kind: 'discount', amount: '5.00' },
  ],
  printed: { total: '25.10' },
};

test('a well-formed receipt is accepted', () => {
  expect(validateReceiptJson(burrito)).toEqual({ ok: true, value: burrito });
});

test('problems are reported with their location', () => {
  const bad = {
    items: [{ name: '', quantity: 0, lineTotal: '$12' }],
    charges: [{ kind: 'tax', amount: '-1.00' }],
  };
  expect(validateReceiptJson(bad)).toEqual({
    ok: false,
    errors: [
      'items[0].name must be a non-empty string',
      'items[0].quantity must be a whole number, 1 or more',
      'items[0].lineTotal must be a decimal string like "12.50"',
      'charges[0].amount cannot be negative',
    ],
  });
  expect(validateReceiptJson('nope').ok).toBe(false);
  expect(validateReceiptJson({ items: [] }).ok).toBe(false);
});

test('toReceiptText writes parser lines that add up to the printed total', () => {
  const text = toReceiptText(burrito);
  expect(text).toBe(
    [
      '2x Burrito + Sausage + Avocado 12.50',
      '1x 4 Bacon Strips 3.00',
      'Sales Tax 2.10',
      'Discount -5.00',
    ].join('\n'),
  );
  const parsed = parseReceipt(text);
  expect(parsed.errors).toEqual([]);
  expect(parsed.subtotalC).toBe(2510);
});

test('odd cents are split so the rows still add up exactly', () => {
  const text = toReceiptText({ items: [{ name: 'Tacos', quantity: 3, lineTotal: '10.00' }] });
  expect(text).toBe('Tacos 3.34\n2x Tacos 3.33');
  expect(parseReceipt(text).subtotalC).toBe(1000);
});
