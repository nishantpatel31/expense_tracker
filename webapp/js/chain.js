// Balance chain check (PLAN.md section 10).
//
// A statement prints the balance after every row, so each row can be verified:
//     previous balance + signed amount === this row's balance
// A row that fails means a transaction is missing (the difference is its amount), or rows
// were duplicated or reordered. Two genuine ₹50 chai payments pass, because their running
// balances differ.

import { formatINR } from './money.js';
import { formatDate } from './dates.js';

export const OK = 'ok';
export const BROKEN = 'broken';
export const UNCHECKED = 'unchecked'; // statement has no running balance (credit cards, UPI apps)

/** Oldest first. Some banks print newest first; a fully descending list is reversed. */
export function orient(rows) {
  const dates = rows.map((r) => r.date);
  const asc = [...dates].sort();
  if (dates.every((d, i) => d === asc[i])) return [...rows];
  const desc = [...asc].reverse();
  if (dates.every((d, i) => d === desc[i])) return [...rows].reverse();
  return [...rows];
}

/**
 * Verify the running balance row by row. `startBalancePaise` is the balance the first row
 * must continue from (stored closing balance, or the account's opening balance). Without it
 * the first row's implied opening balance is used and only later rows are checked.
 * After a failed row the check re-syncs to the statement's own balance, so one missing
 * transaction gives one issue, not a cascade.
 */
export function checkChain(rows, startBalancePaise = null) {
  if (!rows.length) return { status: OK, issues: [], openingPaise: startBalancePaise, closingPaise: startBalancePaise };
  if (rows.some((r) => r.balancePaise === null || r.balancePaise === undefined)) {
    return { status: UNCHECKED, issues: [], openingPaise: null, closingPaise: null };
  }
  const first = rows[0];
  const implied = first.balancePaise - first.amountPaise;
  let previous = startBalancePaise ?? implied;
  const issues = [];
  rows.forEach((row, index) => {
    const expected = previous + row.amountPaise;
    if (expected !== row.balancePaise) {
      issues.push({ index, date: row.date, expectedPaise: expected, actualPaise: row.balancePaise,
                    differencePaise: row.balancePaise - expected, description: row.description });
    }
    previous = row.balancePaise;
  });
  return {
    status: issues.length ? BROKEN : OK,
    issues,
    openingPaise: startBalancePaise ?? implied,
    closingPaise: rows[rows.length - 1].balancePaise,
  };
}

/** Per-row expected vs statement balance, for the preview table. Same re-sync rule as checkChain. */
export function rowChecks(rows, startBalancePaise = null) {
  if (!rows.length) return [];
  let previous = startBalancePaise;
  if (previous === null && rows[0].balancePaise !== null && rows[0].balancePaise !== undefined) {
    previous = rows[0].balancePaise - rows[0].amountPaise;
  }
  return rows.map((row) => {
    const expected = previous === null ? null : previous + row.amountPaise;
    if (row.balancePaise === null || row.balancePaise === undefined) {
      previous = expected;
      return { expectedPaise: expected, actualPaise: null, matches: null };
    }
    previous = row.balancePaise;
    return { expectedPaise: expected, actualPaise: row.balancePaise, matches: expected !== null && expected === row.balancePaise };
  });
}

/** Readable text for one failed row. `isContinuity`: the first row, compared with a stored balance. */
export function describeIssue(issue, isContinuity) {
  const diff = issue.differencePaise;
  const direction = diff > 0 ? 'more' : 'less';
  const amount = formatINR(Math.abs(diff));
  if (isContinuity) {
    return `Gap before ${formatDate(issue.date)}: this statement doesn't continue from the last imported balance. ` +
      `It has ${amount} ${direction} than the rows explain, so transactions between the last import and this file may be missing.`;
  }
  return `Row ${issue.index + 1} (${formatDate(issue.date)}): balance doesn't add up. ` +
    `The statement shows ${amount} ${direction} than the rows explain, so a transaction of about ${amount} may be missing here.`;
}
