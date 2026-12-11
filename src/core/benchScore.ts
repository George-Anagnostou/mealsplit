// Scoring for the formatter benchmark (docs/plans/PHASE2.md, section 3.5). Pure: it compares what a
// model produced with the answer George expects, and summarizes many results. No I/O, no clock.
import { parseReceipt } from './parser';
import { type ReceiptJSON, validateReceiptJson } from './receiptJson';
import { reconcileReceipt } from './receiptReconcile';
import { toReceiptText } from './receiptText';

/** A model's answer: the receipt text it wrote, or the JSON it returned (as an object or a string). */
export type Candidate = string | ReceiptJSON | unknown;

export interface ScoreInput {
  actual: Candidate;
  /** The answer key: hand-formatted receipt text, or a ReceiptJSON. */
  expected: string | ReceiptJSON;
}

export interface FormatScore {
  /** JSON answers only: did it pass `validateReceiptJson`? Null for text answers. */
  schemaValid: boolean | null;
  schemaErrors: string[];
  /** The answer, as text, parsed with no errors. */
  parseValid: boolean;
  /** Both totals are known and equal. This is the headline number. */
  totalExact: boolean;
  actualTotalC: number | null;
  expectedTotalC: number | null;
  /** Rows the answer produced vs rows expected. */
  actualLines: number;
  expectedLines: number;
  lineCountMatch: boolean;
  /** Fraction (0-1) of expected rows whose amount (quantity x unit) has a matching answer row. */
  amountMatch: number;
  /** Fraction (0-1) of expected rows matched on both amount and name (case and punctuation ignored). */
  rowExact: number;
  /** JSON answers only: the receipt's own printed totals agree (true), disagree (false), or are absent (null). */
  reconcilePass: boolean | null;
}

const key = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Fraction of `want` entries that can be paired with a distinct `have` entry. Order is ignored. */
function matchRate(want: string[], have: string[]): number {
  if (!want.length) return have.length ? 0 : 1;
  const pool = new Map<string, number>();
  for (const k of have) pool.set(k, (pool.get(k) ?? 0) + 1);
  let hit = 0;
  for (const k of want) {
    const n = pool.get(k) ?? 0;
    if (n > 0) {
      hit++;
      pool.set(k, n - 1);
    }
  }
  return hit / want.length;
}

function toText(candidate: Candidate): {
  text: string;
  json: ReceiptJSON | null;
  schemaValid: boolean | null;
  schemaErrors: string[];
} {
  if (typeof candidate === 'string') {
    const trimmed = candidate.trim();
    if (trimmed.startsWith('{')) {
      try {
        return toText(JSON.parse(trimmed));
      } catch {
        return { text: candidate, json: null, schemaValid: null, schemaErrors: [] };
      }
    }
    return { text: candidate, json: null, schemaValid: null, schemaErrors: [] };
  }
  const checked = validateReceiptJson(candidate);
  return checked.ok
    ? {
        text: toReceiptText(checked.value),
        json: checked.value,
        schemaValid: true,
        schemaErrors: [],
      }
    : { text: '', json: null, schemaValid: false, schemaErrors: checked.errors };
}

/** Score one answer against its key. Never throws, whatever the model returned. */
export function scoreFormatting({ actual, expected }: ScoreInput): FormatScore {
  const got = toText(actual);
  const want = typeof expected === 'string' ? expected : toReceiptText(expected);
  const actualParsed = parseReceipt(got.text);
  const expectedParsed = parseReceipt(want);
  const parseValid = got.schemaValid !== false && !actualParsed.errors.length;

  const rowsOf = (p: ReturnType<typeof parseReceipt>) => (p.errors.length ? [] : p.items);
  const actualRows = rowsOf(actualParsed);
  const expectedRows = rowsOf(expectedParsed);

  const reconcile = got.json ? reconcileReceipt(got.json, actualParsed) : null;
  const totalExact =
    parseValid &&
    actualParsed.subtotalC !== null &&
    expectedParsed.subtotalC !== null &&
    actualParsed.subtotalC === expectedParsed.subtotalC;

  return {
    schemaValid: got.schemaValid,
    schemaErrors: got.schemaErrors,
    parseValid,
    totalExact,
    actualTotalC: parseValid ? actualParsed.subtotalC : null,
    expectedTotalC: expectedParsed.subtotalC,
    actualLines: actualRows.length,
    expectedLines: expectedRows.length,
    lineCountMatch: parseValid && actualRows.length === expectedRows.length,
    amountMatch: matchRate(
      expectedRows.map((r) => String(r.cents)),
      actualRows.map((r) => String(r.cents)),
    ),
    rowExact: matchRate(
      expectedRows.map((r) => `${r.cents}|${key(r.name)}`),
      actualRows.map((r) => `${r.cents}|${key(r.name)}`),
    ),
    reconcilePass:
      reconcile && reconcile.status !== 'unchecked' ? reconcile.status === 'match' : null,
  };
}

export interface ScoreSummary {
  count: number;
  /** All rates are fractions from 0 to 1 over `count` answers (or over those that have the field). */
  schemaValidRate: number | null;
  parseValidRate: number;
  totalExactRate: number;
  lineCountMatchRate: number;
  amountMatch: number;
  rowExact: number;
  reconcilePassRate: number | null;
}

const mean = (values: number[]): number =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
const rate = (flags: boolean[]): number => mean(flags.map((f) => (f ? 1 : 0)));

/** Roll many scores up into one row of a results table. An empty list gives all zeros. */
export function summarizeScores(scores: FormatScore[]): ScoreSummary {
  const schema = scores.flatMap((s) => (s.schemaValid === null ? [] : [s.schemaValid]));
  const recon = scores.flatMap((s) => (s.reconcilePass === null ? [] : [s.reconcilePass]));
  return {
    count: scores.length,
    schemaValidRate: schema.length ? rate(schema) : null,
    parseValidRate: rate(scores.map((s) => s.parseValid)),
    totalExactRate: rate(scores.map((s) => s.totalExact)),
    lineCountMatchRate: rate(scores.map((s) => s.lineCountMatch)),
    amountMatch: mean(scores.map((s) => s.amountMatch)),
    rowExact: mean(scores.map((s) => s.rowExact)),
    reconcilePassRate: recon.length ? rate(recon) : null,
  };
}

/** Nearest-rank percentile (p from 0 to 100) of a list of seconds. NaN for an empty list. */
export function percentile(values: number[], p: number): number {
  if (!values.length) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((Math.min(100, Math.max(0, p)) / 100) * sorted.length);
  return sorted[Math.max(0, rank - 1)];
}

export interface LatencySummary {
  count: number;
  p50: number;
  p95: number;
  max: number;
}

export function summarizeLatencies(seconds: number[]): LatencySummary {
  return {
    count: seconds.length,
    p50: percentile(seconds, 50),
    p95: percentile(seconds, 95),
    max: seconds.length ? Math.max(...seconds) : Number.NaN,
  };
}
