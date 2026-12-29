import { cleanVenmo } from './links';
import { type ParseError, parseReceipt } from './parser';

export const FORMAT_PROMPT = `Return only plain text, one row per charge or credit:
[quantity] item name unit-price | Me, Sam
Use whole quantities like 2x, unit prices with two decimals, and negative prices for credits. For names starting with a number, prefix 1x. Include tax, tip, fees and discounts as separate dollar rows. Omit printed subtotals, totals and payment lines. Check the sum against the receipt.
After | list exactly who shares that row equally, using Me for me and the exact saved names I provide. List everyone explicitly on shared rows. If you don't know the assignments, omit the | and names on every row. Never guess. No headings, bullets or code fences.`;

type Contact = { id: string; name: string; venmo: string };
const key = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** Resolve explicit recipients only. Never create a contact or use a substring match. */
export function parseAssigned(source: string, contacts: Contact[]) {
  const errors: ParseError[] = [];
  const assignments: string[][] = [];
  const lines = source.split(/\r\n?|\n/).map((text, i) => {
    if (!text.trim()) return '';
    const [row, names, ...extra] = text.split('|');
    const fail = (message: string) => errors.push({ line: i + 1, text, message });
    if (!row.trim() || !names?.trim() || extra.length) {
      fail('Use one list per row, for example: Fries 5 | Me, Sam');
      return row;
    }
    const ids = new Set<string>();
    for (const token of names.split(',')) {
      const name = key(token);
      const matches = contacts.filter((p) =>
        name.startsWith('@')
          ? name.length > 1 && `@${cleanVenmo(p.venmo).toLowerCase()}` === name
          : name && key(p.name) === name,
      );
      const id = name === 'me' ? 'me' : matches.length === 1 ? matches[0].id : null;
      if (!id || ids.has(id)) {
        fail(`Check “${token.trim()}”. Use Me, a unique saved name or @Venmo handle once per row.`);
        break;
      }
      ids.add(id);
    }
    assignments.push([...ids]);
    return row;
  });
  const parsed = parseReceipt(lines.join('\n'));
  parsed.source = source;
  for (const error of errors) {
    if (!parsed.errors.some((e) => e.line === error.line)) parsed.errors.push(error);
  }
  if (parsed.errors.length) parsed.subtotalC = null;
  return { parsed, assignments };
}
