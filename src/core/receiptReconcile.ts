// Does the proposed text add up to what the receipt itself says? Pure, no DOM.
import { fmt } from './money';
import type { ParsedReceipt } from './parser';
import { amountToCents, type ReceiptJSON } from './receiptJson';
import { chargesTotalC, expectedTotalC, itemsTotalC } from './receiptText';

export type MismatchKind =
  | 'parse-errors'
  | 'converted-total'
  | 'printed-subtotal'
  | 'printed-total'
  | 'printed-arithmetic';

export interface Mismatch {
  kind: MismatchKind;
  /** What the receipt (or the converted text) says it should be. Null for parse errors. */
  expectedC: number | null;
  /** What we actually got. */
  actualC: number | null;
  /** actual - expected, in cents. */
  diffC: number;
  /** A sentence fit to show the user. */
  message: string;
}

export interface ReceiptReconciliation {
  /** match: every available check passed. unchecked: the receipt printed no totals to compare with. */
  status: 'match' | 'mismatch' | 'unchecked';
  mismatches: Mismatch[];
  /** The printed total in cents, when there is one (to store as the bill's receipt total). */
  printedTotalC: number | null;
  printedSubtotalC: number | null;
}

const diffText = (diffC: number): string =>
  `${diffC > 0 ? 'over' : 'under'} by ${fmt(Math.abs(diffC))}`;

/**
 * Compare a converted receipt with its parse and with the totals printed on the receipt:
 *  - the parse must have no errors and add up to the JSON's own items plus charges;
 *  - items (with add-ons) must equal the printed subtotal, when there is one;
 *  - everything the parser counted must equal the printed total, when there is one;
 *  - with both printed, subtotal + charges should equal the total (it points at the charges when not).
 * `parsed` is `parseReceipt(toReceiptText(json))`.
 */
export function reconcileReceipt(json: ReceiptJSON, parsed: ParsedReceipt): ReceiptReconciliation {
  const mismatches: Mismatch[] = [];
  const printedSubtotalC =
    json.printed.subtotal === undefined ? null : amountToCents(json.printed.subtotal);
  const printedTotalC = json.printed.total === undefined ? null : amountToCents(json.printed.total);

  const add = (kind: MismatchKind, expectedC: number, actualC: number, label: string) => {
    const diffC = actualC - expectedC;
    if (diffC !== 0) {
      mismatches.push({
        kind,
        expectedC,
        actualC,
        diffC,
        message: label.replace('{diff}', diffText(diffC)),
      });
    }
  };

  if (parsed.errors.length || parsed.subtotalC === null) {
    const first = parsed.errors[0];
    mismatches.push({
      kind: 'parse-errors',
      expectedC: null,
      actualC: null,
      diffC: 0,
      message: first
        ? `The proposed text has ${parsed.errors.length} line(s) the parser can't read (first: line ${first.line}).`
        : "The proposed text can't be read.",
    });
  } else {
    const parsedC = parsed.subtotalC;
    add(
      'converted-total',
      expectedTotalC(json),
      parsedC,
      `The text adds up to ${fmt(parsedC)}, not the ${fmt(expectedTotalC(json))} the items and charges give ({diff}).`,
    );
    if (printedTotalC !== null) {
      add(
        'printed-total',
        printedTotalC,
        parsedC,
        `The text adds up to ${fmt(parsedC)} but the receipt total is ${fmt(printedTotalC)} ({diff}).`,
      );
    }
  }

  if (printedSubtotalC !== null) {
    const itemsC = itemsTotalC(json);
    add(
      'printed-subtotal',
      printedSubtotalC,
      itemsC,
      `The items add up to ${fmt(itemsC)} but the receipt subtotal is ${fmt(printedSubtotalC)} ({diff}). Check the item prices and add-ons.`,
    );
  }
  if (printedSubtotalC !== null && printedTotalC !== null) {
    const fromSubtotalC = printedSubtotalC + chargesTotalC(json);
    add(
      'printed-arithmetic',
      printedTotalC,
      fromSubtotalC,
      `The receipt subtotal ${fmt(printedSubtotalC)} plus its tax, tip, fees and discounts is ${fmt(fromSubtotalC)}, not the printed total ${fmt(printedTotalC)} ({diff}). Check the charges.`,
    );
  }

  const checked = printedSubtotalC !== null || printedTotalC !== null;
  return {
    status: mismatches.length ? 'mismatch' : checked ? 'match' : 'unchecked',
    mismatches,
    printedTotalC,
    printedSubtotalC,
  };
}
