import { html } from '../html.js';
import { ACCOUNT_TYPES, StoreError } from '../store.js';
import { PARSERS, parserKeys } from '../parsers/index.js';
import { formatINR, rupeesToPaise } from '../money.js';
import { MAX_BACKUP_BYTES } from '../backup.js';
import { formatDate } from '../dates.js';
import * as ui from './../ui.js';

const TYPE_NAMES = { bank: 'Bank account', credit_card: 'Credit card', wallet: 'Wallet', cash: 'Cash', memo: 'Memo' };
let flash = null;   // { kind, title, text } shown once after an action

function statusChip(a) {
  switch (a.status) {
    case 'ok': return ui.chip('Reconciled', 'income');
    case 'mismatch': return ui.chip(`Mismatch ${formatINR(Math.abs(a.diff))}`, 'error');
    case 'empty': return ui.chip('No transactions yet', 'neutral');
    case 'no_opening': return ui.chip('Opening balance not set', 'warning');
    default: return ui.chip('No running balance', 'neutral');
  }
}

function accountCard(a) {
  return html`
  <article class="${ui.card} p-5 flex flex-col gap-3 ${a.status === 'memo' ? 'opacity-80' : ''}">
    <div class="flex items-start justify-between gap-3">
      <div>
        <h2 class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">${a.name}</h2>
        <p class="${ui.hint}">${TYPE_NAMES[a.type]}${a.institution ? ` · ${a.institution}` : ''}</p>
      </div>
      ${a.passwordProtected ? html`<span class="${ui.muted}" title="Password protected statements">${ui.icon('lock', 18)}<span class="sr-only">Password protected statements</span></span>` : ''}
    </div>
    ${a.status === 'memo'
      ? html`<p class="${ui.hint}">For entries with no bank movement, such as a friend paying for you. Not part of any balance.</p>`
      : html`
      <div>
        <p class="${ui.hint}">Balance after last import</p>
        <p class="font-display text-display-md text-light-on-surface dark:text-dark-on-surface">${ui.plainMoney(a.closingBalancePaise)}</p>
      </div>
      <div class="flex flex-wrap gap-2 items-center">
        ${statusChip(a)}
        ${a.parserKey ? ui.chip(PARSERS[a.parserKey]?.label ?? a.parserKey, 'primary') : ui.chip('No statement format', 'warning')}
      </div>
      <dl class="grid grid-cols-2 gap-2 ${ui.hint}">
        <div><dt>Last imported</dt><dd class="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">${formatDate(a.lastTxnDate)}</dd></div>
        <div><dt>Transactions</dt><dd class="font-label text-label-lg tabular-nums text-light-on-surface dark:text-dark-on-surface">${a.txnCount}</dd></div>
        ${a.linkedName ? html`<div class="col-span-2"><dt>Linked to</dt><dd class="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">${a.linkedName}</dd></div>` : ''}
        <div class="col-span-2"><dt>Opening balance</dt><dd class="font-label text-label-lg text-light-on-surface dark:text-dark-on-surface">${a.openingBalancePaise != null ? formatINR(a.openingBalancePaise) : 'not set'}</dd></div>
      </dl>
      ${a.txnCount === 0 ? html`<details class="${ui.hint}"><summary class="cursor-pointer font-label text-label-lg text-light-primary dark:text-dark-primary">Change opening balance</summary>
        <form data-opening="${a.id}" class="flex gap-2 pt-2" novalidate>
          <input name="opening" inputmode="decimal" placeholder="For example: 12345.67" aria-label="Opening balance for ${a.name}" class="${ui.input}">
          <button type="submit" class="${ui.btnSecondary}">Save</button></form>
        <span>Leave it empty to clear. It can only be changed before the first import.</span></details>` : ''}`}
  </article>`;
}

export async function accountsView({ store, rerender }) {
  const accounts = await store.accountSummaries();
  const banks = accounts.filter((a) => a.type === 'bank');
  const shown = flash; flash = null;

  const view = html`
<div class="flex items-center justify-between gap-4 flex-wrap">
  <h1 class="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">Accounts</h1>
  <a href="#add-account" id="jump-add" class="${ui.btnPrimary}">${ui.icon('add', 18)}Add account</a>
</div>
${shown ? ui.banner(shown.kind, shown.title, shown.text) : ''}

<section class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4" aria-label="Your accounts">${accounts.map(accountCard)}</section>

<section id="add-account" class="${ui.card} p-6 flex flex-col gap-5">
  <h2 class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">Add account</h2>
  <form id="account-form" class="flex flex-col gap-5" novalidate>
    <div class="grid grid-cols-1 md:grid-cols-2 gap-5">
      <div class="flex flex-col gap-1.5">
        <label for="account-name" class="${ui.label}">Name</label>
        <input id="account-name" name="name" required maxlength="60" placeholder="For example: Kotak Savings" class="${ui.input}">
      </div>
      <div class="flex flex-col gap-1.5">
        <label for="account-type" class="${ui.label}">Type</label>
        <select id="account-type" name="type" class="${ui.input}">${ACCOUNT_TYPES.map(([v, t]) => html`<option value="${v}">${t}</option>`)}</select>
      </div>
      <div class="flex flex-col gap-1.5">
        <label for="account-institution" class="${ui.label}">Institution (optional)</label>
        <input id="account-institution" name="institution" maxlength="60" placeholder="For example: Kotak Mahindra Bank" class="${ui.input}">
        <span class="${ui.hint}">The name only. Do not enter an account number.</span>
      </div>
      <div class="flex flex-col gap-1.5">
        <label for="account-parser" class="${ui.label}">Statement format</label>
        <select id="account-parser" name="parser" class="${ui.input}">
          <option value="">None yet</option>
          ${parserKeys().map((k) => html`<option value="${k}">${PARSERS[k].label}</option>`)}
        </select>
        <span class="${ui.hint}">Amazon ICICI card and Bank of Baroda PDF statements are not supported yet.</span>
      </div>
      <div class="flex flex-col gap-1.5">
        <label for="account-opening" class="${ui.label}">Opening balance (₹)</label>
        <input id="account-opening" name="opening" inputmode="decimal" placeholder="For example: 12345.67" class="${ui.input}">
        <span class="${ui.hint}">The balance just before the first transaction of the first statement you will import. It lets the import catch a gap before that statement.</span>
      </div>
      <div id="linked-wrap" hidden class="flex flex-col gap-1.5">
        <label for="account-linked" class="${ui.label}">Pays its bill from</label>
        <select id="account-linked" name="linked" class="${ui.input}">
          <option value="">Choose a bank account</option>
          ${banks.map((b) => html`<option value="${b.id}">${b.name}</option>`)}
        </select>
        <span class="${ui.hint}">So the bill payment is a transfer and the purchases are the spending.</span>
      </div>
    </div>
    <label class="inline-flex items-start gap-3">
      <input type="checkbox" name="password_protected" class="mt-0.5 rounded border-light-outline text-light-primary focus:ring-light-primary">
      <span><span class="${ui.label}">Statements are password protected</span><br><span class="${ui.hint}">Only a flag is saved. You are asked for the password at each import, and it is never stored.</span></span>
    </label>
    <div id="account-error"></div>
    <div class="flex justify-end"><button type="submit" class="${ui.btnPrimary}">Add account</button></div>
  </form>
</section>

<section class="${ui.card} p-6 flex flex-col gap-3">
  <h2 class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">Backup</h2>
  <p class="${ui.hint}">Your data lives only in this browser on this device. Download a backup file now and then. It contains all your transactions, so keep it somewhere private.</p>
  <div class="flex flex-wrap gap-3 items-center">
    <button id="backup-btn" type="button" class="${ui.btnSecondary}">${ui.icon('download', 18)}Download backup</button>
    <label class="${ui.btnSecondary} cursor-pointer">${ui.icon('upload_file', 18)}Restore from backup
      <input id="restore-file" type="file" accept=".json,application/json" class="sr-only"></label>
  </div>
  <p class="${ui.hint}">Restoring replaces everything currently in this browser with the file's contents. A file that fails any check is refused and nothing changes.</p>
</section>`;

  const bind = (root) => {
    const typeSel = root.querySelector('#account-type');
    const linked = root.querySelector('#linked-wrap');
    const sync = () => { linked.hidden = typeSel.value !== 'credit_card'; };
    typeSel.addEventListener('change', sync); sync();

    root.querySelector('#jump-add').addEventListener('click', (e) => {
      e.preventDefault();
      root.querySelector('#add-account').scrollIntoView({ block: 'start' });
      root.querySelector('#account-name').focus();
    });

    root.querySelector('#account-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const showError = (text) => { root.querySelector('#account-error').innerHTML = ui.banner('error', 'The account was not added', text).s; };
      const openingText = String(f.get('opening') ?? '').trim();
      const opening = rupeesToPaise(openingText);
      if (openingText && opening === null) return showError('The opening balance is not a number. Use digits and an optional decimal point, for example 12345.67.');
      try {
        await store.addAccount({
          name: f.get('name'), type: f.get('type'), institution: f.get('institution') ?? '', parserKey: f.get('parser') ?? '',
          passwordProtected: f.get('password_protected') === 'on', openingBalancePaise: opening,
          linkedBankAccountId: f.get('linked') ? Number(f.get('linked')) : null,
        }, parserKeys());
        flash = { kind: 'success', title: 'Account added' };
        rerender();
      } catch (err) {
        if (err instanceof StoreError) showError(err.message);
        else { console.error(err); showError('Something went wrong. Nothing was saved.'); }
      }
    });

    root.querySelectorAll('[data-opening]').forEach((form) => form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = String(form.elements.opening.value).trim();
      const value = rupeesToPaise(text);
      try {
        if (text && value === null) throw new StoreError('The opening balance is not a number. Use digits and an optional decimal point.');
        await store.setOpeningBalance(Number(form.dataset.opening), value);
        flash = { kind: 'success', title: 'Opening balance saved' };
      } catch (err) {
        if (!(err instanceof StoreError)) console.error(err);
        flash = { kind: 'error', title: err instanceof StoreError ? err.message : 'Something went wrong. Nothing was changed.' };
      }
      rerender();
    }));

    root.querySelector('#restore-file').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        if (file.size > MAX_BACKUP_BYTES) throw new StoreError('That file is too large to be a backup of this app.');
        let data;
        try { data = JSON.parse(await file.text()); } catch { throw new StoreError("This file isn't a backup: it can't be read as JSON. Nothing was changed."); }
        if (!window.confirm(`Replace everything in this browser with the contents of "${file.name}"?\n\nYour current accounts, transactions and markings will be removed. Download a backup first if you want to keep them.`)) return;
        const counts = await store.restoreAll(data);
        flash = { kind: 'success', title: 'Backup restored', text: `${Math.max(counts.accounts - 1, 0)} accounts, ${counts.transactions} transactions, ${counts.allocations} markings.` };
      } catch (err) {
        if (!(err instanceof StoreError)) console.error(err);
        flash = { kind: 'error', title: err instanceof StoreError ? err.message : 'Something went wrong. Nothing was changed.' };
      }
      rerender();
    });

    root.querySelector('#backup-btn').addEventListener('click', async () => {
      const data = await store.exportAll();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `finance-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
  };
  return { html: view, bind };
}
