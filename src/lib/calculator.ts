import { evaluate } from 'mathjs';

// Keep e/E in the candidate so the exponent can't silently
// become a separate calculation (e.g. evaluating only "-7*2" in "1e-7*2").
// A comma followed by whitespace separates prose or list items. Keep other
// commas until validation so malformed amounts can't evaluate as a suffix.
const EXPR_TAIL = /((?:[\d.eE\t ()+\-*/^%×÷−]|,(?![ \t]))+)$/;
const NUMBER = /(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/g;

export interface ExpressionMatch {
  expr: string;
  leadingWhitespace: number;
}

export function findExpressionBeforeCursor(text: string, cursor: number): ExpressionMatch | null {
  const before = text.slice(0, cursor);
  const match = before.match(EXPR_TAIL);
  if (!match) return null;

  // Don't absorb the final letters of prose like "Price 2+3".
  const raw = match.index && /[a-z]/i.test(before[match.index - 1])
    ? match[1].replace(/^[eE]+/, '')
    : match[1];
  // Normalize pasted math only for evaluation, leaving the note as written.
  const trimmed = raw.trim().replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-');
  const shape = trimmed.replace(NUMBER, '#');
  // Only complete numbers may contain a decimal point or exponent.
  // A sign inside one is not a binary operator.
  if (/[eE.,]|##/.test(shape) || !shape.includes('#')) return null;
  if (!/[+\-*/^%]/.test(shape) || /^[+-]?#$/.test(shape)) return null;

  const leadingWhitespace = raw.length - raw.trimStart().length;
  return { expr: trimmed.replace(/,/g, ''), leadingWhitespace };
}

export function tryEvaluate(expr: string): string | null {
  try {
    const result = evaluate(expr);
    const n = coerceNumeric(result);
    if (n === null) return null;
    if (typeof n === 'bigint') return n.toString();
    if (!isFinite(n)) return null;
    return formatNumber(n);
  } catch {
    return null;
  }
}

function coerceNumeric(value: unknown): number | bigint | null {
  if (typeof value === 'number' || typeof value === 'bigint') return value;

  // mathjs returns a ResultSet for multi-statement inputs. Take the last entry.
  if (value && typeof value === 'object') {
    const anyVal = value as { entries?: unknown[] };
    if (Array.isArray(anyVal.entries) && anyVal.entries.length > 0) {
      return coerceNumeric(anyVal.entries[anyVal.entries.length - 1]);
    }
    if (Array.isArray(value) && value.length > 0) {
      return coerceNumeric(value[value.length - 1]);
    }
  }
  return null;
}

function formatNumber(n: number): string {
  if (Number.isInteger(n)) return String(n);
  // In the scientific-notation range round significant digits, not decimal places.
  if (Math.abs(n) < 1e-6) return String(Number(n.toPrecision(10)));
  // Scaling by 1e10 can add digits to a clean total like 300000.03.
  return String(Number(n.toFixed(10)));
}
