// Kotak Mahindra Bank account statement (PDF). Header: # | Date | Description | Chq/Ref No. |
// Withdrawal (Dr.) | Deposit (Cr.) | Balance. The blank amount column vanishes in text, so
// credit/debit comes from the balance trend (see direction.js).

import { parseDate } from '../dates.js';
import { parseAmountPaise } from '../money.js';
import { ParsingError } from './errors.js';
import { resolveDirections } from './direction.js';
import { cleanString, inferPaymentMode, narrationMetadata, normalizeHeader, splitCells } from './text.js';

const DATE_RE = /^\d{1,2}\/\d{1,2}\/\d{2,4}$|^\d{1,2}\s+[A-Za-z]{3}\s+\d{4}$/;
const DIGITS = /^\d+$/;

export function isHeader(line) {
  const n = normalizeHeader(line);
  return n.includes('date') && /description|narration|particulars/.test(n) && /withdrawal|debit|dr\./.test(n)
    && /deposit|credit|cr\./.test(n) && n.includes('balance');
}

export function isTableEnd(line) {
  const n = normalizeHeader(line);
  return n.startsWith('total') || ['closing balance', 'statement summary', 'debit total', 'credit total', 'no of transaction',
    'number of transaction', 'net amount', 'brought forward', 'carry forward', 'transaction count', 'dr total', 'cr total']
    .some((s) => n.includes(s));
}

export function isNonTransaction(line) {
  const n = normalizeHeader(line);
  if (!n) return true;
  return ['kotak mahindra', 'account no', 'branch', 'ifsc', 'customer id', 'page ', 'generated on', 'statement period',
    'opening balance', 'savings account transactions', 'current account transactions', 'for any queries', 'disclaimer',
    'www.', 'authorized signatory', 'cin:', 'registered office', 'transaction summary', 'account information',
    'account statement', 'account details', 'computer generated', 'digitally signed', 'this statement', 'note:',
    'important:', 'terms and', 'grievance'].some((s) => n.includes(s));
}

function openingFromLine(line) {
  if (!normalizeHeader(line).includes('opening balance')) return null;
  const amounts = line.replace(/,/g, '').split(/\s+/).map(parseAmountPaise).filter((v) => v !== null && v > 0);
  return amounts.length ? amounts[amounts.length - 1] : 0;          // all dashes means a zero balance
}

export function parseRow(line) {
  const tokens = splitCells(line);
  if (!tokens.length) return null;
  const start = tokens.length > 1 && DIGITS.test(tokens[0]) ? 1 : 0;      // leading row number
  if (start >= tokens.length || !DATE_RE.test(tokens[start])) return null;
  const date = parseDate(tokens[start]);
  if (!date) return null;
  const body = tokens.slice(start + 1);
  const nums = [];
  while (body.length) {
    const last = body[body.length - 1];
    if (DIGITS.test(last)) break;                                          // a Chq/Ref number, not money
    if (parseAmountPaise(last) === null) break;
    nums.unshift(body.pop());
  }
  if (nums.length < 2) return null;
  const balancePaise = parseAmountPaise(nums[nums.length - 1]);
  const magnitudePaise = Math.abs(parseAmountPaise(nums[nums.length - 2]));
  const reference = body.length && DIGITS.test(body[body.length - 1]) ? body.pop() : null;
  return { date, magnitudePaise, balancePaise, description: body.join(' ').trim(), reference };
}

/** Table lines only, plus the statement's own opening balance when it prints one. */
export function tableLines(allLines) {
  const lines = [];
  let opening = null;
  let inTable = false;
  for (const raw of allLines) {
    const line = cleanString(raw);
    if (!line) continue;
    if (isHeader(line)) { inTable = true; continue; }
    if (!inTable) continue;
    if (isTableEnd(line)) { inTable = false; continue; }
    if (normalizeHeader(line).includes('opening balance')) { if (opening === null) opening = openingFromLine(line); continue; }
    if (isNonTransaction(line)) continue;
    lines.push(line);
  }
  return { lines, opening };
}

export function parseKotakLines(allLines, { startBalancePaise = null } = {}) {
  const { lines, opening } = tableLines(allLines);
  const records = [];
  let current = null;
  for (const raw of lines) {
    const line = raw.trim();
    const row = parseRow(line);
    if (row) { if (current) records.push(current); current = row; continue; }
    if (!current || isNonTransaction(line) || isHeader(line)) continue;
    if (/[A-Za-z]/.test(line)) current.description = `${current.description} ${line}`.trim();   // wrapped narration
  }
  if (current) records.push(current);
  if (!records.length) {
    throw new ParsingError('Could not extract any transactions from the Kotak PDF statement. ' +
      'Make sure the file is a Kotak Bank account statement (PDF).');
  }
  const { rows, warnings } = resolveDirections(records, opening ?? startBalancePaise);
  return {
    source: 'KOTAK', role: 'ledger', warnings,
    openingBalancePaise: opening,                    // only when the statement itself printed one
    closingBalancePaise: null,
    transactions: rows.map((r) => finalize(r)),
  };
}

function finalize(r) {
  const description = (cleanString(r.description) ?? '').replace(/\s+/g, ' ');
  const meta = narrationMetadata(description);
  return {
    date: r.date, amountPaise: r.amountPaise, balancePaise: r.balancePaise, description,
    time: meta.time ?? null, reference: cleanString(r.reference) ?? meta.reference ?? null,
    paymentMode: meta.paymentMode ?? inferPaymentMode(description), vendorName: null,
  };
}
