// Header-based CSV statements (Bank of Baroda's CSV export and most other banks' CSVs).
// Finds the header row wherever it is (banks print account details above it), maps columns by
// name, and reads every row after it that starts with a date.

import { parseDate } from '../dates.js';
import { parseAmountPaise } from '../money.js';
import { ParsingError } from './errors.js';
import { resolveDirections } from './direction.js';
import { cleanString, inferPaymentMode, narrationMetadata, normalizeHeader } from './text.js';

const ALIASES = {
  date: ['transaction date', 'tran date', 'date', 'txn date', 'posted date'],
  description: ['narration', 'description', 'particulars', 'transaction remarks', 'remarks', 'vendor', 'merchant', 'paid to'],
  reference: ['chq.no.', 'chq no', 'cheque no', 'ref no', 'reference', 'utr', 'rrn', 'transaction id'],
  withdrawal: ['withdrawal(dr)', 'withdrawal', 'withdrawals', 'debit', 'debit amount', 'dr amount', 'withdrawal amt.'],
  deposit: ['deposit(cr)', 'deposit', 'deposits', 'credit', 'credit amount', 'cr amount', 'deposit amt.'],
  amount: ['amount', 'transaction amount', 'txn amount'],
  direction: ['dr/cr', 'direction', 'type', 'transaction type', 'debit/credit'],
  balance: ['balance(inr)', 'balance', 'running balance', 'closing balance', 'available balance'],
};

/** Minimal RFC 4180 parser: quoted fields, doubled quotes, commas/newlines inside quotes. */
export function parseCsvText(text, delimiter = ',') {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i += 1; } else quoted = false; }
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === delimiter) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

function detectDelimiter(text) {
  const sample = text.split(/\r?\n/).filter(Boolean).slice(0, 8).join('\n');
  const counts = [',', ';', '\t'].map((d) => [d, sample.split(d).length]);
  return counts.sort((a, b) => b[1] - a[1])[0][0];
}

export function decodeText(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(u8); }
  catch { text = new TextDecoder('windows-1252').decode(u8); }
  return text.replace(/^\uFEFF/, '');
}

function columnMap(headerRow) {
  const normalized = headerRow.map(normalizeHeader);
  const map = {};
  for (const [key, aliases] of Object.entries(ALIASES)) {
    for (const alias of aliases) {
      const index = normalized.indexOf(alias);
      if (index >= 0) { map[key] = index; break; }
    }
  }
  return map;
}

export function parseCsvStatement(text, source) {
  const rows = parseCsvText(text, detectDelimiter(text));
  let headerAt = -1;
  let cols = {};
  for (let i = 0; i < rows.length; i += 1) {
    const m = columnMap(rows[i]);
    if (m.date !== undefined && (m.withdrawal !== undefined || m.deposit !== undefined || m.amount !== undefined)) { headerAt = i; cols = m; break; }
  }
  if (headerAt < 0) {
    throw new ParsingError('Could not find the column headings in this CSV. It needs a date column and an amount, ' +
      'or withdrawal and deposit, column.');
  }

  const split = cols.withdrawal !== undefined || cols.deposit !== undefined;
  if (!split && cols.direction === undefined && cols.balance === undefined) {
    throw new ParsingError("This CSV has a single amount column and nothing to tell debits from credits. It needs Withdrawal and " +
      'Deposit columns, a Dr/Cr column, or a balance column.');
  }

  const records = [];
  for (const row of rows.slice(headerAt + 1)) {
    const date = parseDate(row[cols.date]);
    if (!date) continue;                                               // footers, blank rows, wrapped text
    const get = (key) => (cols[key] === undefined ? null : cleanString(row[cols[key]]));
    const description = (get('description') ?? '').replace(/\s+/g, ' ');
    const balancePaise = get('balance') === null ? null : parseAmountPaise(get('balance'));
    let magnitudePaise = null;
    let direction;
    if (split) {
      const w = parseAmountPaise(get('withdrawal')) ?? 0;
      const d = parseAmountPaise(get('deposit')) ?? 0;
      if (d > 0) { direction = 'credit'; magnitudePaise = d; } else if (w > 0) { direction = 'debit'; magnitudePaise = w; }
    } else {
      const raw = parseAmountPaise(get('amount'));
      if (raw !== null) {
        magnitudePaise = Math.abs(raw);
        const hint = (get('direction') ?? '').toLowerCase();
        if (/withdraw|debit|\bdr\b/.test(hint)) direction = 'debit';
        else if (/deposit|credit|\bcr\b/.test(hint)) direction = 'credit';
      }
    }
    if (!magnitudePaise) continue;
    const meta = narrationMetadata(description);
    records.push({ date, magnitudePaise, direction, balancePaise, description, reference: get('reference') ?? meta.reference ?? null,
                   time: meta.time ?? null, paymentMode: meta.paymentMode ?? inferPaymentMode(description), vendorName: null });
  }
  if (!records.length) throw new ParsingError('No transactions were found in this CSV.');
  return { source, records };
}

export function parseCsvBytes(bytes, source, { startBalancePaise = null } = {}) {
  const { records } = parseCsvStatement(decodeText(bytes), source);
  const { rows, warnings } = resolveDirections(records, startBalancePaise);
  return { source, role: 'ledger', warnings, openingBalancePaise: null, closingBalancePaise: null, transactions: rows };
}
