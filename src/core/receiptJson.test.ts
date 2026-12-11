import { describe, expect, test } from 'vitest';
import {
  amountToCents,
  LIMITS,
  type ReceiptJSON,
  tidyName,
  validateReceiptJson,
} from './receiptJson';

const valid = (): ReceiptJSON => ({
  items: [{ name: 'Burger', quantity: 2, lineTotal: '20.00', addons: [] }],
  charges: [{ kind: 'tax', amount: '1.60' }],
  printed: { subtotal: '20.00', total: '21.60' },
});

const errorsOf = (input: unknown): string[] => {
  const r = validateReceiptJson(input);
  if (r.ok) throw new Error('expected the input to be rejected');
  return r.errors;
};

describe('amountToCents', () => {
  test.each([
    ['0', 0],
    ['0.00', 0],
    ['-0.00', 0],
    ['5', 500],
    ['5.5', 550],
    ['12.50', 1250],
    ['-5.00', -500],
    ['-0.05', -5],
    ['1000000.00', 100_000_000],
  ])('%s is %i cents', (text, cents) => {
    expect(amountToCents(text)).toBe(cents);
  });

  test.each([
    '',
    '$5.00',
    '5.001',
    '1,000.00',
    ' 5',
    '5 ',
    '.5',
    '5.',
    '+5',
    'abc',
    '1e3',
    '1000000.01',
  ])('rejects %j', (text) => {
    expect(amountToCents(text)).toBeNull();
  });

  test.each([5, null, undefined, {}, ['5']])('rejects the non-string %j', (value) => {
    expect(amountToCents(value)).toBeNull();
  });
});

test('tidyName collapses whitespace and control characters', () => {
  expect(tidyName('  Fried \n Rice\t\u0000x\u2028y  ')).toBe('Fried Rice x y');
});

describe('validateReceiptJson accepts', () => {
  test('a complete receipt', () => {
    expect(validateReceiptJson(valid())).toEqual({ ok: true, value: valid() });
  });

  test('add-ons, a nameless charge, a negative add-on, and notes', () => {
    const input = {
      items: [
        {
          name: ' Burrito ',
          quantity: 1,
          lineTotal: '7.50',
          addons: [
            { name: 'No Egg, Sub Potato', lineTotal: '0.00' },
            { name: 'Coupon', lineTotal: '-1.00' },
          ],
        },
      ],
      charges: [{ kind: 'discount', amount: '5.00' }],
      printed: {},
      notes: ['  smudged\nline  '],
    };
    const r = validateReceiptJson(input);
    expect(r).toEqual({
      ok: true,
      value: {
        items: [
          {
            name: 'Burrito',
            quantity: 1,
            lineTotal: '7.50',
            addons: [
              { name: 'No Egg, Sub Potato', lineTotal: '0.00' },
              { name: 'Coupon', lineTotal: '-1.00' },
            ],
          },
        ],
        charges: [{ kind: 'discount', amount: '5.00' }],
        printed: {},
        notes: ['smudged line'],
      },
    });
  });

  test('missing charges, addons and printed default to empty', () => {
    const r = validateReceiptJson({ items: [{ name: 'Tea', quantity: 1, lineTotal: '3' }] });
    expect(r).toEqual({
      ok: true,
      value: {
        items: [{ name: 'Tea', quantity: 1, lineTotal: '3', addons: [] }],
        charges: [],
        printed: {},
      },
    });
  });
});

describe('validateReceiptJson rejects', () => {
  test.each([null, undefined, 5, 'text', []])('the non-object %j', (input) => {
    expect(errorsOf(input)).toEqual(['receipt: must be an object']);
  });

  test('unknown keys at every level', () => {
    const input = {
      ...valid(),
      extra: 1,
      items: [
        {
          name: 'A',
          quantity: 1,
          lineTotal: '1',
          addons: [{ name: 'b', lineTotal: '0', x: 1 }],
          y: 2,
        },
      ],
      charges: [{ kind: 'tip', amount: '1', z: 3 }],
      printed: { subtotal: '1', grand: '2' },
    };
    expect(errorsOf(input)).toEqual([
      'receipt: unknown key "extra"',
      'items[0]: unknown key "y"',
      'items[0].addons[0]: unknown key "x"',
      'charges[0]: unknown key "z"',
      'printed: unknown key "grand"',
    ]);
  });

  test('no items', () => {
    expect(errorsOf({ items: [] })).toEqual(['items: must have at least one item']);
    expect(errorsOf({})).toContain('items: must be an array');
  });

  test.each([0, -1, 1.5, '2', null, 1000])('quantity %j', (quantity) => {
    const input = { items: [{ name: 'A', quantity, lineTotal: '1', addons: [] }] };
    expect(errorsOf(input)).toEqual([
      `items[0].quantity: must be a whole number from 1 to ${LIMITS.quantity}`,
    ]);
  });

  test.each(['$5.00', '5.123', 5, null, ''])('item amount %j', (lineTotal) => {
    const input = { items: [{ name: 'A', quantity: 1, lineTotal, addons: [] }] };
    expect(errorsOf(input)[0]).toMatch(/^items\[0\]\.lineTotal: must be a plain decimal/);
  });

  test('blank, non-string and over-long names', () => {
    const long = 'x'.repeat(LIMITS.nameLength + 1);
    const input = {
      items: [
        { name: '   ', quantity: 1, lineTotal: '1', addons: [] },
        { name: 7, quantity: 1, lineTotal: '1', addons: [] },
        { name: long, quantity: 1, lineTotal: '1', addons: [{ name: '', lineTotal: '0' }] },
      ],
      charges: [{ kind: 'tax', name: 5, amount: '1' }],
    };
    expect(errorsOf(input)).toEqual([
      'items[0].name: must not be empty',
      'items[1].name: must be a string',
      `items[2].name: is longer than ${LIMITS.nameLength}`,
      'items[2].addons[0].name: must not be empty',
      'charges[0].name: must be a string',
    ]);
  });

  test('wrong container types', () => {
    const input = {
      items: [5, { name: 'A', quantity: 1, lineTotal: '1', addons: [7] }],
      charges: 'none',
      printed: 'x',
      notes: [1],
    };
    expect(errorsOf(input)).toEqual([
      'items[0]: must be an object',
      'items[1].addons[0]: must be an object',
      'charges: must be an array',
      'printed: must be an object',
      'notes[0]: must be a string',
    ]);
    expect(
      errorsOf({ ...valid(), items: [{ name: 'A', quantity: 1, lineTotal: '1', addons: 'x' }] }),
    ).toContain('items[0].addons: must be an array');
    expect(errorsOf({ ...valid(), charges: [3] })).toEqual(['charges[0]: must be an object']);
  });

  test('unknown charge kinds, and a negative tax, tip or fee', () => {
    const input = {
      ...valid(),
      charges: [
        { kind: 'service', amount: '1' },
        { kind: 'tax', amount: '-1.00' },
        { kind: 'tip', amount: '-1.00' },
        { kind: 'fee', amount: '-1.00' },
      ],
    };
    expect(errorsOf(input)).toEqual([
      'charges[0].kind: must be one of tax, tip, fee, discount',
      'charges[1].amount: tax cannot be negative',
      'charges[2].amount: tip cannot be negative',
      'charges[3].amount: fee cannot be negative',
    ]);
  });

  test('bad printed totals', () => {
    expect(errorsOf({ ...valid(), printed: { subtotal: '$20', total: '1.234' } })).toEqual([
      'printed.subtotal: must be a plain decimal like "12.50" (at most two decimals)',
      'printed.total: must be a plain decimal like "12.50" (at most two decimals)',
    ]);
  });

  test('too many entries', () => {
    const item = { name: 'A', quantity: 1, lineTotal: '1', addons: [] };
    const input = {
      items: Array.from({ length: LIMITS.items + 1 }, () => item),
      charges: Array.from({ length: LIMITS.charges + 1 }, () => ({ kind: 'fee', amount: '0' })),
    };
    expect(errorsOf(input)).toEqual([
      `items: has more than ${LIMITS.items} entries`,
      `charges: has more than ${LIMITS.charges} entries`,
    ]);
  });

  test('amounts that add up beyond what the app can hold', () => {
    const input = {
      items: [
        {
          name: 'A',
          quantity: 1,
          lineTotal: '999999.99',
          addons: [{ name: 'b', lineTotal: '999999.99' }],
        },
        { name: 'B', quantity: 1, lineTotal: '999999.99', addons: [] },
      ],
      charges: [{ kind: 'tax', amount: '999999.99' }],
    };
    expect(errorsOf(input)).toEqual(['receipt: amounts add up to more than this app handles']);
  });

  test('an own __proto__ key from JSON.parse is just an unknown key', () => {
    const input = JSON.parse(
      '{"items":[{"__proto__":{"x":1},"name":"A","quantity":1,"lineTotal":"1"}]}',
    );
    expect(errorsOf(input)).toEqual(['items[0]: unknown key "__proto__"']);
  });
});

test('notes are tidied and capped', () => {
  const r = validateReceiptJson({ ...valid(), notes: ['y'.repeat(LIMITS.noteLength + 50)] });
  expect(r.ok && r.value.notes?.[0].length).toBe(LIMITS.noteLength);
});
