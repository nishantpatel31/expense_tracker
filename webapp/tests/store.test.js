import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore, ImportBlocked, StoreError } from '../js/store.js';
import { parseAmountPaise as p } from '../js/money.js';
import { tx, statement } from './helpers.js';

const KEYS = ['KOTAK', 'RBL', 'BOB'];
let n = 0;
async function fresh(opening = 10000) {
  const store = await openStore({ name: `t${n++}`, factory: new IDBFactory() });
  const id = await store.addAccount({ name: 'Kotak Savings', type: 'bank', parserKey: 'KOTAK', openingBalancePaise: opening === null ? null : p(opening) }, KEYS);
  return { store, id };
}
const importRows = async (store, id, rows, opts = {}) => {
  const preview = await store.preview(id, statement(rows, opts.statement), 'f.pdf');
  return { preview, batchId: await store.commitImport(preview, opts) };
};
const summaryOf = async (store, id) => (await store.accountSummaries()).find((a) => a.id === id);
const A = tx('2026-04-01', -450, 9550, 'Swiggy');
const B = tx('2026-04-02', 1000, 10550, 'Salary');
const C = tx('2026-04-03', -200, 10350, 'Uber');

test('first import commits and sets the checkpoint', async () => {
  const { store, id } = await fresh();
  const { batchId } = await importRows(store, id, [A, B]);
  assert.ok(batchId);
  const acct = await summaryOf(store, id);
  assert.equal(acct.closingBalancePaise, p(10550)); assert.equal(acct.lastTxnDate, '2026-04-02');
  assert.equal(acct.status, 'ok'); assert.equal(acct.txnCount, 2);
});

test('re-uploading the same statement adds nothing', async () => {
  const { store, id } = await fresh();
  await importRows(store, id, [A, B]);
  const again = await store.preview(id, statement([A, B]));
  assert.equal(again.newRows.length, 0); assert.equal(again.duplicateRows.length, 2);
  assert.equal(await store.commitImport(again), null);
  assert.equal((await store.transactionsOf(id)).length, 2);
});

test('an overlapping statement imports only the new rows', async () => {
  const { store, id } = await fresh();
  await importRows(store, id, [A, B]);
  const { preview } = await importRows(store, id, [B, C]);
  assert.equal(preview.newRows.length, 1); assert.equal(preview.duplicateRows.length, 1);
  assert.equal((await store.transactionsOf(id)).length, 3);
});

test('a gap between statements is reported with the difference and blocks commit', async () => {
  const { store, id } = await fresh();
  await importRows(store, id, [A]);
  const gap = await store.preview(id, statement([tx('2026-04-10', -100, 9150)]));  // ₹300 missing in between
  assert.equal(gap.ok, false);
  assert.match(gap.issues[0], /Gap before 10 Apr 2026/); assert.match(gap.issues[0], /₹300\.00 less/);
  await assert.rejects(store.commitImport(gap), ImportBlocked);
  assert.equal((await store.transactionsOf(id)).length, 1);
  assert.ok(await store.commitImport(gap, { allowIssues: true }));           // deliberate override
});

test('a wrong opening balance is caught on the first import', async () => {
  const { store, id } = await fresh(9000);
  const prev = await store.preview(id, statement([A]));
  assert.equal(prev.ok, false); assert.match(prev.issues[0], /Gap before 1 Apr 2026/);
});

test('no opening balance: first row is the starting point, with a warning', async () => {
  const { store, id } = await fresh(null);
  const prev = await store.preview(id, statement([A, B]));
  assert.equal(prev.ok, true); assert.match(prev.warnings.join(' '), /No opening balance/);
});

test('an older statement after a newer one is blocked', async () => {
  const { store, id } = await fresh();
  await importRows(store, id, [B.date === '' ? B : tx('2026-04-20', 100, 10100)]);
  const prev = await store.preview(id, statement([tx('2026-04-01', -450, 9550)]));
  assert.equal(prev.ok, false); assert.match(prev.issues[0], /oldest first/);
});

test('two identical payments in one statement survive a re-upload', async () => {
  const { store, id } = await fresh(1000);
  const rows = [tx('2026-04-01', -50, 950, 'Chai'), tx('2026-04-01', -50, 900, 'Chai')];
  await importRows(store, id, rows);
  const again = await store.preview(id, statement(rows));
  assert.equal(again.duplicateRows.length, 2); assert.equal(again.newRows.length, 0);
});

test('undo restores the checkpoint, and only the latest batch can be undone', async () => {
  const { store, id } = await fresh();
  const first = (await importRows(store, id, [A])).batchId;
  const second = (await importRows(store, id, [B, C])).batchId;
  await assert.rejects(store.undoImport(first), /not the latest/);
  await store.undoImport(second);
  const acct = await summaryOf(store, id);
  assert.equal(acct.closingBalancePaise, p(9550)); assert.equal(acct.txnCount, 1);
  await assert.rejects(store.undoImport(second), /already undone/);
  const hist = await store.history();
  assert.deepEqual(hist.map((h) => [h.id, h.status, h.canUndo]), [[second, 'undone', false], [first, 'committed', true]]);
  await store.undoImport(first);
  assert.equal((await summaryOf(store, id)).closingBalancePaise, null);
});

test('a UPI app history is refused to avoid double counting', async () => {
  const { store, id } = await fresh();
  const prev = await store.preview(id, statement([A], { role: 'enrichment', source: 'GPAY' }));
  assert.equal(prev.ok, false); assert.match(prev.issues[0], /twice/);
});

test('a statement without balances dedupes on date, amount and description', async () => {
  const { store, id } = await fresh();
  const rows = [tx('2026-04-01', -450, null, 'Amazon'), tx('2026-04-02', -450, null, 'Swiggy')];
  await importRows(store, id, rows);
  const again = await store.preview(id, statement(rows));
  assert.equal(again.duplicateRows.length, 2);
  assert.match(again.warnings.join(' '), /No running balance|Nothing new/);
});

test("the statement's own closing balance is reconciled", async () => {
  const { store, id } = await fresh();
  const prev = await store.preview(id, statement([A, B], { statement: undefined, closingBalancePaise: p(99999) }));
  assert.equal(prev.ok, false); assert.match(prev.issues.join(' '), /Closing balance mismatch/);
});

test('the Memo account exists and has no statements', async () => {
  const { store } = await fresh();
  const memo = (await store.accountSummaries()).find((a) => a.type === 'memo');
  assert.equal(memo.status, 'memo');
  const prev = await store.preview(memo.id, statement([A]));
  assert.match(prev.issues[0], /Memo account/);
});

test('a preview goes stale if the data changed after it was made', async () => {
  const { store, id } = await fresh();
  const stale = await store.preview(id, statement([A]));
  await importRows(store, id, [A]);                         // "another tab" imports first
  await assert.rejects(store.commitImport(stale, { allowIssues: true }), /data changed/);
  assert.equal((await store.transactionsOf(id)).length, 1);
});

test('account validation', async () => {
  const { store, id } = await fresh();
  await assert.rejects(store.addAccount({ name: '  ', type: 'bank' }, KEYS), StoreError);
  await assert.rejects(store.addAccount({ name: 'kotak savings', type: 'bank' }, KEYS), /already exists/);
  await assert.rejects(store.addAccount({ name: 'X', type: 'spaceship' }, KEYS), /type/);
  await assert.rejects(store.addAccount({ name: 'Y', type: 'bank', parserKey: 'NOPE' }, KEYS), /not supported/);
  const card = await store.addAccount({ name: 'Card', type: 'credit_card', linkedBankAccountId: id }, KEYS);
  assert.equal((await store.getAccount(card)).linkedBankAccountId, id);
  await assert.rejects(store.addAccount({ name: 'Card2', type: 'credit_card', linkedBankAccountId: card }, KEYS), /bank account/);
});

test('the backup contains everything and no password field exists anywhere', async () => {
  const { store, id } = await fresh();
  await importRows(store, id, [A]);
  const dump = await store.exportAll();
  assert.equal(dump.transactions.length, 1); assert.equal(dump.accounts.length, 2);
  assert.doesNotMatch(JSON.stringify(dump), /password"\s*:\s*"/i);
});
