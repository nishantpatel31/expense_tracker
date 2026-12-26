// Filtering, ordering and counting for the Transactions list and the review queue. Pure: it takes the
// rows store.ledgerRows() returns and never touches storage.

export const stateOf = (row) => (row.lines.length === 0 ? 'needs' : row.reviewed ? 'reviewed' : 'marked');

/** The review queue: anything not yet checked (unmarked, or marked but not reviewed). */
export const needsAttention = (row) => stateOf(row) !== 'reviewed';

export const isOther = (row) => row.lines.some((l) => l.category === 'Other');

export function filterLedger(rows, { accountId = '', status = 'all', search = '', from = '', to = '' } = {}) {
  const needle = String(search).trim().toLowerCase();
  return rows.filter((r) => {
    if (accountId !== '' && r.accountId !== Number(accountId)) return false;
    if (status === 'attention' ? !needsAttention(r) : status !== 'all' && stateOf(r) !== status) return false;
    if (from && r.date < from) return false;
    if (to && r.date > to) return false;
    if (needle) {
      const haystack = [r.description, r.reference, r.accountName, ...r.lines.map((l) => l.category ?? '')].join(' ').toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });
}

/** 'date' newest first (the default list); 'amount' largest movement first (the review queue). */
export function sortLedger(rows, order = 'date') {
  const out = [...rows];
  if (order === 'amount') out.sort((a, b) => Math.abs(b.amountPaise) - Math.abs(a.amountPaise) || b.id - a.id);
  else out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));
  return out;
}

export function countStates(rows) {
  const c = { all: rows.length, needs: 0, marked: 0, reviewed: 0, attention: 0, other: 0 };
  for (const r of rows) {
    c[stateOf(r)] += 1;
    if (needsAttention(r)) c.attention += 1;
    if (isOther(r)) c.other += 1;
  }
  return c;
}
