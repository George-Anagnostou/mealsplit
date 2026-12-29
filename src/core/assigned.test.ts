import { expect, test } from 'vitest';
import { parseAssigned } from './assigned';

const contacts = [
  { id: 's', name: 'Sam Lee', venmo: 'sam-1' },
  { id: 'a', name: 'Alex', venmo: '' },
];
test('names and handles resolve to saved IDs without changing the original text', () => {
  const text = '2x Taco 3 | Me, sam  Lee\r\n\nCredit -1 | @SAM-1';
  const { parsed, assignments } = parseAssigned(text, contacts);
  expect(parsed).toMatchObject({ source: text, subtotalC: 500, errors: [] });
  expect(assignments).toEqual([['me', 's'], ['s']]);
});
test('never guess who should receive a request', () => {
  for (const line of [
    'tea 3',
    'tea 3 |',
    'tea 3 | Sam',
    'tea 3 | Alex, Alex',
    'tea 3 | Me | Alex',
    'tea 3 | @',
    'tea 3 | Me,',
    'bad | Sam',
    ' | Alex',
  ]) {
    const { parsed } = parseAssigned(`Coffee 5 | Me\n${line}`, contacts);
    expect(parsed.errors.map((e) => e.line)).toEqual([2]);
    expect(parsed.subtotalC).toBeNull();
  }
  expect(parseAssigned('tea 3 | Alex', [...contacts, ...contacts]).parsed.errors).toHaveLength(1);
});
