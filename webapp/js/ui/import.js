import { html } from '../html.js';
import { ImportBlocked, StoreError } from '../store.js';
import { PARSERS, ParsingError, parseStatement } from '../parsers/index.js';
import { formatDate } from '../dates.js';
import { formatINR } from '../money.js';
import * as ui from '../ui.js';

const MAX_BYTES = 25 * 1024 * 1024;
const STEPS = ['1. Upload file', '2. Preview and check', '3. Summary'];

// Everything the flow needs between renders. It holds the parsed rows of one preview,
// never the file's bytes and never the password.
let state = { step: 1, accountId: null, error: null, notice: null };
export const resetImportFlow = () => { state = { step: 1, accountId: state.accountId, error: null, notice: null }; };
const reset = (extra = {}) => { state = { step: 1, accountId: state.accountId, error: null, notice: null, ...extra }; };

const importable = (accounts) => accounts.filter((a) => a.type !== 'memo' && PARSERS[a.parserKey]);

function stepper(step) {
  return html`<ol class="inline-flex items-center gap-2 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low p-1" aria-label="Import steps">
    ${STEPS.map((text, i) => html`<li ${i + 1 === step ? html`aria-current="step"` : ''} class="px-3 py-1.5 rounded-sm font-label text-label-sm ${i + 1 === step
      ? 'bg-light-primary-container text-light-on-primary-container dark:bg-dark-primary-container dark:text-dark-on-primary-container'
      : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'}">${text}</li>`)}
  </ol>`;
}

function uploadStep(accounts) {
  if (!accounts.length) {
    return html`<section class="${ui.card} p-6 flex flex-col items-start gap-3">
      <p class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">Add an account first</p>
      <p class="${ui.hint}">An import goes into an account, and the account needs a statement format (Kotak, RBL or Bank of Baroda).</p>
      <a href="#/accounts" class="${ui.btnPrimary}">Go to Accounts</a></section>`;
  }
  const selected = state.accountId ?? accounts[0].id;
  return html`<section class="${ui.card} p-6 flex flex-col gap-5">
  <form id="upload-form" class="flex flex-col gap-5" novalidate>
    <div class="grid grid-cols-1 md:grid-cols-2 gap-5">
      <div class="flex flex-col gap-1.5">
        <label for="import-account" class="${ui.label}">Account</label>
        <select id="import-account" class="${ui.input}" required>
          ${accounts.map((a) => html`<option value="${a.id}" data-password="${a.passwordProtected ? 1 : 0}" ${a.id === selected ? html`selected` : ''}>${a.name} · Balance ${a.closingBalancePaise != null ? formatINR(a.closingBalancePaise) : 'not set'} · Last imported ${formatDate(a.lastTxnDate)}</option>`)}
        </select>
      </div>
      <div class="flex flex-col gap-1.5">
        <label for="pdf-password" class="${ui.label}">Statement password (optional)</label>
        <input id="pdf-password" type="password" autocomplete="off" placeholder="Enter the PDF password if the file is protected" class="${ui.input}">
        <span id="password-note" class="${ui.hint}">Not stored. Used only to open this file.</span>
      </div>
    </div>
    <div id="dropzone" class="rounded-md border-2 border-dashed border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container p-10 text-center flex flex-col items-center gap-3">
      <span class="text-light-primary dark:text-dark-primary">${ui.icon('upload_file', 32)}</span>
      <div>
        <p class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">Drop your bank or credit card statement here</p>
        <p class="${ui.hint}">PDF or CSV, up to 25 MB. It is read in this browser and never uploaded anywhere.</p>
      </div>
      <input id="statement-file" type="file" accept=".pdf,.csv" class="font-body text-body-sm">
      <p id="file-name" hidden class="font-label text-label-lg text-light-primary dark:text-dark-primary"></p>
    </div>
    <div class="flex justify-end"><button id="preview-btn" type="submit" class="${ui.btnPrimary}">Preview import</button></div>
  </form></section>`;
}

function previewStep() {
  const { preview, account, fileName } = state;
  const blocking = preview.issues.length > 0;
  const rows = preview.newRows.map((t, i) => [t, preview.checks[i] ?? null]);
  return html`<section class="${ui.card} p-6 flex flex-col gap-5">
  <div class="flex items-center justify-between gap-4 flex-wrap">
    <div>
      <h2 class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">Preview: <span class="font-mono text-mono-sm">${fileName}</span></h2>
      <p class="${ui.hint}">Into ${account.name}. Nothing has been saved yet. Review the counts and the balance check before confirming.</p>
    </div>
    <div class="flex items-center gap-3">
      ${ui.chip(`${preview.newRows.length} new rows`, preview.newRows.length ? 'income' : 'neutral')}
      ${ui.chip(`${preview.duplicateRows.length} already imported`, 'neutral')}
      ${ui.chip(blocking ? `${preview.issues.length} problem${preview.issues.length === 1 ? '' : 's'}` : 'No problems', blocking ? 'error' : 'income')}
    </div>
  </div>
  ${preview.issues.map((issue, i) => ui.banner('error', i === 0 && preview.chain ? 'Check failed' : 'Cannot import', issue))}
  ${preview.warnings.map((w) => ui.banner('warning', 'Note', w))}
  ${rows.length ? html`
  <div class="rounded border border-light-outline-variant dark:border-dark-outline-variant overflow-x-auto">
    <table class="w-full text-left">
      <thead class="bg-light-surface-container-low dark:bg-dark-surface-container"><tr>
        <th class="${ui.th}">Date</th><th class="${ui.th}">Raw narration</th><th class="${ui.th} text-right">Amount</th>
        <th class="${ui.th} text-right">Expected balance</th><th class="${ui.th} text-right">Statement balance</th><th class="${ui.th}"><span class="sr-only">Check</span></th>
      </tr></thead>
      <tbody>${rows.slice(0, 200).map(([t, c]) => html`
        <tr class="border-t border-light-outline-variant dark:border-dark-outline-variant ${c && c.matches === false ? 'bg-light-error-container/50 dark:bg-dark-error-container/40' : ''}">
          <td class="px-3 py-2.5 font-body text-body-md tabular-nums whitespace-nowrap">${formatDate(t.date)}</td>
          <td class="px-3 py-2.5 font-mono text-mono-sm text-light-on-surface-variant dark:text-dark-on-surface-variant break-all">${t.description || '(no description)'}</td>
          <td class="px-3 py-2.5 font-body text-body-md text-right whitespace-nowrap">${ui.money(t.amountPaise)}</td>
          <td class="px-3 py-2.5 font-body text-body-md text-right whitespace-nowrap">${ui.plainMoney(c ? c.expectedPaise : null)}</td>
          <td class="px-3 py-2.5 font-body text-body-md text-right whitespace-nowrap">${ui.plainMoney(c ? c.actualPaise : null)}</td>
          <td class="px-3 py-2.5 whitespace-nowrap">
            ${c && c.matches === true ? html`<span class="text-light-income dark:text-dark-income" title="Balance matches">${ui.icon('check_circle', 18)}</span><span class="sr-only">Balance matches</span>` : ''}
            ${c && c.matches === false ? html`<span class="text-light-error dark:text-dark-error" title="Balance does not match">${ui.icon('error', 18)}</span><span class="sr-only">Balance does not match</span>` : ''}
          </td></tr>`)}</tbody>
    </table>
  </div>
  ${rows.length > 200 ? html`<p class="${ui.hint}">Showing the first 200 of ${rows.length} new rows. All of them are checked and imported.</p>` : ''}` : ''}
  <div class="flex items-center justify-between gap-3 flex-wrap">
    <button type="button" id="choose-other" class="${ui.btnSecondary}">Choose a different file</button>
    <div class="flex items-center gap-3">
      ${blocking && preview.newRows.length ? html`<button type="button" id="import-anyway" class="${ui.btnSecondary}">Import anyway</button>` : ''}
      <button type="button" id="confirm-import" class="${ui.btnPrimary}" ${blocking || !preview.newRows.length ? html`disabled` : ''}>Confirm import</button>
    </div>
  </div></section>`;
}

function summaryStep() {
  const { preview, account, fileName, batchId, forced } = state;
  const n = preview.newRows.length;
  return html`<section class="${ui.card} p-6 flex flex-col gap-5">
  <div class="flex items-start gap-3">
    <span class="text-light-income dark:text-dark-income mt-0.5">${ui.icon('check_circle', 24)}</span>
    <div class="flex flex-col gap-1">
      <h2 class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">${n} transactions imported into ${account.name}</h2>
      <p class="${ui.hint}">${preview.duplicateRows.length} rows were already imported and skipped. Import ${batchId} · <span class="font-mono text-mono-sm">${fileName}</span>.</p>
      ${forced ? html`<p class="font-body text-body-sm text-light-warning dark:text-dark-warning">Imported with ${preview.issues.length} unresolved problem${preview.issues.length === 1 ? '' : 's'}. Check this account's balance on the Accounts page.</p>` : ''}
      <a href="#/transactions" class="font-label text-label-lg text-light-primary dark:text-dark-primary hover:underline pt-1">Review the ${n} new transactions →</a>
    </div>
  </div>
  <div class="flex items-center gap-3 flex-wrap">
    <button type="button" id="import-another" class="${ui.btnPrimary}">Import another file</button>
    <button type="button" id="undo-current" class="${ui.btnDanger}">${ui.icon('undo', 18)}Undo this import</button>
  </div></section>`;
}

function historySection(history) {
  return html`<section class="${ui.card} p-5 flex flex-col gap-3">
  <h2 class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">Import history</h2>
  ${!history.length ? html`<p class="${ui.hint}">No imports yet.</p>` : html`
  <div class="overflow-x-auto"><table class="w-full text-left">
    <thead><tr><th class="${ui.th}">Imported on</th><th class="${ui.th}">File</th><th class="${ui.th}">Account</th><th class="${ui.th}">Period</th>
      <th class="${ui.th} text-right">New rows</th><th class="${ui.th}">Status</th><th class="${ui.th}"><span class="sr-only">Actions</span></th></tr></thead>
    <tbody>${history.map((b) => html`<tr class="border-t border-light-outline-variant dark:border-dark-outline-variant">
      <td class="px-3 py-2.5 font-body text-body-md tabular-nums whitespace-nowrap">${formatDate(b.createdAt.slice(0, 10))}</td>
      <td class="px-3 py-2.5 font-mono text-mono-sm break-all">${b.fileName ?? ''}</td>
      <td class="px-3 py-2.5 font-body text-body-md">${b.accountName}</td>
      <td class="px-3 py-2.5 font-body text-body-sm tabular-nums whitespace-nowrap">${formatDate(b.periodStart)} to ${formatDate(b.periodEnd)}</td>
      <td class="px-3 py-2.5 font-body text-body-md tabular-nums text-right">${b.rowCount}</td>
      <td class="px-3 py-2.5">${ui.chip(b.status === 'committed' ? 'Committed' : 'Undone', b.status === 'committed' ? 'income' : 'neutral')}</td>
      <td class="px-3 py-2.5 text-right">${b.canUndo ? html`<button type="button" data-undo="${b.id}" class="font-label text-label-lg text-light-error dark:text-dark-error hover:underline">Undo</button>` : ''}</td>
    </tr>`)}</tbody></table></div>
  <p class="${ui.hint}">Only the latest import of an account can be undone, because later imports build on it.</p>`}
  </section>`;
}

const friendly = (err) => {
  if (err instanceof ParsingError || err instanceof StoreError || err instanceof ImportBlocked) return err.message;
  console.error(err);                       // never contains the file contents or the password
  return 'Something went wrong reading this file. Nothing was saved.';
};

export async function importView({ store, rerender }) {
  const accounts = importable(await store.accountSummaries());
  const history = await store.history();
  const { step } = state;
  const error = state.error; const notice = state.notice;
  state.error = null; state.notice = null;

  const view = html`
<div class="flex items-center justify-between gap-4 flex-wrap">
  <h1 class="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">Import statement</h1>
  ${stepper(step)}
</div>
${error ? ui.banner('error', error) : ''}
${notice ? ui.banner('success', notice) : ''}
${step === 1 ? uploadStep(accounts) : step === 2 ? previewStep() : summaryStep()}
${historySection(history)}`;

  const undo = async (batchId) => {
    try { await store.undoImport(batchId); reset({ notice: 'Import undone. The account balance was restored.' }); }
    catch (err) { state.error = friendly(err); }
    rerender();
  };

  const bind = (root) => {
    root.querySelectorAll('[data-undo]').forEach((b) => b.addEventListener('click', () => undo(Number(b.dataset.undo))));
    root.querySelector('#undo-current')?.addEventListener('click', () => undo(state.batchId));
    root.querySelector('#choose-other')?.addEventListener('click', () => { reset(); rerender(); });
    root.querySelector('#import-another')?.addEventListener('click', () => { reset(); rerender(); });

    const commit = (allowIssues) => async () => {
      try {
        const batchId = await store.commitImport(state.preview, { allowIssues });
        if (batchId === null) { reset({ notice: 'Nothing new to import.' }); }
        else { state = { ...state, step: 3, batchId, forced: allowIssues && state.preview.issues.length > 0 }; }
      } catch (err) { state.error = friendly(err); if (!(err instanceof ImportBlocked)) reset({ error: state.error }); }
      rerender();
    };
    root.querySelector('#confirm-import')?.addEventListener('click', commit(false));
    root.querySelector('#import-anyway')?.addEventListener('click', commit(true));

    const form = root.querySelector('#upload-form');
    if (!form) return;
    const select = form.querySelector('#import-account');
    const note = form.querySelector('#password-note');
    const syncNote = () => {
      const flagged = select.selectedOptions[0]?.dataset.password === '1';
      note.textContent = flagged ? 'This account is marked password protected. Enter the password. It is not stored.' : 'Not stored. Used only to open this file.';
    };
    select.addEventListener('change', () => { state.accountId = Number(select.value); syncNote(); }); syncNote();

    const drop = form.querySelector('#dropzone');
    const fileInput = form.querySelector('#statement-file');
    const fileName = form.querySelector('#file-name');
    const showName = () => { if (fileInput.files.length) { fileName.textContent = fileInput.files[0].name; fileName.hidden = false; } };
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('ring-2', 'ring-light-primary'); }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('ring-2', 'ring-light-primary'); }));
    drop.addEventListener('drop', (e) => { if (e.dataTransfer?.files.length) { fileInput.files = e.dataTransfer.files; showName(); } });
    fileInput.addEventListener('change', showName);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const file = fileInput.files[0];
      if (!file) { state.error = 'Choose a statement file first.'; return rerender(); }
      const accountId = Number(select.value);
      state.accountId = accountId;
      const passwordInput = form.querySelector('#pdf-password');
      let password = passwordInput.value || null;
      passwordInput.value = '';                                   // gone from the page as soon as it is read
      const button = form.querySelector('#preview-btn');
      button.disabled = true; button.textContent = 'Reading…';
      try {
        if (file.size > MAX_BYTES) throw new ParsingError('That file is larger than 25 MB.');
        const bytes = new Uint8Array(await file.arrayBuffer());
        const account = await store.getAccount(accountId);
        const statement = await parseStatement({
          key: account.parserKey, fileName: file.name, bytes, password,
          startBalancePaise: await store.chainStartFor(accountId),
        });
        password = null;
        const preview = await store.preview(accountId, statement, file.name);
        state = { step: 2, accountId, error: null, notice: null, preview, account, fileName: file.name };
      } catch (err) { password = null; state.error = friendly(err); }
      rerender();
    });
  };
  return { html: view, bind };
}
