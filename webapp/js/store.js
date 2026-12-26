// Storage in the browser's own IndexedDB: nothing leaves this device.
//
// Raw transaction fields are never edited. This module deliberately has no "update
// transaction" function, and the only way rows leave is undoing the latest import batch.
// (SQLite gave us a database trigger for this; IndexedDB has none, so it is enforced by
// this being the only door to the data.)

import { LEDGER, chainStart, previewImport } from './importer.js';
import { ImportBlocked, StoreError } from './errors.js';
import { BACKUP_FORMAT, validateBackup } from './backup.js';
import { normalizeLine, validateLines } from './marking.js';

export { ImportBlocked, StoreError };

export const ACCOUNT_TYPES = [
  ['bank', 'Bank account'], ['credit_card', 'Credit card'], ['wallet', 'Wallet'], ['cash', 'Cash'],
];
const DB_VERSION = 2;
const ALL_STORES = ['accounts', 'batches', 'transactions', 'allocations', 'tagGroups', 'tags', 'people'];

/** A marking that broke a rule. `errors` has every message; `message` joins them. */
export class ValidationError extends StoreError {
  constructor(errors) { super(errors.join(' ')); this.errors = errors; }
}

// Starting tag groups from the plan's own examples (Health, Vehicle, Value), so tagging works on day
// one. Fixed ids let a fresh database, a migrated one and a restored old backup all end up identical.
export const SEED_GROUPS = [{ id: 1, name: 'Health', exclusive: true }, { id: 2, name: 'Vehicle', exclusive: true }, { id: 3, name: 'Value', exclusive: true }];
export const SEED_TAGS = [
  { id: 1, groupId: 1, name: 'healthy' }, { id: 2, groupId: 1, name: 'unhealthy' },
  { id: 3, groupId: 2, name: 'bike' }, { id: 4, groupId: 2, name: '4-wheel' },
  { id: 5, groupId: 3, name: 'worth it' }, { id: 6, groupId: 3, name: 'nonsense' },
];
export const SEED_PEOPLE = [{ id: 1, name: 'Unassigned friends', builtin: true }];

const done = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const finished = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
  tx.onerror = () => reject(tx.error);
});

export async function openStore({ name = 'finance-tracker', factory = globalThis.indexedDB } = {}) {
  const db = await new Promise((resolve, reject) => {
    const request = factory.open(name, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const d = request.result;
      const tx = request.transaction;
      if (event.oldVersion < 1) {
        d.createObjectStore('accounts', { keyPath: 'id', autoIncrement: true });
        const batches = d.createObjectStore('batches', { keyPath: 'id', autoIncrement: true });
        batches.createIndex('accountId', 'accountId');
        const txns = d.createObjectStore('transactions', { keyPath: 'id', autoIncrement: true });
        txns.createIndex('accountId', 'accountId');
        txns.createIndex('batchId', 'batchId');
      }
      if (event.oldVersion < 2) {          // existing accounts, imports and transactions are left exactly as they are
        const allocations = d.createObjectStore('allocations', { keyPath: 'id', autoIncrement: true });
        allocations.createIndex('transactionId', 'transactionId');
        d.createObjectStore('tagGroups', { keyPath: 'id', autoIncrement: true });
        d.createObjectStore('tags', { keyPath: 'id', autoIncrement: true }).createIndex('groupId', 'groupId');
        d.createObjectStore('people', { keyPath: 'id', autoIncrement: true });
        SEED_GROUPS.forEach((g) => tx.objectStore('tagGroups').put(g));
        SEED_TAGS.forEach((t) => tx.objectStore('tags').put(t));
        SEED_PEOPLE.forEach((p) => tx.objectStore('people').put(p));
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new StoreError('Close the other tab that has this app open, then reload.'));
  });
  const store = new Store(db);
  await store.ensureMemoAccount();
  return store;
}

export class Store {
  constructor(db) { this.db = db; }

  close() { this.db.close(); }

  async ensureMemoAccount() {
    const tx = this.db.transaction('accounts', 'readwrite');
    const all = await done(tx.objectStore('accounts').getAll());
    if (!all.some((a) => a.type === 'memo')) {
      tx.objectStore('accounts').add({
        name: 'Memo', type: 'memo', institution: null, parserKey: null, passwordProtected: false,
        openingBalancePaise: null, linkedBankAccountId: null, closingBalancePaise: null, lastTxnDate: null,
        createdAt: new Date().toISOString(),
      });
    }
    await finished(tx);
  }

  // ---- accounts -----------------------------------------------------------------------
  async addAccount({ name, type, institution = '', parserKey = '', passwordProtected = false,
                     openingBalancePaise = null, linkedBankAccountId = null }, knownParserKeys = []) {
    name = String(name ?? '').trim();
    if (!name) throw new StoreError('Give the account a name.');
    if (name.length > 60) throw new StoreError('The name is too long (60 characters at most).');
    if (!ACCOUNT_TYPES.some(([v]) => v === type)) throw new StoreError('Choose an account type.');
    if (parserKey && !knownParserKeys.includes(parserKey)) throw new StoreError('That statement format is not supported.');
    const tx = this.db.transaction('accounts', 'readwrite');
    const accounts = tx.objectStore('accounts');
    const existing = await done(accounts.getAll());
    if (existing.some((a) => a.name.toLowerCase() === name.toLowerCase())) {
      tx.abort();
      throw new StoreError(`An account named "${name}" already exists.`);
    }
    if (type === 'credit_card' && linkedBankAccountId) {
      const bank = existing.find((a) => a.id === linkedBankAccountId);
      if (!bank || bank.type !== 'bank') { tx.abort(); throw new StoreError('A card can only be linked to a bank account.'); }
    } else {
      linkedBankAccountId = null;
    }
    const id = await done(accounts.add({
      name, type, institution: String(institution).trim().slice(0, 60) || null, parserKey: parserKey || null,
      passwordProtected: !!passwordProtected, openingBalancePaise, linkedBankAccountId,
      closingBalancePaise: null, lastTxnDate: null, createdAt: new Date().toISOString(),
    }));
    await finished(tx);
    return id;
  }

  async getAccount(id) { return done(this.db.transaction('accounts').objectStore('accounts').get(id)); }

  /** Accounts for the Accounts page, each with a reconciliation status. */
  async accountSummaries() {
    const tx = this.db.transaction(['accounts', 'transactions']);
    const accounts = await done(tx.objectStore('accounts').getAll());
    const txns = await done(tx.objectStore('transactions').getAll());
    const sums = new Map();
    for (const t of txns) {
      const s = sums.get(t.accountId) ?? { total: 0, count: 0 };
      s.total += t.amountPaise; s.count += 1; sums.set(t.accountId, s);
    }
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const rows = accounts.map((a) => {
      const { total, count } = sums.get(a.id) ?? { total: 0, count: 0 };
      const info = { ...a, txnCount: count, linkedName: a.linkedBankAccountId ? byId.get(a.linkedBankAccountId)?.name ?? null : null };
      if (a.type === 'memo') info.status = 'memo';
      else if (count === 0) info.status = 'empty';
      else if (a.closingBalancePaise == null) info.status = 'no_balance';
      else if (a.openingBalancePaise == null) info.status = 'no_opening';
      else {
        info.diff = a.openingBalancePaise + total - a.closingBalancePaise;
        info.status = info.diff === 0 ? 'ok' : 'mismatch';
      }
      return info;
    });
    return rows.sort((x, y) => (x.type === 'memo') - (y.type === 'memo') || x.id - y.id);
  }

  // ---- transactions & import ----------------------------------------------------------
  /** Stored rows of one account, oldest import first (insertion order). */
  async transactionsOf(accountId) {
    const rows = await done(this.db.transaction('transactions').objectStore('transactions').index('accountId').getAll(accountId));
    return rows.sort((a, b) => a.id - b.id);
  }

  /** Balance the next import must continue from, for passing to a parser as a hint. */
  async chainStartFor(accountId) {
    const account = await this.getAccount(accountId);
    return chainStart(account, await this.transactionsOf(accountId));
  }

  /** Pure preview against current data. The result remembers what it was computed from. */
  async preview(accountId, statement, fileName = null) {
    const account = await this.getAccount(accountId);
    if (!account) throw new StoreError('That account no longer exists.');
    const storedRows = await this.transactionsOf(accountId);
    const preview = previewImport({ account, storedRows, statement, fileName });
    preview.basisLastId = storedRows.length ? storedRows[storedRows.length - 1].id : 0;
    return preview;
  }

  /** Write the preview as one batch. Returns the batch id, or null when nothing was new. */
  async commitImport(preview, { allowIssues = false } = {}) {
    if (preview.issues.length && !allowIssues) throw new ImportBlocked(preview.issues.join('; '));
    if (!preview.newRows.length) return null;
    const tx = this.db.transaction(['accounts', 'batches', 'transactions'], 'readwrite');
    try {
      const txns = tx.objectStore('transactions');
      const current = await done(txns.index('accountId').getAll(preview.accountId));
      const lastId = current.reduce((m, r) => Math.max(m, r.id), 0);
      if (lastId !== preview.basisLastId) {
        throw new StoreError('The data changed since this preview (another tab imported?). Preview the file again.');
      }
      const dates = preview.newRows.map((t) => t.date).sort();
      const batchId = await done(tx.objectStore('batches').add({
        accountId: preview.accountId, fileName: preview.fileName, status: 'committed',
        periodStart: dates[0], periodEnd: dates[dates.length - 1],
        rowCount: preview.newRows.length, duplicateCount: preview.duplicateRows.length,
        createdAt: new Date().toISOString(),
      }));
      for (const t of preview.newRows) {
        await done(txns.add({
          accountId: preview.accountId, batchId, date: t.date, time: t.time ?? null, amountPaise: t.amountPaise,
          description: t.description, balancePaise: t.balancePaise ?? null, reference: t.reference ?? null,
          paymentMode: t.paymentMode ?? null, vendorName: t.vendorName ?? null,
        }));
      }
      await this.#refreshCheckpoint(tx, preview.accountId);
      await finished(tx);
      return batchId;
    } catch (e) {
      try { tx.abort(); } catch { /* already finished */ }
      throw e;
    }
  }

  /** Remove the latest committed batch of an account. Earlier ones can't go first because
   *  later imports build on their balances. */
  async undoImport(batchId) {
    const tx = this.db.transaction(['accounts', 'batches', 'transactions', 'allocations'], 'readwrite');
    try {
      const batches = tx.objectStore('batches');
      const batch = await done(batches.get(batchId));
      if (!batch) throw new StoreError(`No import with id ${batchId}.`);
      if (batch.status !== 'committed') throw new StoreError('That import is already undone.');
      const siblings = await done(batches.index('accountId').getAll(batch.accountId));
      const latest = Math.max(...siblings.filter((b) => b.status === 'committed').map((b) => b.id));
      if (latest !== batchId) {
        throw new StoreError(`Import ${batchId} is not the latest for this account (import ${latest} is). Undo the later imports first.`);
      }
      const txns = tx.objectStore('transactions');
      const keys = await done(txns.index('batchId').getAllKeys(batchId));
      const gone = new Set(keys);
      const marks = tx.objectStore('allocations');
      for (const line of await done(marks.getAll())) {
        if (gone.has(line.transactionId)) await done(marks.delete(line.id));
        else if (line.refundOf != null && gone.has(line.refundOf)) {       // keep the refund valid: its original is gone
          await done(marks.put({ ...line, refundOf: null, refundOriginalUnknown: true }));
        }
      }
      for (const key of keys) await done(txns.delete(key));
      await done(batches.put({ ...batch, status: 'undone' }));
      await this.#refreshCheckpoint(tx, batch.accountId);
      await finished(tx);
    } catch (e) {
      try { tx.abort(); } catch { /* already finished */ }
      throw e;
    }
  }

  async #refreshCheckpoint(tx, accountId) {
    const rows = (await done(tx.objectStore('transactions').index('accountId').getAll(accountId))).sort((a, b) => a.id - b.id);
    const last = rows[rows.length - 1];
    const accounts = tx.objectStore('accounts');
    const account = await done(accounts.get(accountId));
    await done(accounts.put({ ...account, closingBalancePaise: last?.balancePaise ?? null, lastTxnDate: last?.date ?? null }));
  }

  /** Latest 25 imports, newest first, with whether each can still be undone. */
  async history(limit = 25) {
    const tx = this.db.transaction(['accounts', 'batches']);
    const batches = (await done(tx.objectStore('batches').getAll())).sort((a, b) => b.id - a.id);
    const accounts = new Map((await done(tx.objectStore('accounts').getAll())).map((a) => [a.id, a]));
    const latest = new Map();
    for (const b of batches) if (b.status === 'committed' && !latest.has(b.accountId)) latest.set(b.accountId, b.id);
    return batches.slice(0, limit).map((b) => ({
      ...b, accountName: accounts.get(b.accountId)?.name ?? 'Deleted account',
      canUndo: b.status === 'committed' && latest.get(b.accountId) === b.id,
    }));
  }

  // ---- backup & restore ---------------------------------------------------------------
  /** Everything, as plain data, for a backup file. Contains financial data: keep it private. */
  async exportAll() {
    const tx = this.db.transaction(ALL_STORES);
    const dump = { format: BACKUP_FORMAT, version: 2, exportedAt: new Date().toISOString() };
    for (const name of ALL_STORES) dump[name] = await done(tx.objectStore(name).getAll());
    return dump;
  }

  /** Replace everything with a backup. All or nothing: a bad file, or any failure, changes nothing. */
  async restoreAll(data) {
    const clean = validateBackup(data);                       // throws a StoreError that says what is wrong
    const tx = this.db.transaction(ALL_STORES, 'readwrite');
    try {
      for (const name of ALL_STORES) {
        const os = tx.objectStore(name);
        await done(os.clear());
        let records = clean[name];
        if (clean.version === 1 && name === 'tagGroups') records = SEED_GROUPS;
        if (clean.version === 1 && name === 'tags') records = SEED_TAGS;
        if (clean.version === 1 && name === 'people') records = SEED_PEOPLE;
        for (const rec of records) await done(os.put(rec));
      }
      await finished(tx);
    } catch (e) {
      try { tx.abort(); } catch { /* already finished */ }
      throw e instanceof StoreError ? e : new StoreError("The backup couldn't be restored and nothing was changed.");
    }
    await this.ensureMemoAccount();
    return Object.fromEntries(ALL_STORES.map((n) => [n, clean[n].length]));
  }

  // ---- accounts: opening balance ------------------------------------------------------
  /** Only while the account has no transactions: changing it later would silently break the balance chain. */
  async setOpeningBalance(accountId, paise) {
    if (paise !== null && !Number.isSafeInteger(paise)) throw new StoreError('The opening balance is not a number.');
    const tx = this.db.transaction(['accounts', 'transactions'], 'readwrite');
    try {
      const accounts = tx.objectStore('accounts');
      const account = await done(accounts.get(accountId));
      if (!account || account.type === 'memo') throw new StoreError('That account has no opening balance.');
      const count = await done(tx.objectStore('transactions').index('accountId').count(accountId));
      if (count > 0) throw new StoreError('The opening balance can only be changed before anything is imported. Undo the imports first.');
      await done(accounts.put({ ...account, openingBalancePaise: paise }));
      await finished(tx);
    } catch (e) { try { tx.abort(); } catch { /* done */ } throw e; }
  }

  // ---- tags and people ----------------------------------------------------------------
  /** Tag groups with their tags, in the order they were created. */
  async tagGroups() {
    const tx = this.db.transaction(['tagGroups', 'tags']);
    const groups = (await done(tx.objectStore('tagGroups').getAll())).sort((a, b) => a.id - b.id);
    const tags = (await done(tx.objectStore('tags').getAll())).sort((a, b) => a.id - b.id);
    return groups.map((g) => ({ ...g, tags: tags.filter((t) => t.groupId === g.id) }));
  }

  async addTagGroup(name, exclusive = true) {
    name = cleanName(name, 'group');
    const tx = this.db.transaction('tagGroups', 'readwrite');
    const os = tx.objectStore('tagGroups');
    if ((await done(os.getAll())).some((g) => g.name.toLowerCase() === name.toLowerCase())) { tx.abort(); throw new StoreError(`A group named "${name}" already exists.`); }
    const id = await done(os.add({ name, exclusive: !!exclusive }));
    await finished(tx);
    return id;
  }

  async addTag(groupId, name) {
    name = cleanName(name, 'tag');
    const tx = this.db.transaction(['tagGroups', 'tags'], 'readwrite');
    try {
      if (!(await done(tx.objectStore('tagGroups').get(groupId)))) throw new StoreError('That group no longer exists.');
      const os = tx.objectStore('tags');
      if ((await done(os.index('groupId').getAll(groupId))).some((t) => t.name.toLowerCase() === name.toLowerCase())) {
        throw new StoreError(`This group already has a tag named "${name}".`);
      }
      const id = await done(os.add({ groupId, name }));
      await finished(tx);
      return id;
    } catch (e) { try { tx.abort(); } catch { /* done */ } throw e; }
  }

  /** Turning "one tag per group" ON is refused while existing markings already hold two from the group. */
  async setGroupExclusive(groupId, exclusive) {
    const tx = this.db.transaction(['tagGroups', 'tags', 'allocations'], 'readwrite');
    try {
      const groups = tx.objectStore('tagGroups');
      const group = await done(groups.get(groupId));
      if (!group) throw new StoreError('That group no longer exists.');
      if (exclusive) {
        const inGroup = new Set((await done(tx.objectStore('tags').index('groupId').getAll(groupId))).map((t) => t.id));
        const clash = (await done(tx.objectStore('allocations').getAll())).filter((l) => l.tagIds.filter((id) => inGroup.has(id)).length > 1).length;
        if (clash) throw new StoreError(`${clash} marked transaction${clash === 1 ? '' : 's'} already hold more than one tag from "${group.name}". Fix those first.`);
      }
      await done(groups.put({ ...group, exclusive: !!exclusive }));
      await finished(tx);
    } catch (e) { try { tx.abort(); } catch { /* done */ } throw e; }
  }

  async people() { return (await done(this.db.transaction('people').objectStore('people').getAll())).sort((a, b) => a.id - b.id); }

  async addPerson(name) {
    name = cleanName(name, 'person');
    const tx = this.db.transaction('people', 'readwrite');
    const os = tx.objectStore('people');
    if ((await done(os.getAll())).some((p) => p.name.toLowerCase() === name.toLowerCase())) { tx.abort(); throw new StoreError(`"${name}" is already in your list.`); }
    const id = await done(os.add({ name, builtin: false }));
    await finished(tx);
    return id;
  }

  // ---- marking ------------------------------------------------------------------------
  /** Every transaction with its account and marking lines, newest first. Filtering happens in ledger.js. */
  async ledgerRows() {
    const tx = this.db.transaction(['accounts', 'transactions', 'allocations']);
    const accounts = new Map((await done(tx.objectStore('accounts').getAll())).map((a) => [a.id, a]));
    const byTxn = new Map();
    for (const l of await done(tx.objectStore('allocations').getAll())) {
      if (!byTxn.has(l.transactionId)) byTxn.set(l.transactionId, []);
      byTxn.get(l.transactionId).push(l);
    }
    return (await done(tx.objectStore('transactions').getAll())).map((t) => {
      const lines = byTxn.get(t.id) ?? [];
      return { ...t, accountName: accounts.get(t.accountId)?.name ?? '', lines, reviewed: lines.length > 0 && lines.every((l) => l.reviewed) };
    });
  }

  /**
   * Save the marking lines of one transaction (replacing any earlier ones). Validates every rule from
   * PLAN.md section 5 first. A Refund inherits category, beneficiary and tags from the original.
   */
  async saveMarking(txnId, lines, { reviewed = false } = {}) {
    const tx = this.db.transaction(['transactions', 'allocations', 'tagGroups', 'tags', 'people'], 'readwrite');
    try {
      const txn = await done(tx.objectStore('transactions').get(txnId));
      if (!txn) throw new StoreError('That transaction no longer exists.');
      const marks = tx.objectStore('allocations');
      const prepared = [];
      for (const raw of lines) {
        let line = { ...raw, amountPaise: raw.amountPaise ?? txn.amountPaise };
        if (line.flow === 'Refund' && line.refundOf) {
          const original = await done(marks.index('transactionId').getAll(line.refundOf));
          const source = original.find((l) => l.flow === 'Expense');
          if (!source) throw new StoreError('Mark the original purchase as an Expense first, so the refund can inherit its category and tags.');
          line = { ...line, category: source.category, beneficiary: source.beneficiary, tagIds: [...source.tagIds] };
        }
        prepared.push(normalizeLine(line));
      }
      const ctx = {
        txn,
        tagsById: new Map((await done(tx.objectStore('tags').getAll())).map((t) => [t.id, t])),
        groupsById: new Map((await done(tx.objectStore('tagGroups').getAll())).map((g) => [g.id, g])),
        peopleById: new Map((await done(tx.objectStore('people').getAll())).map((p) => [p.id, p])),
      };
      const errors = validateLines(prepared, ctx);
      if (errors.length) throw new ValidationError(errors);
      for (const key of await done(marks.index('transactionId').getAllKeys(txnId))) await done(marks.delete(key));
      const now = new Date().toISOString();
      for (const l of prepared) {
        await done(marks.add({
          transactionId: txnId, amountPaise: l.amountPaise, flow: l.flow, category: l.category ?? null, beneficiary: l.beneficiary ?? null,
          personId: l.personId ?? null, tagIds: l.tagIds, refundOf: l.refundOf ?? null, refundOriginalUnknown: !!l.refundOriginalUnknown,
          reviewed: !!reviewed, updatedAt: now,
        }));
      }
      await finished(tx);
    } catch (e) { try { tx.abort(); } catch { /* done */ } throw e; }
  }

  /** Mark a transaction as checked, or put it back in the queue. It must already have a marking. */
  async setReviewed(txnId, reviewed) {
    const tx = this.db.transaction('allocations', 'readwrite');
    try {
      const marks = tx.objectStore('allocations');
      const lines = await done(marks.index('transactionId').getAll(txnId));
      if (!lines.length) throw new StoreError('Mark this transaction first.');
      for (const l of lines) await done(marks.put({ ...l, reviewed: !!reviewed }));
      await finished(tx);
    } catch (e) { try { tx.abort(); } catch { /* done */ } throw e; }
  }

  /** Remove a transaction's marking (the raw transaction is untouched). */
  async clearMarking(txnId) {
    const tx = this.db.transaction('allocations', 'readwrite');
    const marks = tx.objectStore('allocations');
    for (const key of await done(marks.index('transactionId').getAllKeys(txnId))) await done(marks.delete(key));
    await finished(tx);
  }
}

function cleanName(value, what) {
  const name = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (!name) throw new StoreError(`Give the ${what} a name.`);
  if (name.length > 40) throw new StoreError(`The ${what} name is too long (40 characters at most).`);
  return name;
}

export { LEDGER };
