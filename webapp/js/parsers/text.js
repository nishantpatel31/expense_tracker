// Small text helpers shared by the bank parsers (ported from the original parser module).

export const cleanString = (v) => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return !s || ['nan', 'nat', 'none'].includes(s.toLowerCase()) ? null : s;
};

export const normalizeHeader = (v) => String(v ?? '').trim().toLowerCase().replace(/_/g, ' ').split(/\s+/).filter(Boolean).join(' ');

/** Split a layout line into cells on runs of 2+ spaces (how a table row looks as text). */
export const splitCells = (line) => line.trim().split(/\s{2,}/).map((t) => t.trim()).filter(Boolean);

// Whole-word matching. (The original used substring matching, so "pos" matched "deposit"
// and "ift" matched "gift".)
const MODES = [['upi', 'upi'], ['neft', 'neft'], ['rtgs', 'rtgs'], ['imps', 'imps'], ['ift', 'ift'], ['atm', 'atm'],
  ['cash', 'cash'], ['pos', 'card'], ['debit card', 'card'], ['credit card', 'card'], ['cheque', 'cheque'], ['chq', 'cheque']];

export function inferPaymentMode(text) {
  const n = normalizeHeader(text);
  if (!n) return 'bank';
  for (const [word, mode] of MODES) if (new RegExp(`\\b${word}\\b`).test(n)) return mode;
  return 'bank';
}

function timeOf(t) {
  if (!t) return null;
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(t);
  return m ? `${m[1].padStart(2, '0')}:${m[2]}:${m[3] ?? '00'}` : null;
}

/** time / payment mode / counterparty from a bank narration, e.g. "UPI/412345/10:30:45/DR/swiggy@ybl". */
export function narrationMetadata(narration) {
  const text = cleanString(narration) ?? '';
  if (!text) return {};
  const tail = text.toLowerCase().slice(Math.max(text.toLowerCase().indexOf('upi/'), 0));
  const m = tail.startsWith('upi/') && /^upi\/\d+\/(\d{1,2}:\d{2}(?::\d{2})?)\/(.+)$/.exec(tail);
  if (m) {
    const parts = m[2].split('/');
    return { time: timeOf(m[1]), paymentMode: 'upi', reference: parts.length > 1 ? parts.slice(1).join('/') : m[2] };
  }
  return { paymentMode: inferPaymentMode(text) };
}

/** An amount as printed in a statement column: needs a decimal part ("1,200.00"), so a bare
 *  number such as a cheque or row number is not mistaken for money. */
export const looksLikeAmount = (t) => /^\(?-?[\d,]+\.\d{1,2}\)?(\s?(cr|dr))?$/i.test(t.trim());
