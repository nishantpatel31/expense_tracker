import test from 'node:test';
import assert from 'node:assert/strict';
import { filterLedger, sortLedger, countStates, stateOf, needsAttention } from '../js/ledger.js';

const row = (id, date, amountPaise, description, lines = [], reviewed = false, accountId = 1) =>
  ({ id, date, amountPaise, description, reference: null, accountId, accountName: accountId === 1 ? 'Kotak' : 'RBL', lines, reviewed });
const marked = (category = 'Food') => [{ flow: 'Expense', category, reviewed: false }];
const rows = [
  row(1, '2026-04-01', -45000, 'SWIGGY ORDER'),
  row(2, '2026-04-02', 5000000, 'SALARY ACME', [{ flow: 'Income', category: 'Salary' }], true),
  row(3, '2026-04-03', -300000, 'DMART', marked('Groceries')),
  row(4, '2026-04-03', -9900, 'RANDOM SHOP', marked('Other')),
  row(5, '2026-03-15', -2000, 'CHAI', [], false, 2),
];

test('state: unmarked, marked, reviewed', () => {
  assert.deepEqual(rows.map(stateOf), ['needs', 'reviewed', 'marked', 'marked', 'needs']);
  assert.deepEqual(rows.map(needsAttention), [true, false, true, true, true]);
});

test('filters combine: account, status, text, date range', () => {
  assert.deepEqual(filterLedger(rows, { accountId: '2' }).map((r) => r.id), [5]);
  assert.deepEqual(filterLedger(rows, { status: 'needs' }).map((r) => r.id), [1, 5]);
  assert.deepEqual(filterLedger(rows, { status: 'attention' }).map((r) => r.id), [1, 3, 4, 5]);
  assert.deepEqual(filterLedger(rows, { status: 'reviewed' }).map((r) => r.id), [2]);
  assert.deepEqual(filterLedger(rows, { search: ' dmart ' }).map((r) => r.id), [3]);
  assert.deepEqual(filterLedger(rows, { search: 'groceries' }).map((r) => r.id), [3]);       // matches the category too
  assert.deepEqual(filterLedger(rows, { search: 'kotak', status: 'needs' }).map((r) => r.id), [1]);
  assert.deepEqual(filterLedger(rows, { from: '2026-04-02', to: '2026-04-02' }).map((r) => r.id), [2]);
  assert.deepEqual(filterLedger(rows, {}).length, 5);
});

test('ordering: newest first by default, largest movement first for the review queue', () => {
  assert.deepEqual(sortLedger(rows).map((r) => r.id), [4, 3, 2, 1, 5]);
  assert.deepEqual(sortLedger(rows, 'amount').map((r) => r.id), [2, 3, 1, 4, 5]);
  assert.deepEqual(rows.map((r) => r.id), [1, 2, 3, 4, 5]);                                // the input is not reordered
});

test('counts include how many are filed under Other', () => {
  assert.deepEqual(countStates(rows), { all: 5, needs: 2, marked: 2, reviewed: 1, attention: 4, other: 1 });
});
