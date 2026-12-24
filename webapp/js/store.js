// Storage in the browser's own IndexedDB: nothing leaves this device.
//
// Raw transaction fields are never edited. This module deliberately has no "update
// transaction" function, and the only way rows leave is undoing the latest import batch.
// (SQLite gave us a database trigger for this; IndexedDB has none, so it is enforced by
// this being the only door to the data.)

import { LEDGER, chainStart, previewImport } from './importer.js';

export const ACCOUNT_TYPES = [
  ['bank', 'Bank account'], ['credit_card', 'Credit card'], ['wallet', 'Wallet'], ['cash', 'Cash'],
];
const DB_VERSION = 1;

export class ImportBlocked extends Error {}
export class StoreError extends Error {}   // message is safe to show to the person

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
    request.onupgradeneeded = () => {
      const d = request.result;
      d.createObjectStore('accounts', { keyPath: 'id', autoIncrement: true });
      const batches = d.createObjectStore('batches', { keyPath: 'id', autoIncrement: true });
      batches.createIndex('accountId', 'accountId');
      const txns = d.createObjectStore('transactions', { keyPath: 'id', autoIncrement: true });
      txns.createIndex('accountId', 'accountId');
      txns.createIndex('batchId', 'batchId');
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
    const tx = this.db.transaction(['accounts', 'batches', 'transactions'], 'readwrite');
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

  /** Everything, as plain data, for a backup file. Contains financial data: keep it private. */
  async exportAll() {
    const tx = this.db.transaction(['accounts', 'batches', 'transactions']);
    return {
      format: 'finance-tracker-backup', version: 1, exportedAt: new Date().toISOString(),
      accounts: await done(tx.objectStore('accounts').getAll()),
      batches: await done(tx.objectStore('batches').getAll()),
      transactions: await done(tx.objectStore('transactions').getAll()),
    };
  }
}

export { LEDGER };
