import test from 'node:test';
import assert from 'node:assert/strict';
import { FLOWS, fieldsFor, flowsFor, categoriesFor, defaultBeneficiary, normalizeLine, validateLine, validateLines, describeMarking } from '../js/marking.js';

const groups = new Map([[1, { id: 1, name: 'Health', exclusive: true }], [2, { id: 2, name: 'Occasion', exclusive: false }]]);
const tags = new Map([[1, { id: 1, groupId: 1 }], [2, { id: 2, groupId: 1 }], [3, { id: 3, groupId: 2 }], [4, { id: 4, groupId: 2 }]]);
const people = new Map([[1, { id: 1, name: 'Unassigned friends' }], [2, { id: 2, name: 'Mom' }]]);
const ctxFor = (amountPaise) => ({ txn: { id: 10, amountPaise }, tagsById: tags, groupsById: groups, peopleById: people });
const DEBIT = ctxFor(-45000);
const CREDIT = ctxFor(5000000);
const line = (extra) => ({ amountPaise: -45000, tagIds: [], ...extra });
const errs = (l, ctx = DEBIT) => validateLine(normalizeLine(l), ctx);

test('the applicability matrix matches PLAN 4.1', () => {
  assert.deepEqual(fieldsFor('Expense'), { category: 'R', beneficiary: 'R', tags: 'O', person: '-' });
  assert.deepEqual(fieldsFor('Transfer'), { category: 'O', beneficiary: '-', tags: 'O', person: 'O' });
  assert.deepEqual(fieldsFor('Refund'), { category: 'A', beneficiary: 'A', tags: 'A', person: '-' });
  for (const f of ['Lent', 'Borrowed', 'Settlement']) assert.deepEqual(fieldsFor(f), { category: '-', beneficiary: '-', tags: 'O', person: 'R' });
  assert.equal(FLOWS.length, 8);
});

test('direction decides which flows are offered (rule 2)', () => {
  assert.deepEqual(flowsFor(-1), ['Expense', 'Investment', 'Transfer', 'Lent', 'Settlement']);
  assert.deepEqual(flowsFor(1), ['Income', 'Transfer', 'Borrowed', 'Settlement', 'Refund']);
  assert.match(errs(line({ flow: 'Income', category: 'Salary' }))[0], /going out can't be marked as Income/);
  assert.match(errs(line({ flow: 'Expense', category: 'Food', beneficiary: 'Self', amountPaise: 5000000 }), CREDIT)[0], /coming in can't be marked as Expense/);
});

test('Expense needs category and beneficiary, tags are optional', () => {
  assert.deepEqual(errs(line({ flow: 'Expense', category: 'Food', beneficiary: 'Self' })), []);
  assert.match(errs(line({ flow: 'Expense', beneficiary: 'Self' })).join(), /category/);
  assert.match(errs(line({ flow: 'Expense', category: 'Food' })).join(), /who benefited/);
  assert.match(errs(line({ flow: 'Expense', category: 'Salary', beneficiary: 'Self' })).join(), /category/);   // not in the expense tree
});

test('fields that do not apply are stripped, so they can never be stored (no beneficiary on a Transfer)', () => {
  const t = normalizeLine(line({ flow: 'Transfer', category: 'Own account', beneficiary: 'Self', personId: 2 }));
  assert.equal(t.beneficiary, null);
  const inv = normalizeLine(line({ flow: 'Investment', category: 'Stocks', beneficiary: 'Self', personId: 2 }));
  assert.equal(inv.beneficiary, null); assert.equal(inv.personId, null);
  const lent = normalizeLine(line({ flow: 'Lent', category: 'Food', beneficiary: 'Self', personId: 1 }));
  assert.equal(lent.category, null); assert.equal(lent.beneficiary, null);
  const exp = normalizeLine(line({ flow: 'Expense', category: 'Food', beneficiary: 'Self', refundOf: 5, refundOriginalUnknown: true }));
  assert.equal(exp.refundOf, null); assert.equal(exp.refundOriginalUnknown, false);
});

test('Investment and Income use their own category trees', () => {
  assert.deepEqual(errs(line({ flow: 'Investment', category: 'Mutual funds and SIP' })), []);
  assert.match(errs(line({ flow: 'Investment', category: 'Food' })).join(), /category/);
  assert.deepEqual(errs(line({ flow: 'Income', category: 'Salary', amountPaise: 5000000 }), CREDIT), []);
  assert.deepEqual(errs(line({ flow: 'Income', category: 'Interest', personId: 2, amountPaise: 5000000 }), CREDIT), []);   // person optional
});

test('Transfer: type optional, but Family needs a person', () => {
  assert.deepEqual(errs(line({ flow: 'Transfer' })), []);
  assert.deepEqual(errs(line({ flow: 'Transfer', category: 'Credit card bill' })), []);
  assert.match(errs(line({ flow: 'Transfer', category: 'Family' })).join(), /needs the person/);
  assert.deepEqual(errs(line({ flow: 'Transfer', category: 'Family', personId: 2 })), []);
  assert.match(errs(line({ flow: 'Transfer', category: 'Dinner' })).join(), /valid transfer type/);
});

test('Lent, Borrowed and Settlement require a person; "Unassigned friends" counts (rule 5)', () => {
  for (const flow of ['Lent', 'Settlement']) {
    assert.match(errs(line({ flow })).join(), /person/);
    assert.deepEqual(errs(line({ flow, personId: 1 })), []);
  }
  assert.match(errs(line({ flow: 'Borrowed', amountPaise: 5000000 }), CREDIT).join(), /person/);
  assert.match(errs(line({ flow: 'Lent', personId: 99 })).join(), /person/);
});

test('Refund needs a link or an explicit "original unknown" (rule 8) and cannot refund itself', () => {
  const r = (extra) => errs({ amountPaise: 5000000, flow: 'Refund', tagIds: [], ...extra }, CREDIT);
  assert.match(r({}).join(), /Link the refund/);
  assert.deepEqual(r({ refundOriginalUnknown: true }), []);
  assert.deepEqual(r({ refundOf: 3 }), []);
  assert.match(r({ refundOf: 10 }).join(), /itself/);
});

test('exclusive tag groups allow one tag per line, other groups allow several (rule 10)', () => {
  const base = { flow: 'Expense', category: 'Food', beneficiary: 'Self' };
  assert.deepEqual(errs(line({ ...base, tagIds: [1] })), []);
  assert.match(errs(line({ ...base, tagIds: [1, 2] })).join(), /only one tag from "Health"/);
  assert.deepEqual(errs(line({ ...base, tagIds: [3, 4] })), []);
  assert.deepEqual(errs(line({ ...base, tagIds: [1, 3, 4] })), []);
  assert.match(errs(line({ ...base, tagIds: [999] })).join(), /no longer exists/);
});

test('lines must add up exactly and point the same way (rule 1)', () => {
  const ok = (a, extra = {}) => ({ amountPaise: a, flow: 'Expense', category: 'Groceries', beneficiary: 'Family', tagIds: [], ...extra });
  const ctx = ctxFor(-300000);
  assert.deepEqual(validateLines([ok(-180000), ok(-60000, { beneficiary: 'Self' }), ok(-60000, { category: 'Shopping', beneficiary: 'Household' })], ctx), []);
  assert.match(validateLines([ok(-180000), ok(-60000)], ctx).join(), /add up to -₹2,400\.00 but the transaction is -₹3,000\.00/);
  assert.match(validateLines([ok(-400000), ok(100000)], ctx).join(), /same direction/);
  assert.match(validateLines([ok(0), ok(-300000)], ctx).join(), /non-zero/);
  assert.match(validateLines([], ctx).join(), /at least one line/);
  assert.match(validateLines([ok(-150000), ok(-150000, { category: undefined })], ctx).join(), /Line 2: Choose a category/);
});

test('beneficiary defaults follow PLAN 13.5 and never lock the value', () => {
  assert.equal(defaultBeneficiary('Groceries'), 'Family');
  assert.equal(defaultBeneficiary('Food'), 'Self');
  assert.deepEqual(categoriesFor('Transfer'), ['Own account', 'Credit card bill', 'Cash withdrawal', 'Family', 'Wallet top-up']);
  assert.equal(categoriesFor('Lent').length, 0);
});

test('describeMarking summarises for lists', () => {
  assert.equal(describeMarking([]), null);
  assert.deepEqual(describeMarking([{ flow: 'Expense', category: 'Food', beneficiary: 'Self' }]), { flow: 'Expense', category: 'Food', beneficiary: 'Self' });
  assert.equal(describeMarking([{}, {}]).category, '2 lines');
});
