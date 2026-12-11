import { describe, expect, test } from 'vitest';
import { burritoA, burritoB, oddCents } from './__fixtures__/receipt-json';
import { parseReceipt } from './parser';
import { type ReceiptJSON, validateReceiptJson } from './receiptJson';
import {
  chargeC,
  chargesTotalC,
  expectedTotalC,
  formatRow,
  itemLabel,
  itemsTotalC,
  itemTotalC,
  toReceiptRows,
  toReceiptText,
  unitRows,
} from './receiptText';

const one = (
  item: Partial<ReceiptJSON['items'][number]>,
  charges: ReceiptJSON['charges'] = [],
): ReceiptJSON => ({
  items: [{ name: 'Item', quantity: 1, lineTotal: '1.00', addons: [], ...item }],
  charges,
  printed: {},
});

describe('unitRows', () => {
  test.each([
    [1250, 1, [{ quantity: 1, unitC: 1250 }]],
    [2500, 2, [{ quantity: 2, unitC: 1250 }]],
    [
      1000,
      3,
      [
        { quantity: 1, unitC: 334 },
        { quantity: 2, unitC: 333 },
      ],
    ],
    [
      1001,
      3,
      [
        { quantity: 2, unitC: 334 },
        { quantity: 1, unitC: 333 },
      ],
    ],
    [
      1,
      4,
      [
        { quantity: 1, unitC: 1 },
        { quantity: 3, unitC: 0 },
      ],
    ],
    [
      -1001,
      2,
      [
        { quantity: 1, unitC: -500 },
        { quantity: 1, unitC: -501 },
      ],
    ],
    [0, 5, [{ quantity: 5, unitC: 0 }]],
  ])('%i cents over %i', (total, quantity, expected) => {
    expect(unitRows(total, quantity)).toEqual(expected);
  });

  test('always sums exactly, for many totals and quantities', () => {
    for (let total = -250; total <= 250; total++) {
      for (const quantity of [1, 2, 3, 4, 7, 12]) {
        const rows = unitRows(total, quantity);
        expect(rows.reduce((s, r) => s + r.quantity * r.unitC, 0)).toBe(total);
        expect(rows.reduce((s, r) => s + r.quantity, 0)).toBe(quantity);
        const prices = rows.map((r) => r.unitC);
        expect(Math.max(...prices) - Math.min(...prices)).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('the burrito receipts', () => {
  test('receipt A: add-ons folded in, line totals become unit prices', () => {
    expect(toReceiptText(burritoA.json)).toBe(burritoA.expected);
  });

  test('receipt B', () => {
    expect(toReceiptText(burritoB.json)).toBe(burritoB.expected);
  });

  test.each([
    ['A', burritoA],
    ['B', burritoB],
  ])('receipt %s round-trips through the parser to the exact total', (_name, receipt) => {
    const parsed = parseReceipt(toReceiptText(receipt.json));
    expect(parsed.errors).toEqual([]);
    expect(parsed.subtotalC).toBe(receipt.totalC);
    expect(expectedTotalC(receipt.json)).toBe(receipt.totalC);
    expect(itemsTotalC(receipt.json)).toBe(receipt.itemsC);
  });

  test('receipt A parses to the expected rows', () => {
    const parsed = parseReceipt(toReceiptText(burritoA.json));
    expect(parsed.items.map((i) => [i.quantity, i.unitC])).toEqual([
      [2, 1250],
      [2, 1050],
      [1, 1050],
      [1, 950],
      [1, 1250],
      [1, 634],
      [1, 785],
      [1, -500],
    ]);
  });

  test('subtotal and total lines are never emitted', () => {
    const text = toReceiptText(burritoB.json);
    expect(text).not.toMatch(/subtotal|^total/im);
    expect(text).not.toContain('35.49');
  });
});

describe('odd cents', () => {
  test('are split across rows so the sum is exact', () => {
    const json = one({ name: 'Pizza', quantity: 3, lineTotal: '10.00' });
    expect(toReceiptText(json)).toBe('Pizza 3.34\n2x Pizza 3.33');
    expect(parseReceipt(toReceiptText(json)).subtotalC).toBe(1000);
  });

  test('the fixture with a negative odd split and a fee', () => {
    const text = toReceiptText(oddCents.json);
    expect(text).toBe('Pizza 3.34\n2x Pizza 3.33\n3x Soda 0.00\nSoda -0.01\nFee 1.99');
    const parsed = parseReceipt(text);
    expect(parsed.errors).toEqual([]);
    expect(parsed.subtotalC).toBe(oddCents.totalC);
  });

  test('is deterministic: the same input always gives the same text', () => {
    expect(toReceiptText(oddCents.json)).toBe(toReceiptText(structuredClone(oddCents.json)));
  });
});

describe('row formatting', () => {
  test('a name that starts with a number gets an explicit 1x so it is not read as a quantity', () => {
    const json = one({ name: '7 Up', lineTotal: '2.50' });
    expect(toReceiptText(json)).toBe('1x 7 Up 2.50');
    expect(parseReceipt('1x 7 Up 2.50').items[0]).toMatchObject({
      name: '7 Up',
      quantity: 1,
      unitC: 250,
    });
    const item = parseReceipt(toReceiptText(json)).items[0];
    expect(item.name).toBe('7 Up');
  });

  test('a leading sign before a digit is protected the same way, a bare dash is not', () => {
    expect(toReceiptText(one({ name: '+1 shot', lineTotal: '1.00' }))).toBe('1x +1 shot 1.00');
    expect(toReceiptText(one({ name: '-2 off', lineTotal: '1.00' }))).toBe('1x -2 off 1.00');
    expect(toReceiptText(one({ name: '-Special', lineTotal: '1.00' }))).toBe('-Special 1.00');
    expect(parseReceipt('1x +1 shot 1.00').items[0].name).toBe('+1 shot');
  });

  test('a name that ends in a number is not confused with the price', () => {
    const json = one({ name: 'Combo 5', lineTotal: '12.00' });
    const parsed = parseReceipt(toReceiptText(json));
    expect(parsed.items[0]).toMatchObject({ name: 'Combo 5', unitC: 1200 });
  });

  test('names are cleaned of newlines and extra spaces', () => {
    const json = one({
      name: 'Fried\n  Rice',
      lineTotal: '9.00',
      addons: [{ name: ' Egg\t', lineTotal: '1.00' }],
    });
    expect(toReceiptText(json)).toBe('Fried Rice + Egg 10.00');
  });

  test('formatRow shows a quantity only when needed', () => {
    expect(formatRow({ kind: 'item', quantity: 1, name: 'Tea', unitC: 300 })).toBe('Tea 3.00');
    expect(formatRow({ kind: 'item', quantity: 3, name: 'Tea', unitC: 300 })).toBe('3x Tea 3.00');
    expect(formatRow({ kind: 'discount', quantity: 1, name: 'Promo', unitC: -250 })).toBe(
      'Promo -2.50',
    );
  });
});

describe('charges', () => {
  test('tax, tip, fee and discount are ordinary rows, with a default label when unnamed', () => {
    const json = one({}, [
      { kind: 'tax', amount: '0.08' },
      { kind: 'tip', amount: '0.20' },
      { kind: 'fee', amount: '0.50' },
      { kind: 'discount', amount: '0.30' },
    ]);
    expect(toReceiptText(json)).toBe('Item 1.00\nTax 0.08\nTip 0.20\nFee 0.50\nDiscount -0.30');
    expect(parseReceipt(toReceiptText(json)).subtotalC).toBe(100 + 8 + 20 + 50 - 30);
  });

  test('a discount is negative whichever sign it arrives with', () => {
    expect(chargeC({ kind: 'discount', amount: '5.00' })).toBe(-500);
    expect(chargeC({ kind: 'discount', amount: '-5.00' })).toBe(-500);
    expect(chargeC({ kind: 'tip', amount: '5.00' })).toBe(500);
  });

  test('zero-amount charges are left out', () => {
    const json = one({}, [
      { kind: 'tip', amount: '0.00' },
      { kind: 'tax', amount: '0.10' },
    ]);
    expect(toReceiptText(json)).toBe('Item 1.00\nTax 0.10');
    expect(chargesTotalC(json)).toBe(10);
  });

  test('a blank label falls back to the default', () => {
    expect(toReceiptRows(one({}, [{ kind: 'fee', name: '  ', amount: '1.00' }]))[1].name).toBe(
      'Fee',
    );
  });
});

describe('totals helpers', () => {
  test('itemLabel and itemTotalC fold add-ons', () => {
    const item = burritoA.json.items[2];
    expect(itemLabel(item)).toBe(
      'Grilled Chipotle Breakfast Burrito + Sausage + No Egg, Sub Potato',
    );
    expect(itemTotalC(item)).toBe(1050);
  });

  test('unvalidated amounts are refused loudly instead of guessed', () => {
    const bad = one({ lineTotal: '$5.00' });
    expect(() => toReceiptText(bad)).toThrow(RangeError);
  });
});

test('property: any valid receipt round-trips through the parser to the exact total', () => {
  let seed = 20261211;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const money = (maxC: number, allowNegative = false) => {
    const c = Math.floor(rnd() * maxC) * (allowNegative && rnd() < 0.2 ? -1 : 1);
    return `${c < 0 ? '-' : ''}${Math.floor(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, '0')}`;
  };
  const names = [
    'Burger',
    '7 Up',
    'Pad Thai',
    '2x Cola',
    'Fries 2',
    '-Special',
    'Crème brûlée',
    'A + B',
    '$5 off',
  ];
  for (let n = 0; n < 500; n++) {
    const input = {
      items: Array.from({ length: 1 + Math.floor(rnd() * 5) }, () => ({
        name: names[Math.floor(rnd() * names.length)],
        quantity: 1 + Math.floor(rnd() * 6),
        lineTotal: money(9000, true),
        addons: Array.from({ length: Math.floor(rnd() * 3) }, () => ({
          name: names[Math.floor(rnd() * names.length)],
          lineTotal: money(500, true),
        })),
      })),
      charges: [
        { kind: 'tax', amount: money(900) },
        { kind: 'tip', name: names[Math.floor(rnd() * names.length)], amount: money(2000) },
        { kind: 'discount', amount: money(1000, true) },
      ],
    };
    const checked = validateReceiptJson(input);
    if (!checked.ok) throw new Error(checked.errors.join('; '));
    const parsed = parseReceipt(toReceiptText(checked.value));
    expect(parsed.errors).toEqual([]);
    expect(parsed.subtotalC).toBe(expectedTotalC(checked.value));
  }
});
