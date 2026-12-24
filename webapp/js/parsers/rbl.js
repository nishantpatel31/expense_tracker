// RBL Bank account statement (PDF). Header: Date | Narration | Chq/Ref | Withdrawals | Deposits | Balance.
//
// Fixes over the original: (1) when only ONE amount is printed the original assumed a deposit,
// so every debit became a credit; now credit/debit comes from the balance trend. (2) A cheque
// number with no decimals is no longer mistaken for the withdrawal amount.

import { parseDate } from '../dates.js';
import { parseAmountPaise } from '../money.js';
import { ParsingError } from './errors.js';
import { resolveDirections } from './direction.js';
import { cleanString, inferPaymentMode, looksLikeAmount, narrationMetadata, normalizeHeader, splitCells } from './text.js';

const DATE_RE = /^\d{1,2}-\d{1,2}-\d{2,4}$/;
const REF_RE = /^[A-Za-z0-9/\-_.]{4,}$/;

export function isHeader(line) {
  const n = normalizeHeader(line);
  return n.includes('date') && /narration|particulars|description/.test(n) && /withdrawal|debit|dr/.test(n)
    && /deposit|credit|cr/.test(n) && n.includes('balance');
}
export const isTableEnd = (line) => { const n = normalizeHeader(line); return n === 'total' || n.startsWith('total '); };

export function isNonTransaction(line) {
  const n = normalizeHeader(line);
  if (!n) return true;
  if (n.includes('date') && n.includes('narration') && n.includes('withdrawals') && n.includes('deposits') && n.includes('balance')) return true;
  return ['statement of account', 'account statement', 'customer id', 'account number', 'branch', 'page ', 'generated on',
    'computer-generated statement', 'this is computer-generated statement', 'opening balance', 'closing balance', 'total ',
    'for any queries', 'customer care', 'call us', 'email us', 'registered office', 'ifsc', 'micr', 'swift', 'gstin',
    'website', 'www.', 'rbl bank', 'account summary', 'statement period'].some((s) => n.includes(s));
}

export function trimNarration(value) {
  let t = cleanString(value) ?? '';
  for (const marker of [/\bTotal\b/i, /\bAccount Summary\b/i, /\bStatement Summary\b/i, /\bPage\s+\d+\b/i, /\bFor any queries\b/i, /\bCustomer Care\b/i]) {
    t = t.split(marker)[0];
  }
  return t.replace(/\s+/g, ' ').replace(/^[\s\-:|]+|[\s\-:|]+$/g, '');
}

export function parseRow(line) {
  const tokens = splitCells(line);
  if (!tokens.length || !DATE_RE.test(tokens[0])) return null;
  const date = parseDate(tokens[0]);
  if (!date) return null;
  const body = tokens.slice(1);
  const tail = [];
  while (body.length && looksLikeAmount(body[body.length - 1])) tail.unshift(body.pop());
  if (tail.length < 2) return null;
  const balancePaise = parseAmountPaise(tail[tail.length - 1]);
  let direction;
  let magnitudePaise;
  if (tail.length >= 3) {                                    // both columns printed: one is usually 0.00
    const withdrawal = parseAmountPaise(tail[tail.length - 3]) ?? 0;
    const deposit = parseAmountPaise(tail[tail.length - 2]) ?? 0;
    if (deposit > 0) { direction = 'credit'; magnitudePaise = deposit; }
    else if (withdrawal > 0) { direction = 'debit'; magnitudePaise = withdrawal; }
    else return null;
  } else {                                                   // one amount, direction from the balance trend
    magnitudePaise = Math.abs(parseAmountPaise(tail[0]));
  }
  let reference = null;
  let narrationTokens = body;
  if (body.length >= 2 && REF_RE.test(body[body.length - 1])) { reference = body[body.length - 1]; narrationTokens = body.slice(0, -1); }
  const description = trimNarration(narrationTokens.join(' ')) || reference || '';
  return { date, magnitudePaise, direction, balancePaise, description, reference };
}

export function tableLines(allLines) {
  const lines = [];
  let inTable = false;
  for (const raw of allLines) {
    const line = cleanString(raw);
    if (!line) continue;
    if (isHeader(line)) { inTable = true; continue; }
    if (!inTable) continue;
    if (isTableEnd(line)) { inTable = false; continue; }
    if (isNonTransaction(line)) continue;
    lines.push(line);
  }
  return lines;
}

function isContinuation(line) {
  const t = cleanString(line);
  if (!t || isNonTransaction(t) || isHeader(t) || parseRow(t)) return false;
  const n = normalizeHeader(t);
  if (/^(from|to|period|address|mobile|phone) /.test(n)) return false;
  if (t.includes(':') && t.length > 20) return false;
  return !/https?:\/\/|www\./i.test(t);
}

export function parseRblLines(allLines, { startBalancePaise = null } = {}) {
  const records = [];
  let current = null;
  for (const raw of tableLines(allLines)) {
    const line = raw.trim();
    const row = parseRow(line);
    if (row) { if (current) records.push(current); current = row; continue; }
    if (current && isContinuation(line)) current.description = trimNarration(`${current.description} ${cleanString(line)}`);
  }
  if (current) records.push(current);
  if (!records.length) throw new ParsingError('Could not extract any transactions from the RBL PDF statement.');
  const { rows, warnings } = resolveDirections(records, startBalancePaise);
  return {
    source: 'RBL', role: 'ledger', warnings, openingBalancePaise: null, closingBalancePaise: null,
    transactions: rows.map((r) => {
      const meta = narrationMetadata(r.description);
      return { date: r.date, amountPaise: r.amountPaise, balancePaise: r.balancePaise, description: r.description,
               time: meta.time ?? null, reference: cleanString(r.reference) ?? meta.reference ?? null,
               paymentMode: meta.paymentMode ?? inferPaymentMode(r.description), vendorName: null };
    }),
  };
}
