// Import preview (PLAN.md section 10). previewImport() is pure: it never writes anything.
// It dedupes against what is already stored, runs the balance-chain and continuity checks,
// and returns everything the person needs to decide. Writing is store.js's job.

import { BROKEN, UNCHECKED, checkChain, describeIssue, orient, rowChecks } from './chain.js';
import { formatINR } from './money.js';
import { formatDate } from './dates.js';

export const LEDGER = 'ledger';

// With a running balance the key is (date, amount, balance): robust to the same transaction
// being worded or truncated differently on two statements, and two identical ₹50 payments stay
// distinct because their balances differ. Without a balance (credit cards) the description
// has to be part of the key.
function rowKey(date, amountPaise, balancePaise, description) {
  if (balancePaise !== null && balancePaise !== undefined) return `${date}|${amountPaise}|${balancePaise}`;
  return `${date}|${amountPaise}|d:${String(description ?? '').trim().toLowerCase()}`;
}
const keyOf = (r) => rowKey(r.date, r.amountPaise, r.balancePaise, r.description);

/** The balance the next imported row must continue from: last stored row, else the opening balance. */
export function chainStart(account, storedRows) {
  if (storedRows.length) return storedRows[storedRows.length - 1].balancePaise ?? null;
  return account.openingBalancePaise ?? null;
}

/**
 * @param account     { id, type, openingBalancePaise }
 * @param storedRows  this account's stored transactions, oldest import first
 * @param statement   { source, role, transactions, openingBalancePaise, closingBalancePaise, warnings }
 */
export function previewImport({ account, storedRows, statement, fileName = null }) {
  const preview = {
    accountId: account.id, source: statement.source, fileName,
    newRows: [], duplicateRows: [], chain: null, checks: [],
    issues: [], warnings: [...(statement.warnings ?? [])],
  };
  const finish = () => { preview.ok = preview.issues.length === 0; return preview; };

  if (account.type === 'memo') { preview.issues.push('The Memo account has no statements to import.'); return finish(); }
  if (statement.role !== LEDGER) {
    preview.issues.push(`${statement.source} is a UPI app history. Those payments also appear on the bank statement, ` +
      'so importing it as an account would count them twice. It is not imported until the matching step exists.');
    return finish();
  }

  const rows = orient(statement.transactions);
  if (!rows.length) { preview.issues.push('No transactions were found in this statement.'); return finish(); }

  // 1. Dedupe against what is already stored (overlapping or re-uploaded statements).
  const remaining = new Map();
  for (const r of storedRows) {
    const k = rowKey(r.date, r.amountPaise, r.balancePaise, r.description);
    remaining.set(k, (remaining.get(k) ?? 0) + 1);
  }
  for (const row of rows) {
    const k = keyOf(row);
    if ((remaining.get(k) ?? 0) > 0) { remaining.set(k, remaining.get(k) - 1); preview.duplicateRows.push(row); }
    else preview.newRows.push(row);
  }
  if (!preview.newRows.length) {
    preview.warnings.push('Nothing new: every row in this statement is already imported.');
    return finish();
  }

  // 2. Oldest first. A new row dated before the last imported date means this file belongs
  //    earlier in the sequence; importing it now would break the chain.
  if (storedRows.length) {
    const lastDate = storedRows.reduce((m, r) => (r.date > m ? r.date : m), '');
    const older = preview.newRows.filter((t) => t.date < lastDate);
    if (older.length) {
      preview.issues.push(`${older.length} row(s) are dated before your last imported transaction (${formatDate(lastDate)}) ` +
        "and aren't already imported. Import statements oldest first.");
      return finish();
    }
  }

  // 3. Balance chain: inside the batch, and continuity from the stored checkpoint.
  const start = chainStart(account, storedRows);
  const startLabel = storedRows.length ? 'last imported balance' : 'account opening balance';
  const chain = checkChain(preview.newRows, start);
  preview.chain = chain;
  if (chain.status !== UNCHECKED) preview.checks = rowChecks(preview.newRows, start);

  if (chain.status === UNCHECKED) {
    preview.warnings.push('No running balance in this statement: duplicates are matched on date, amount and ' +
      "description, and missing rows can't be detected.");
  } else if (chain.status === BROKEN) {
    for (const issue of chain.issues) {
      const isContinuity = issue.index === 0 && start !== null;
      preview.issues.push(isContinuity
        ? `${describeIssue(issue, true)} (Compared with the ${startLabel}: ${formatINR(start)}.)`
        : describeIssue(issue, false));
    }
  }

  // 4. Reconciliation against balances the parser could read from the statement itself.
  if (chain.status !== UNCHECKED) {
    if (statement.closingBalancePaise != null && chain.closingPaise != null && statement.closingBalancePaise !== chain.closingPaise) {
      preview.issues.push(`Closing balance mismatch: the statement says ${formatINR(statement.closingBalancePaise)} ` +
        `but the imported rows end at ${formatINR(chain.closingPaise)}.`);
    }
    if (statement.openingBalancePaise != null && chain.openingPaise != null && !storedRows.length
        && statement.openingBalancePaise !== chain.openingPaise) {
      preview.issues.push(`Opening balance mismatch: the statement says ${formatINR(statement.openingBalancePaise)} ` +
        `but the rows imply ${formatINR(chain.openingPaise)}.`);
    }
  }
  if (start === null && chain.status !== UNCHECKED && !storedRows.length) {
    preview.warnings.push('No opening balance is set on this account, so the first row was taken as the starting point. ' +
      'Set one to also catch a gap before the first statement.');
  }
  return finish();
}
