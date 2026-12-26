// Validation of a backup file before it is allowed to replace anything. A backup is just JSON
// anyone could have edited or damaged, so nothing is trusted: every record is checked, only
// known fields are copied (an unexpected "__proto__" or extra key goes nowhere), and every link
// (transaction -> account, tag -> group, ...) must resolve. Restore either completes or changes nothing.

import { StoreError } from './errors.js';

export const BACKUP_FORMAT = 'finance-tracker-backup';
export const MAX_BACKUP_BYTES = 200 * 1024 * 1024;

const isInt = (v) => Number.isSafeInteger(v);
const isIntOrNull = (v) => v === null || v === undefined || isInt(v);
const isStr = (v) => typeof v === 'string';
const isIso = (v) => isStr(v) && /^\d{4}-\d{2}-\d{2}$/.test(v);
const bad = (what) => { throw new StoreError(`This backup file can't be restored: ${what}. Nothing was changed.`); };

const pick = (obj, keys) => Object.fromEntries(keys.filter((k) => obj[k] !== undefined).map((k) => [k, obj[k]]));

const ACCOUNT_TYPES = ['bank', 'credit_card', 'wallet', 'cash', 'memo'];
const FLOWS = ['Expense', 'Income', 'Investment', 'Transfer', 'Lent', 'Borrowed', 'Settlement', 'Refund'];
const BENEFICIARIES = ['Self', 'Family', 'Household', 'Others'];

const FIELDS = {
  accounts: ['id', 'name', 'type', 'institution', 'parserKey', 'passwordProtected', 'openingBalancePaise', 'linkedBankAccountId',
    'closingBalancePaise', 'lastTxnDate', 'createdAt'],
  batches: ['id', 'accountId', 'fileName', 'status', 'periodStart', 'periodEnd', 'rowCount', 'duplicateCount', 'createdAt'],
  transactions: ['id', 'accountId', 'batchId', 'date', 'time', 'amountPaise', 'description', 'balancePaise', 'reference', 'paymentMode', 'vendorName'],
  allocations: ['id', 'transactionId', 'amountPaise', 'flow', 'category', 'beneficiary', 'personId', 'tagIds', 'refundOf',
    'refundOriginalUnknown', 'reviewed', 'updatedAt'],
  tagGroups: ['id', 'name', 'exclusive'],
  tags: ['id', 'groupId', 'name'],
  people: ['id', 'name', 'builtin'],
};

/** Returns clean records for every store, or throws a StoreError that says what is wrong. */
export function validateBackup(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) bad('it is not a backup file');
  if (data.format !== BACKUP_FORMAT) bad('it was not made by this app');
  if (![1, 2].includes(data.version)) bad(`it is version ${String(data.version)}, which this app doesn't know`);

  const out = {};
  for (const name of Object.keys(FIELDS)) {
    const list = data[name] ?? (data.version === 1 && ['allocations', 'tagGroups', 'tags', 'people'].includes(name) ? [] : null);
    if (!Array.isArray(list)) bad(`the "${name}" section is missing`);
    out[name] = list.map((rec, i) => {
      if (!rec || typeof rec !== 'object' || Array.isArray(rec)) bad(`${name} entry ${i + 1} is not a record`);
      if (!isInt(rec.id) || rec.id < 1) bad(`${name} entry ${i + 1} has no valid id`);
      return pick(rec, FIELDS[name]);
    });
    const ids = new Set(out[name].map((r) => r.id));
    if (ids.size !== out[name].length) bad(`the "${name}" section has repeated ids`);
    out[name].ids = ids;
  }
  const { accounts, batches, transactions, allocations, tagGroups, tags, people } = out;

  for (const a of accounts) {
    if (!isStr(a.name) || !a.name.trim() || a.name.length > 60) bad(`account ${a.id} has an invalid name`);
    if (!ACCOUNT_TYPES.includes(a.type)) bad(`account ${a.id} has an unknown type`);
    for (const k of ['openingBalancePaise', 'closingBalancePaise']) if (!isIntOrNull(a[k])) bad(`account ${a.id} has a non-integer ${k}`);
    if (a.linkedBankAccountId != null && !out.accounts.ids.has(a.linkedBankAccountId)) bad(`account ${a.id} links to a missing account`);
  }
  for (const b of batches) {
    if (!accounts.ids.has(b.accountId)) bad(`import ${b.id} belongs to a missing account`);
    if (!['committed', 'undone'].includes(b.status)) bad(`import ${b.id} has an unknown status`);
  }
  for (const t of transactions) {
    if (!accounts.ids.has(t.accountId)) bad(`transaction ${t.id} belongs to a missing account`);
    if (!batches.ids.has(t.batchId)) bad(`transaction ${t.id} belongs to a missing import`);
    if (!isIso(t.date)) bad(`transaction ${t.id} has an invalid date`);
    if (!isInt(t.amountPaise)) bad(`transaction ${t.id} has a non-integer amount`);
    if (!isIntOrNull(t.balancePaise)) bad(`transaction ${t.id} has a non-integer balance`);
    if (t.description != null && !isStr(t.description)) bad(`transaction ${t.id} has an invalid description`);
  }
  for (const g of tagGroups) if (!isStr(g.name) || !g.name.trim()) bad(`tag group ${g.id} has no name`);
  for (const t of tags) {
    if (!tagGroups.ids.has(t.groupId)) bad(`tag ${t.id} belongs to a missing group`);
    if (!isStr(t.name) || !t.name.trim()) bad(`tag ${t.id} has no name`);
  }
  for (const p of people) if (!isStr(p.name) || !p.name.trim()) bad(`person ${p.id} has no name`);
  for (const l of allocations) {
    if (!transactions.ids.has(l.transactionId)) bad(`marking ${l.id} belongs to a missing transaction`);
    if (!isInt(l.amountPaise)) bad(`marking ${l.id} has a non-integer amount`);
    if (!FLOWS.includes(l.flow)) bad(`marking ${l.id} has an unknown flow`);
    if (l.beneficiary != null && !BENEFICIARIES.includes(l.beneficiary)) bad(`marking ${l.id} has an unknown beneficiary`);
    if (l.personId != null && !people.ids.has(l.personId)) bad(`marking ${l.id} points to a missing person`);
    if (l.refundOf != null && !transactions.ids.has(l.refundOf)) bad(`marking ${l.id} refunds a missing transaction`);
    l.tagIds = Array.isArray(l.tagIds) ? l.tagIds : [];
    for (const id of l.tagIds) if (!tags.ids.has(id)) bad(`marking ${l.id} uses a missing tag`);
  }
  for (const k of Object.keys(out)) delete out[k].ids;
  return { ...out, version: data.version };
}
