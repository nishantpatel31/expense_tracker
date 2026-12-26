// The four marking fields and the rules that keep them from conflicting (PLAN.md sections 4, 4.1, 5).
// Pure functions, no storage and no screen: the store calls validate before anything is written, and
// the screen calls fieldsFor/flowsFor so a person never sees a field that doesn't apply.

import { formatINR } from './money.js';

export const FLOWS = ['Expense', 'Income', 'Investment', 'Transfer', 'Lent', 'Borrowed', 'Settlement', 'Refund'];
export const DEBIT_FLOWS = ['Expense', 'Investment', 'Transfer', 'Lent', 'Settlement'];     // money out
export const CREDIT_FLOWS = ['Income', 'Transfer', 'Borrowed', 'Settlement', 'Refund'];     // money in
export const BENEFICIARIES = ['Self', 'Family', 'Household', 'Others'];
export const UNASSIGNED_PERSON = 'Unassigned friends';

export const CATEGORIES = {
  Expense: ['Food', 'Groceries', 'Fuel', 'Transport', 'Bills and utilities', 'Housing', 'Health', 'Shopping', 'Entertainment',
    'Education', 'Travel', 'Insurance', 'Fees and interest', 'Gifts', 'Other'],
  Income: ['Salary', 'Interest', 'ROI and dividends', 'Cashback and rewards', 'Side income', 'Other'],
  Investment: ['Mutual funds and SIP', 'Stocks', 'FD and RD', 'Gold', 'Other'],
};
export const TRANSFER_SUBTYPES = ['Own account', 'Credit card bill', 'Cash withdrawal', 'Family', 'Wallet top-up'];

// R required, O optional, A filled from the original (Refund), - not allowed and never shown.
const MATRIX = {
  Expense:    { category: 'R', beneficiary: 'R', tags: 'O', person: '-' },
  Income:     { category: 'R', beneficiary: '-', tags: 'O', person: 'O' },
  Investment: { category: 'R', beneficiary: '-', tags: 'O', person: '-' },
  Transfer:   { category: 'O', beneficiary: '-', tags: 'O', person: 'O' },
  Lent:       { category: '-', beneficiary: '-', tags: 'O', person: 'R' },
  Borrowed:   { category: '-', beneficiary: '-', tags: 'O', person: 'R' },
  Settlement: { category: '-', beneficiary: '-', tags: 'O', person: 'R' },
  Refund:     { category: 'A', beneficiary: 'A', tags: 'A', person: '-' },
};

export const fieldsFor = (flow) => MATRIX[flow] ?? null;
/** Flows a transaction may hold: its direction decides (rule 2). */
export const flowsFor = (amountPaise) => (amountPaise < 0 ? DEBIT_FLOWS : CREDIT_FLOWS);
export const categoriesFor = (flow) => (flow === 'Transfer' ? TRANSFER_SUBTYPES : CATEGORIES[flow] ?? []);
/** Section 13.5: a default that saves a click and never locks the value. */
export const defaultBeneficiary = (category) => (category === 'Groceries' || category === 'Household' ? 'Family' : 'Self');

export const flowCountsAsSpend = (flow) => flow === 'Expense';

/**
 * Keep only the fields that apply to the flow. This is what makes conflicts impossible to store:
 * a Transfer cannot carry a beneficiary, an Investment cannot carry a person.
 */
export function normalizeLine(line) {
  const f = MATRIX[line.flow];
  if (!f) return { ...line };
  const out = { ...line };
  if (f.category === '-') out.category = null;
  if (f.beneficiary === '-') out.beneficiary = null;
  if (f.person === '-') out.personId = null;
  if (line.flow !== 'Refund') { out.refundOf = null; out.refundOriginalUnknown = false; }
  out.tagIds = Array.isArray(out.tagIds) ? [...new Set(out.tagIds)] : [];
  return out;
}

/**
 * @param line  { amountPaise, flow, category, beneficiary, personId, tagIds, refundOf, refundOriginalUnknown }
 * @param ctx   { txn: { id, amountPaise }, tagsById, groupsById, peopleById }  (Maps)
 * @returns list of messages for the person; empty means valid
 */
export function validateLine(line, ctx) {
  const errors = [];
  const { txn } = ctx;
  const f = MATRIX[line.flow];
  if (!f) return ['Choose what happened to this money (the flow).'];
  if (!flowsFor(txn.amountPaise).includes(line.flow)) {
    errors.push(`${txn.amountPaise < 0 ? 'Money going out' : 'Money coming in'} can't be marked as ${line.flow}.`);
    return errors;
  }
  if (f.category === 'R' && !categoriesFor(line.flow).includes(line.category)) errors.push(`Choose a category for this ${line.flow.toLowerCase()}.`);
  if (line.flow === 'Transfer' && line.category != null && !TRANSFER_SUBTYPES.includes(line.category)) errors.push('Choose a valid transfer type.');
  if (f.beneficiary === 'R' && !BENEFICIARIES.includes(line.beneficiary)) errors.push('Choose who benefited (Self, Family, Household or Others).');
  const needsPerson = f.person === 'R' || (line.flow === 'Transfer' && line.category === 'Family');
  if (needsPerson && !ctx.peopleById.has(line.personId)) {
    errors.push(line.flow === 'Transfer' ? 'A transfer to family needs the person it went to.' : `Choose the person for this ${line.flow.toLowerCase()} (or "${UNASSIGNED_PERSON}").`);
  }
  if (f.person !== '-' && line.personId != null && !ctx.peopleById.has(line.personId)) errors.push('That person no longer exists.');
  if (line.flow === 'Refund') {
    if (!line.refundOf && !line.refundOriginalUnknown) errors.push('Link the refund to the original purchase, or mark the original as unknown.');
    if (line.refundOf && line.refundOf === txn.id) errors.push("A refund can't refund itself.");
  }
  const perGroup = new Map();
  for (const id of line.tagIds ?? []) {
    const tag = ctx.tagsById.get(id);
    if (!tag) { errors.push('One of the chosen tags no longer exists.'); continue; }
    perGroup.set(tag.groupId, (perGroup.get(tag.groupId) ?? 0) + 1);
  }
  for (const [groupId, count] of perGroup) {
    const group = ctx.groupsById.get(groupId);
    if (group?.exclusive && count > 1) errors.push(`Choose only one tag from "${group.name}".`);
  }
  return errors;
}

/** Rule 1: lines must add up to the transaction amount exactly, and every line must point the same way. */
export function validateLines(lines, ctx) {
  if (!lines.length) return ['Add at least one line.'];
  const errors = [];
  const sign = Math.sign(ctx.txn.amountPaise);
  lines.forEach((l, i) => {
    if (!Number.isSafeInteger(l.amountPaise) || l.amountPaise === 0 || Math.sign(l.amountPaise) !== sign) {
      errors.push(`Line ${i + 1}: the amount must be a non-zero amount in the same direction as the transaction.`);
    }
    for (const e of validateLine(l, ctx)) errors.push(lines.length > 1 ? `Line ${i + 1}: ${e}` : e);
  });
  const total = lines.reduce((s, l) => s + l.amountPaise, 0);
  if (total !== ctx.txn.amountPaise) {
    errors.push(`The lines add up to ${formatINR(total)} but the transaction is ${formatINR(ctx.txn.amountPaise)}.`);
  }
  return errors;
}

/** One-line description of a marked transaction for lists. */
export function describeMarking(lines) {
  if (!lines?.length) return null;
  if (lines.length > 1) return { flow: 'Split', category: `${lines.length} lines`, beneficiary: null };
  const [l] = lines;
  return { flow: l.flow, category: l.category, beneficiary: l.beneficiary };
}
