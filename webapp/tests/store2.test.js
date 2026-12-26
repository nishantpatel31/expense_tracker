import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import test from 'node:test';
import assert from 'node:assert/strict';
import { openStore, StoreError, ValidationError, SEED_GROUPS, SEED_TAGS } from '../js/store.js';
import { parseAmountPaise as p } from '../js/money.js';
import { tx, statement } from './helpers.js';

const KEYS = ['KOTAK', 'RBL', 'BOB'];
let n = 0;
async function fresh() {
  const factory = new IDBFactory();
  const store = await openStore({ name: `m${n++}`, factory });
  const id = await store.addAccount({ name: 'Kotak Savings', type: 'bank', parserKey: 'KOTAK', openingBalancePaise: p(100000) }, KEYS);
  return { store, id, factory };
}
async function withData() {
  const ctx = await fresh();
  const rows = [tx('2026-04-01', -3000, 97000, 'DMART'), tx('2026-04-02', 50000, 147000, 'SALARY'), tx('2026-04-03', 800, 147800, 'AMAZON REFUND')];
  const prev = await ctx.store.preview(ctx.id, statement(rows), 'a.pdf');
  await ctx.store.commitImport(prev);
  const ledger = await ctx.store.ledgerRows();
  const byDesc = Object.fromEntries(ledger.map((r) => [r.description, r]));
  return { ...ctx, byDesc };
}
const expense = (extra = {}) => ({ flow: 'Expense', category: 'Groceries', beneficiary: 'Family', tagIds: [], ...extra });

// ---- migration -----------------------------------------------------------------------
test('opening a version 1 database upgrades it in place: data kept, new stores and seed tags added', async () => {
  const factory = new IDBFactory();
  await new Promise((resolve, reject) => {                       // exactly what the first released version created
    const req = factory.open('old', 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('accounts', { keyPath: 'id', autoIncrement: true });
      d.createObjectStore('batches', { keyPath: 'id', autoIncrement: true }).createIndex('accountId', 'accountId');
      const t = d.createObjectStore('transactions', { keyPath: 'id', autoIncrement: true });
      t.createIndex('accountId', 'accountId'); t.createIndex('batchId', 'batchId');
      req.transaction.objectStore('accounts').add({ name: 'Old Bank', type: 'bank', openingBalancePaise: 500, closingBalancePaise: 400, lastTxnDate: '2026-01-02', parserKey: 'KOTAK' });
      t.add({ accountId: 1, batchId: 1, date: '2026-01-02', amountPaise: -100, description: 'OLD ROW', balancePaise: 400 });
    };
    req.onsuccess = () => { req.result.close(); resolve(); };
    req.onerror = () => reject(req.error);
  });
  const store = await openStore({ name: 'old', factory });
  const accounts = await store.accountSummaries();
  assert.equal(accounts.find((a) => a.name === 'Old Bank').txnCount, 1);
  assert.equal((await store.ledgerRows())[0].description, 'OLD ROW');
  assert.deepEqual((await store.tagGroups()).map((g) => [g.name, g.tags.map((t) => t.name)]),
    [['Health', ['healthy', 'unhealthy']], ['Vehicle', ['bike', '4-wheel']], ['Value', ['worth it', 'nonsense']]]);
  assert.equal((await store.people())[0].name, 'Unassigned friends');
  assert.equal(accounts.filter((a) => a.type === 'memo').length, 1);
});

test('a fresh database gets the same seeds, and reopening does not duplicate them', async () => {
  const { store, factory } = await fresh();
  store.close();
  const again = await openStore({ name: `m${n - 1}`, factory });
  assert.equal((await again.tagGroups()).length, SEED_GROUPS.length);
  assert.equal((await again.tagGroups()).flatMap((g) => g.tags).length, SEED_TAGS.length);
});

// ---- opening balance -----------------------------------------------------------------
test('the opening balance can be changed only before anything is imported', async () => {
  const { store, id } = await fresh();
  await store.setOpeningBalance(id, p(2500));
  assert.equal((await store.getAccount(id)).openingBalancePaise, p(2500));
  await store.setOpeningBalance(id, null);
  assert.equal((await store.getAccount(id)).openingBalancePaise, null);
  await assert.rejects(store.setOpeningBalance(id, 1.5), /not a number/);
  const prev = await store.preview(id, statement([tx('2026-04-01', -10, 990)]));
  const batch = await store.commitImport(prev);
  await assert.rejects(store.setOpeningBalance(id, 100), /before anything is imported/);
  await store.undoImport(batch);
  await store.setOpeningBalance(id, p(1000));                         // allowed again after undo
  const memo = (await store.accountSummaries()).find((a) => a.type === 'memo');
  await assert.rejects(store.setOpeningBalance(memo.id, 5), /no opening balance/);
});

// ---- saving a marking ----------------------------------------------------------------
test('mark, read back, change, and mark reviewed', async () => {
  const { store, byDesc } = await withData();
  const d = byDesc.DMART;
  assert.equal(d.lines.length, 0); assert.equal(d.reviewed, false);
  await store.saveMarking(d.id, [expense({ tagIds: [1] })]);
  let row = (await store.ledgerRows()).find((r) => r.id === d.id);
  assert.deepEqual([row.lines[0].flow, row.lines[0].category, row.lines[0].beneficiary, row.lines[0].tagIds, row.lines[0].amountPaise], ['Expense', 'Groceries', 'Family', [1], p(-3000)]);
  assert.equal(row.reviewed, false);
  await store.setReviewed(d.id, true);
  assert.equal((await store.ledgerRows()).find((r) => r.id === d.id).reviewed, true);
  await store.saveMarking(d.id, [expense({ category: 'Food', beneficiary: 'Self' })]);       // editing puts it back in the queue
  row = (await store.ledgerRows()).find((r) => r.id === d.id);
  assert.equal(row.lines.length, 1); assert.equal(row.lines[0].category, 'Food'); assert.equal(row.reviewed, false);
  await store.clearMarking(d.id);
  assert.equal((await store.ledgerRows()).find((r) => r.id === d.id).lines.length, 0);
  await assert.rejects(store.setReviewed(d.id, true), /Mark this transaction first/);
});

test('invalid markings are refused with every reason, and nothing is written', async () => {
  const { store, byDesc } = await withData();
  const d = byDesc.DMART;
  await assert.rejects(store.saveMarking(d.id, [{ flow: 'Expense', tagIds: [] }]), (e) => e instanceof ValidationError && e.errors.length === 2);
  await assert.rejects(store.saveMarking(d.id, [expense({ tagIds: [1, 2] })]), /only one tag/);
  await assert.rejects(store.saveMarking(d.id, [{ flow: 'Income', category: 'Salary', tagIds: [] }]), /can't be marked as Income/);
  await assert.rejects(store.saveMarking(9999, [expense()]), /no longer exists/);
  assert.equal((await store.ledgerRows()).find((r) => r.id === d.id).lines.length, 0);
});

test('a split must add up to the transaction (DMart, quick split) and keeps each line\'s own fields', async () => {
  const { store, byDesc } = await withData();
  const d = byDesc.DMART;
  const lines = [expense({ amountPaise: p(-1800) }), expense({ amountPaise: p(-600), beneficiary: 'Self', tagIds: [1] }), expense({ amountPaise: p(-600), category: 'Shopping', beneficiary: 'Household' })];
  await store.saveMarking(d.id, lines);
  const saved = (await store.ledgerRows()).find((r) => r.id === d.id).lines;
  assert.equal(saved.length, 3); assert.equal(saved.reduce((s, l) => s + l.amountPaise, 0), p(-3000));
  await assert.rejects(store.saveMarking(d.id, [expense({ amountPaise: p(-1800) }), expense({ amountPaise: p(-500) })]), /add up to/);
  assert.equal((await store.ledgerRows()).find((r) => r.id === d.id).lines.length, 3);          // failed save left the old lines
});

test('a Transfer cannot hold a beneficiary even if the caller sends one', async () => {
  const { store, byDesc } = await withData();
  const mom = await store.addPerson('Mom');
  await store.saveMarking(byDesc.DMART.id, [{ flow: 'Transfer', category: 'Own account', beneficiary: 'Self', personId: mom, tagIds: [] }]);
  const l = (await store.ledgerRows()).find((r) => r.id === byDesc.DMART.id).lines[0];
  assert.equal(l.beneficiary, null); assert.equal(l.personId, mom);          // a Transfer may carry a person, never a beneficiary
});

test('a refund inherits category, beneficiary and tags from the original purchase', async () => {
  const { store, byDesc } = await withData();
  const refund = byDesc['AMAZON REFUND'];
  await assert.rejects(store.saveMarking(refund.id, [{ flow: 'Refund', refundOf: byDesc.DMART.id, tagIds: [] }]), /Mark the original purchase as an Expense first/);
  await store.saveMarking(byDesc.DMART.id, [expense({ category: 'Food', beneficiary: 'Self', tagIds: [2] })]);
  await store.saveMarking(refund.id, [{ flow: 'Refund', refundOf: byDesc.DMART.id, tagIds: [] }]);
  const l = (await store.ledgerRows()).find((r) => r.id === refund.id).lines[0];
  assert.deepEqual([l.flow, l.category, l.beneficiary, l.tagIds, l.refundOf], ['Refund', 'Food', 'Self', [2], byDesc.DMART.id]);
  await store.saveMarking(refund.id, [{ flow: 'Refund', refundOriginalUnknown: true, tagIds: [] }]);   // explicit "original unknown" is allowed
});

test('undoing an import removes the markings of its transactions and detaches refunds that pointed at them', async () => {
  const { store, id, byDesc } = await withData();
  await store.saveMarking(byDesc.DMART.id, [expense()]);
  await store.saveMarking(byDesc.SALARY.id, [{ flow: 'Income', category: 'Salary', tagIds: [] }]);
  // a later import holds a refund of the DMART purchase
  const second = await store.preview(id, statement([tx('2026-05-01', 100, 147900, 'LATER REFUND')]));
  const batch2 = await store.commitImport(second);
  const later = (await store.ledgerRows()).find((r) => r.description === 'LATER REFUND');
  await store.saveMarking(later.id, [{ flow: 'Refund', refundOf: byDesc.DMART.id, tagIds: [] }]);
  await store.undoImport(batch2);
  assert.equal((await store.ledgerRows()).length, 3);
  const hist = await store.history(); await store.undoImport(hist.find((h) => h.canUndo).id);          // undo the first batch too
  assert.equal((await store.ledgerRows()).length, 0);
  assert.equal((await store.exportAll()).allocations.length, 0);
});

// ---- tags and people -----------------------------------------------------------------
test('tag groups and tags: validation, uniqueness, exclusive switch is guarded', async () => {
  const { store, byDesc } = await withData();
  const occ = await store.addTagGroup('  Occasion ', false);
  const bday = await store.addTag(occ, 'birthday'); const trip = await store.addTag(occ, 'travel');
  await assert.rejects(store.addTagGroup('occasion'), /already exists/);
  await assert.rejects(store.addTag(occ, 'Birthday'), /already has a tag/);
  await assert.rejects(store.addTag(occ, '   '), /name/);
  await assert.rejects(store.addTag(occ, 'x'.repeat(41)), /too long/);
  await assert.rejects(store.addTag(999, 'x'), /no longer exists/);
  await store.saveMarking(byDesc.DMART.id, [expense({ tagIds: [bday, trip] })]);          // both allowed: group is not exclusive
  await assert.rejects(store.setGroupExclusive(occ, true), /1 marked transaction already hold more than one/);
  await store.saveMarking(byDesc.DMART.id, [expense({ tagIds: [bday] })]);
  await store.setGroupExclusive(occ, true);
  await assert.rejects(store.saveMarking(byDesc.DMART.id, [expense({ tagIds: [bday, trip] })]), /only one tag from "Occasion"/);
});

test('people: unique names, built-in Unassigned friends, usable in Lent', async () => {
  const { store, byDesc } = await withData();
  const mom = await store.addPerson(' Mom ');
  await assert.rejects(store.addPerson('mom'), /already in your list/);
  assert.deepEqual((await store.people()).map((x) => x.name), ['Unassigned friends', 'Mom']);
  await store.saveMarking(byDesc.DMART.id, [{ flow: 'Lent', personId: mom, tagIds: [] }]);
  assert.equal((await store.ledgerRows()).find((r) => r.id === byDesc.DMART.id).lines[0].personId, mom);
});

// ---- backup and restore --------------------------------------------------------------
test('backup then restore into a different browser gives back exactly the same data', async () => {
  const a = await withData();
  await a.store.saveMarking(a.byDesc.DMART.id, [expense({ tagIds: [1] })]);
  await a.store.setReviewed(a.byDesc.DMART.id, true);
  await a.store.addTagGroup('Occasion', false);
  const backup = JSON.parse(JSON.stringify(await a.store.exportAll()));           // as it would travel through a file
  const b = await fresh();
  await b.store.restoreAll(backup);
  const again = JSON.parse(JSON.stringify(await b.store.exportAll()));
  delete backup.exportedAt; delete again.exportedAt;
  assert.deepEqual(again, backup);
  assert.equal((await b.store.ledgerRows()).find((r) => r.description === 'DMART').reviewed, true);
  // ids keep working: a new transaction after restore must not collide
  const prev = await b.store.preview(b.id, statement([tx('2026-06-01', -1, 147799)]));
  assert.ok(await b.store.commitImport(prev));
});

test('a version 1 backup (no tags or markings) restores, and gets the starting tag groups', async () => {
  const a = await withData();
  const dump = await a.store.exportAll();
  const v1 = { format: dump.format, version: 1, accounts: dump.accounts, batches: dump.batches, transactions: dump.transactions };
  const b = await fresh();
  const counts = await b.store.restoreAll(v1);
  assert.equal(counts.transactions, 3);
  assert.equal((await b.store.tagGroups()).length, 3);
});

test('a bad backup is refused with a reason and changes nothing', async () => {
  const { store, byDesc } = await withData();
  const good = JSON.parse(JSON.stringify(await store.exportAll()));
  const attempt = async (mutate, pattern) => {
    const copy = JSON.parse(JSON.stringify(good)); mutate(copy);
    await assert.rejects(store.restoreAll(copy), (e) => e instanceof StoreError && pattern.test(e.message) && /Nothing was changed/.test(e.message));
    assert.equal((await store.ledgerRows()).length, 3);                                    // data intact after every refusal
  };
  await assert.rejects(store.restoreAll(null), /not a backup/);
  await assert.rejects(store.restoreAll([]), /not a backup/);
  await attempt((d) => { d.format = 'other'; }, /not made by this app/);
  await attempt((d) => { d.version = 9; }, /version 9/);
  await attempt((d) => { delete d.transactions; }, /"transactions" section is missing/);
  await attempt((d) => { d.transactions[0].amountPaise = 12.5; }, /non-integer amount/);
  await attempt((d) => { d.transactions[0].accountId = 999; }, /missing account/);
  await attempt((d) => { d.transactions[0].date = '13/04/2026'; }, /invalid date/);
  await attempt((d) => { d.transactions[1].id = d.transactions[0].id; }, /repeated ids/);
  await attempt((d) => { d.accounts[0].type = 'bitcoin'; }, /unknown type/);
  await attempt((d) => { d.batches[0].accountId = 999; }, /missing account/);
  await attempt((d) => { d.tags[0].groupId = 999; }, /missing group/);
  await attempt((d) => { d.allocations = [{ id: 1, transactionId: 999, amountPaise: 1, flow: 'Expense', tagIds: [] }]; }, /missing transaction/);
  await attempt((d) => { d.allocations = [{ id: 1, transactionId: byDesc.DMART.id, amountPaise: 1, flow: 'Gift', tagIds: [] }]; }, /unknown flow/);
  await attempt((d) => { d.allocations = [{ id: 1, transactionId: byDesc.DMART.id, amountPaise: 1, flow: 'Expense', tagIds: [777] }]; }, /missing tag/);
  await attempt((d) => { d.transactions = 'lots'; }, /"transactions" section is missing/);
});

test('restore copies only known fields (extra or hostile keys go nowhere)', async () => {
  const { store } = await withData();
  const dump = JSON.parse(JSON.stringify(await store.exportAll()));
  dump.transactions[0].evil = '<script>'; dump.accounts[0].__proto__x = 1; dump.transactions[0]['constructor'] = 'x';
  await store.restoreAll(dump);
  const after = await store.exportAll();
  assert.equal('evil' in after.transactions[0], false);
  assert.equal(Object.keys(after.transactions[0]).includes('constructor'), false);
});
