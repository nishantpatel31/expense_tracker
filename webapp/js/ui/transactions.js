// Transactions list, review queue and the marking drawer. The queue is the same list with a different
// starting filter and order, so there is one implementation of both.

import { html } from '../html.js';
import * as ui from '../ui.js';
import { StoreError, ValidationError } from '../store.js';
import { BENEFICIARIES, UNASSIGNED_PERSON, categoriesFor, defaultBeneficiary, fieldsFor, flowsFor, normalizeLine } from '../marking.js';
import { countStates, filterLedger, sortLedger, stateOf } from '../ledger.js';
import { formatDate } from '../dates.js';
import { formatINR } from '../money.js';

const PAGE = 100;
const FLOW_KIND = { Expense: 'neutral', Income: 'income', Investment: 'primary', Transfer: 'primary', Lent: 'primary', Borrowed: 'primary', Settlement: 'primary', Refund: 'income' };
const STATUS_LABELS = [['all', 'All'], ['needs', 'Needs marking'], ['marked', 'Marked, not reviewed'], ['reviewed', 'Reviewed']];

const states = {};                      // one per screen, so filters survive going to another page and back
const stateFor = (key, preset) => (states[key] ??= {
  status: preset.status, accountId: '', search: '', from: '', to: '', limit: PAGE,
  openId: null, draft: null, drawerErrors: [], notice: null, error: null, refocus: null,
});

/** Leaving the page closes any open drawer, so coming back never reopens a half-finished marking. */
export const closeDrawers = () => { for (const st of Object.values(states)) { st.openId = null; st.draft = null; st.drawerErrors = []; st.refocus = null; } };

const blankDraft = () => ({ flow: null, category: null, beneficiary: null, personId: null, tagIds: [], refundOf: null, refundOriginalUnknown: false, beneficiaryTouched: false });

function draftFrom(row) {
  if (row.lines.length !== 1) return { ...blankDraft(), isSplit: row.lines.length > 1 };
  const l = row.lines[0];
  return { flow: l.flow, category: l.category, beneficiary: l.beneficiary, personId: l.personId, tagIds: [...l.tagIds],
           refundOf: l.refundOf, refundOriginalUnknown: l.refundOriginalUnknown, beneficiaryTouched: true };
}

/** Switching flow keeps what still applies and drops what doesn't, so nothing stale can be saved. */
function applyFlow(draft, flow, amountPaise) {
  const next = { ...draft, flow };
  if (!categoriesFor(flow).includes(next.category)) next.category = null;
  const f = fieldsFor(flow);
  if (f.beneficiary === 'R' && !next.beneficiary) next.beneficiary = 'Self';
  return normalizeLine({ ...next, amountPaise });
}

const flowChip = (flow) => ui.chip(flow, FLOW_KIND[flow] ?? 'neutral');

function markingCells(row, tagName) {
  if (!row.lines.length) return { flow: ui.chip('Needs marking', 'warning'), category: '', beneficiary: '', tags: '' };
  if (row.lines.length > 1) return { flow: ui.chip(`Split (${row.lines.length})`, 'primary'), category: row.lines.map((l) => l.category ?? l.flow).join(', '), beneficiary: '', tags: '' };
  const [l] = row.lines;
  const showsBeneficiary = fieldsFor(l.flow).beneficiary !== '-';
  return {
    flow: flowChip(l.flow), category: l.category ?? '',
    beneficiary: showsBeneficiary ? l.beneficiary ?? '' : '',          // hidden where the plan says it doesn't apply
    tags: l.tagIds.map(tagName).filter(Boolean).join(', '),
  };
}

function listSection(rows, shown, st, tagName) {
  return html`<div class="rounded border border-light-outline-variant dark:border-dark-outline-variant overflow-x-auto bg-light-surface-container-lowest dark:bg-dark-surface-container-low">
  <table class="w-full text-left">
    <thead class="bg-light-surface-container-low dark:bg-dark-surface-container"><tr>
      <th class="${ui.th}">Date</th><th class="${ui.th}">Raw narration</th><th class="${ui.th}">Account</th>
      <th class="${ui.th} text-right">Amount</th><th class="${ui.th}">Marking</th><th class="${ui.th}">Category</th>
      <th class="${ui.th}">Beneficiary</th><th class="${ui.th}">Tags</th><th class="${ui.th}"><span class="sr-only">Reviewed</span></th>
    </tr></thead>
    <tbody>${shown.map((r) => {
      const c = markingCells(r, tagName);
      return html`<tr data-row="${r.id}" class="border-t border-light-outline-variant dark:border-dark-outline-variant cursor-pointer hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container ${st.openId === r.id ? 'bg-light-primary-container/40 dark:bg-dark-primary-container/30' : ''}">
        <td class="px-3 py-2.5 font-body text-body-md tabular-nums whitespace-nowrap">${formatDate(r.date)}</td>
        <td class="px-3 py-2.5 max-w-[320px]"><button type="button" data-open="${r.id}" class="text-left font-mono text-mono-sm text-light-on-surface dark:text-dark-on-surface break-all hover:underline">${r.description || '(no description)'}</button></td>
        <td class="px-3 py-2.5 font-body text-body-sm whitespace-nowrap ${ui.muted}">${r.accountName}</td>
        <td class="px-3 py-2.5 font-body text-body-md text-right whitespace-nowrap">${ui.money(r.amountPaise)}</td>
        <td class="px-3 py-2.5 whitespace-nowrap">${c.flow}</td>
        <td class="px-3 py-2.5 font-body text-body-sm ${c.category === 'Other' ? 'text-light-warning dark:text-dark-warning font-semibold' : ''}">${c.category}</td>
        <td class="px-3 py-2.5 font-body text-body-sm">${c.beneficiary}</td>
        <td class="px-3 py-2.5 font-body text-body-sm ${ui.muted}">${c.tags}</td>
        <td class="px-3 py-2.5">${stateOf(r) === 'reviewed' ? html`<span class="text-light-income dark:text-dark-income" title="Reviewed">${ui.icon('check_circle', 18)}</span><span class="sr-only">Reviewed</span>` : ''}</td>
      </tr>`;
    })}</tbody>
  </table></div>
  ${rows.length > shown.length ? html`<div class="flex items-center justify-between"><p class="${ui.hint}">Showing ${shown.length} of ${rows.length}.</p>
    <button type="button" id="show-more" class="${ui.btnSecondary}">Show ${Math.min(PAGE, rows.length - shown.length)} more</button></div>` : ''}`;
}

function drawerHtml(row, st, data) {
  const d = st.draft;
  const f = d.flow ? fieldsFor(d.flow) : null;
  const { groups, people, refundOptions } = data;
  const flows = flowsFor(row.amountPaise);
  const errs = st.drawerErrors;
  const field = (labelText, body, required) => html`<div class="flex flex-col gap-1.5"><span class="${ui.label}">${labelText}${required ? html` <span class="text-light-error dark:text-dark-error" aria-hidden="true">*</span><span class="sr-only">(required)</span>` : ''}</span>${body}</div>`;
  const needsPerson = f && (f.person === 'R' || (d.flow === 'Transfer' && d.category === 'Family'));

  return html`
<div class="fixed inset-0 z-30 bg-black/40" id="drawer-overlay"></div>
<aside id="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title" class="fixed top-0 right-0 bottom-0 z-40 w-full max-w-[460px] flex flex-col bg-light-surface-container-lowest dark:bg-dark-surface-container-low border-l border-light-outline-variant dark:border-dark-outline-variant shadow-xl">
  <div class="px-5 py-4 border-b border-light-outline-variant dark:border-dark-outline-variant flex items-start justify-between gap-3">
    <div class="flex flex-col gap-1 min-w-0">
      <h2 id="drawer-title" tabindex="-1" class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">Mark this transaction</h2>
      <p class="${ui.hint}">${formatDate(row.date)} · ${row.accountName}</p>
    </div>
    <button type="button" id="drawer-close" aria-label="Close" class="inline-flex items-center justify-center w-8 h-8 rounded ${ui.muted} hover:bg-light-surface-container dark:hover:bg-dark-surface-container-high">${ui.icon('close', 20)}</button>
  </div>

  <div class="flex-1 overflow-y-auto p-5 flex flex-col gap-5">
    <div class="rounded border border-light-outline-variant dark:border-dark-outline-variant p-3 flex flex-col gap-1.5 bg-light-surface-container-low dark:bg-dark-surface-container">
      <p class="${ui.hint}">As imported (cannot be edited)</p>
      <p class="font-mono text-mono-sm break-all text-light-on-surface dark:text-dark-on-surface">${row.description || '(no description)'}</p>
      <div class="flex items-center justify-between gap-3"><span class="font-title text-title-md">${ui.money(row.amountPaise)}</span>
        ${row.balancePaise != null ? html`<span class="${ui.hint}">Balance ${formatINR(row.balancePaise)}</span>` : ''}</div>
    </div>

    ${errs.length ? ui.banner('error', 'This can\'t be saved yet', errs.join(' ')) : ''}
    ${d.isSplit ? ui.banner('warning', `This transaction is split into ${row.lines.length} lines`, 'Splitting arrives in a later step. Choosing a flow below replaces the split with one line when you save.') : ''}

    ${field('What happened to this money?', html`<div class="flex flex-wrap gap-2" role="group" aria-label="Flow">${flows.map((fl) => html`
      <button type="button" data-flow="${fl}" aria-pressed="${d.flow === fl}" class="px-3 py-1.5 rounded-full border font-label text-label-lg ${d.flow === fl
        ? 'border-light-primary dark:border-dark-primary bg-light-primary-container text-light-on-primary-container dark:bg-dark-primary-container dark:text-dark-on-primary-container'
        : 'border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container'}">${fl}</button>`)}</div>`, true)}

    ${!f ? html`<p class="${ui.hint}">Choose a flow to see the fields that apply.</p>` : html`
      ${f.category === 'R' || (d.flow === 'Transfer') ? field(d.flow === 'Transfer' ? 'Transfer type' : 'Category', html`
        <select data-field="category" class="${ui.input}"><option value="">${f.category === 'R' ? 'Choose…' : 'Not specified'}</option>
          ${categoriesFor(d.flow).map((c) => html`<option value="${c}" ${d.category === c ? html`selected` : ''}>${c}</option>`)}</select>
        ${d.category === 'Other' ? html`<span class="${ui.hint}">"Other" is allowed but counted. Pick a real category when you can.</span>` : ''}`, f.category === 'R') : ''}

      ${f.beneficiary === 'R' ? field('Who benefited?', html`<div class="flex flex-wrap gap-2" role="radiogroup" aria-label="Beneficiary">${BENEFICIARIES.map((b) => html`
        <label class="inline-flex items-center gap-2 px-3 py-1.5 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-lg cursor-pointer ${d.beneficiary === b ? 'bg-light-primary-container text-light-on-primary-container dark:bg-dark-primary-container dark:text-dark-on-primary-container' : ''}">
          <input type="radio" name="beneficiary" data-field="beneficiary" value="${b}" ${d.beneficiary === b ? html`checked` : ''} class="text-light-primary focus:ring-light-primary">${b}</label>`)}</div>`, true) : ''}

      ${f.person !== '-' ? field(needsPerson ? 'Person' : 'Person (optional)', html`
        <select data-field="personId" class="${ui.input}"><option value="">${needsPerson ? 'Choose…' : 'No one in particular'}</option>
          ${people.map((p) => html`<option value="${p.id}" ${d.personId === p.id ? html`selected` : ''}>${p.name}</option>`)}</select>
        <div class="flex gap-2"><input id="new-person" maxlength="40" placeholder="Add a new person" class="${ui.input}" aria-label="New person's name">
          <button type="button" data-act="add-person" class="${ui.btnSecondary}">Add</button></div>
        ${d.flow === 'Lent' || d.flow === 'Borrowed' ? html`<span class="${ui.hint}">If you don't want to name each friend, choose "${UNASSIGNED_PERSON}". Claims are tracked from the People step, which comes later.</span>` : ''}`, needsPerson) : ''}

      ${d.flow === 'Refund' ? field('Which purchase was refunded?', html`
        <select data-field="refundOf" class="${ui.input}" ${d.refundOriginalUnknown ? html`disabled` : ''}><option value="">Choose the original purchase…</option>
          ${refundOptions.map((o) => html`<option value="${o.id}" ${d.refundOf === o.id ? html`selected` : ''}>${formatDate(o.date)} · ${(o.description || '').slice(0, 40)} · ${formatINR(o.amountPaise)}</option>`)}</select>
        <label class="inline-flex items-center gap-2 ${ui.hint}"><input type="checkbox" data-field="refundOriginalUnknown" ${d.refundOriginalUnknown ? html`checked` : ''} class="rounded border-light-outline text-light-primary focus:ring-light-primary">The original purchase is unknown</label>
        <span class="${ui.hint}">The category, beneficiary and tags are copied from the original, so the totals stay right. It must be marked as an Expense first.</span>`, true) : ''}

      ${f.tags === 'O' ? field('Tags (optional)', html`<div class="flex flex-col gap-3">${groups.map((g) => html`
        <div class="flex flex-col gap-1.5"><span class="${ui.hint}">${g.name}${g.exclusive ? ' · choose one' : ''}</span>
          ${g.exclusive
            ? html`<select data-tag-group="${g.id}" class="${ui.input}"><option value="">None</option>${g.tags.map((t) => html`<option value="${t.id}" ${d.tagIds.includes(t.id) ? html`selected` : ''}>${t.name}</option>`)}</select>`
            : html`<div class="flex flex-wrap gap-2">${g.tags.map((t) => html`<label class="inline-flex items-center gap-2 px-3 py-1.5 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-lg cursor-pointer"><input type="checkbox" data-tag="${t.id}" ${d.tagIds.includes(t.id) ? html`checked` : ''} class="rounded border-light-outline text-light-primary focus:ring-light-primary">${t.name}</label>`)}</div>`}
        </div>`)}${groups.length ? '' : html`<span class="${ui.hint}">No tag groups yet. Add some on the Tags page.</span>`}</div>`) : ''}
      ${d.flow === 'Refund' ? html`<p class="${ui.hint}">Tags are copied from the original purchase.</p>` : ''}`}
  </div>

  <div class="px-5 py-4 border-t border-light-outline-variant dark:border-dark-outline-variant flex flex-wrap items-center gap-2 justify-between">
    <button type="button" data-act="clear" class="font-label text-label-lg text-light-error dark:text-dark-error hover:underline ${row.lines.length ? '' : 'invisible'}">Clear marking</button>
    <div class="flex flex-wrap items-center gap-2">
      <button type="button" data-act="save" class="${ui.btnSecondary}">Save</button>
      <button type="button" data-act="save-next" class="${ui.btnSecondary}">Save and next</button>
      <button type="button" data-act="review" class="${ui.btnPrimary}">Mark reviewed</button>
    </div>
  </div>
</aside>`;
}

let escHandler = null;

function makeView(key, preset) {
  return async function view({ store, rerender }) {
    const st = stateFor(key, preset);
    const [allRows, tagGroups, people, accounts] = await Promise.all([store.ledgerRows(), store.tagGroups(), store.people(), store.accountSummaries()]);
    const tagsById = new Map(tagGroups.flatMap((g) => g.tags.map((t) => [t.id, t])));
    const tagName = (id) => tagsById.get(id)?.name;
    const counts = countStates(allRows);
    const filtered = sortLedger(filterLedger(allRows, { ...st, status: preset.fixedStatus ?? st.status }), preset.order);
    const shown = filtered.slice(0, st.limit);
    const openRow = st.openId != null ? allRows.find((r) => r.id === st.openId) : null;
    if (st.openId != null && !openRow) { st.openId = null; st.draft = null; }
    const notice = st.notice; const error = st.error; st.notice = null; st.error = null;

    const refundOptions = allRows.filter((r) => r.amountPaise < 0 && r.lines.some((l) => l.flow === 'Expense'))
      .sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 300);

    const bankAccounts = accounts.filter((a) => a.type !== 'memo');
    const page = html`
<div class="flex items-center justify-between gap-4 flex-wrap">
  <div><h1 class="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">${preset.title}</h1>
    <p class="${ui.hint}">${preset.intro}</p></div>
  <div class="flex flex-wrap items-center gap-2">
    ${ui.chip(`${counts.needs} need marking`, counts.needs ? 'warning' : 'neutral')}
    ${ui.chip(`${counts.marked} to review`, counts.marked ? 'primary' : 'neutral')}
    ${ui.chip(`${counts.reviewed} reviewed`, 'income')}
    ${counts.other ? ui.chip(`${counts.other} in Other`, 'warning') : ''}
  </div>
</div>
${error ? ui.banner('error', error) : ''}${notice ? ui.banner('success', notice) : ''}
${!allRows.length ? html`<section class="${ui.card} p-10 flex flex-col items-center gap-3 text-center">
    <p class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">No transactions yet</p>
    <p class="${ui.hint}">Import a bank statement and its transactions appear here for marking.</p>
    <a href="#/import" class="${ui.btnPrimary}">Go to Import</a></section>` : html`
<form id="filters" class="${ui.card} p-4 grid grid-cols-1 md:grid-cols-5 gap-3 items-end" novalidate>
  <div class="flex flex-col gap-1"><label for="f-account" class="${ui.hint}">Account</label>
    <select id="f-account" class="${ui.input}"><option value="">All accounts</option>${bankAccounts.map((a) => html`<option value="${a.id}" ${String(st.accountId) === String(a.id) ? html`selected` : ''}>${a.name}</option>`)}</select></div>
  ${preset.fixedStatus ? '' : html`<div class="flex flex-col gap-1"><label for="f-status" class="${ui.hint}">Show</label>
    <select id="f-status" class="${ui.input}">${STATUS_LABELS.map(([v, t]) => html`<option value="${v}" ${st.status === v ? html`selected` : ''}>${t}</option>`)}</select></div>`}
  <div class="flex flex-col gap-1"><label for="f-from" class="${ui.hint}">From</label><input id="f-from" type="date" value="${st.from}" class="${ui.input}"></div>
  <div class="flex flex-col gap-1"><label for="f-to" class="${ui.hint}">To</label><input id="f-to" type="date" value="${st.to}" class="${ui.input}"></div>
  <div class="flex flex-col gap-1 ${preset.fixedStatus ? 'md:col-span-2' : ''}"><label for="f-search" class="${ui.hint}">Search</label>
    <input id="f-search" type="search" value="${st.search}" placeholder="Narration, category, account" class="${ui.input}"></div>
</form>
${filtered.length ? listSection(filtered, shown, st, tagName) : html`<section class="${ui.card} p-8 text-center flex flex-col items-center gap-3">
    <p class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">${preset.fixedStatus && counts.attention === 0 ? 'Nothing to review' : 'No transactions match'}</p>
    <p class="${ui.hint}">${preset.fixedStatus && counts.attention === 0 ? 'Every transaction is marked and reviewed.' : 'Try clearing a filter.'}</p>
    <button type="button" id="clear-filters" class="${ui.btnSecondary}">Clear filters</button></section>`}`}
${openRow && st.draft ? drawerHtml(openRow, st, { groups: tagGroups, people, refundOptions }) : ''}`;

    const bind = (root) => {
      const redraw = () => rerender();
      const openDrawer = (id) => {
        const row = allRows.find((r) => r.id === id);
        st.openId = id; st.draft = draftFrom(row); st.drawerErrors = []; st.refocus = '#drawer-title';
        redraw();
      };
      const closeDrawer = () => { st.openId = null; st.draft = null; st.drawerErrors = []; redraw(); };

      root.querySelectorAll('[data-row]').forEach((tr) => tr.addEventListener('click', () => openDrawer(Number(tr.dataset.row))));
      root.querySelector('#show-more')?.addEventListener('click', () => { st.limit += PAGE; redraw(); });
      root.querySelector('#clear-filters')?.addEventListener('click', () => { Object.assign(st, { accountId: '', search: '', from: '', to: '', limit: PAGE, status: preset.status }); redraw(); });
      const bindFilter = (id, prop) => root.querySelector(id)?.addEventListener('change', (e) => { st[prop] = e.target.value; st.limit = PAGE; redraw(); });
      bindFilter('#f-account', 'accountId'); bindFilter('#f-status', 'status'); bindFilter('#f-from', 'from'); bindFilter('#f-to', 'to'); bindFilter('#f-search', 'search');
      root.querySelector('#filters')?.addEventListener('submit', (e) => e.preventDefault());

      if (escHandler) document.removeEventListener('keydown', escHandler);
      escHandler = null;
      if (!openRow || !st.draft) return;

      escHandler = (e) => { if (e.key === 'Escape') closeDrawer(); };
      document.addEventListener('keydown', escHandler);
      root.querySelector('#drawer-overlay').addEventListener('click', closeDrawer);
      root.querySelector('#drawer-close').addEventListener('click', closeDrawer);
      const drawer = root.querySelector('#drawer');
      if (st.refocus) { drawer.querySelector(st.refocus)?.focus(); st.refocus = null; }

      const d = st.draft;
      // Redraw, then put the cursor back on the control that was just used.
      const keepFocus = (selector) => { st.refocus = selector; redraw(); };
      const redrawDrawer = () => redraw();
      drawer.querySelectorAll('[data-flow]').forEach((b) => b.addEventListener('click', () => {
        st.draft = { ...applyFlow(d, b.dataset.flow, openRow.amountPaise), isSplit: false }; st.drawerErrors = [];
        keepFocus(`[data-flow="${b.dataset.flow}"]`);
      }));
      drawer.querySelector('[data-field=category]')?.addEventListener('change', (e) => {
        d.category = e.target.value || null;
        if (d.flow === 'Expense' && !d.beneficiaryTouched) d.beneficiary = defaultBeneficiary(d.category);
        keepFocus('[data-field=category]');
      });
      drawer.querySelectorAll('[data-field=beneficiary]').forEach((r) => r.addEventListener('change', () => { d.beneficiary = r.value; d.beneficiaryTouched = true; keepFocus(`[data-field=beneficiary][value="${r.value}"]`); }));
      drawer.querySelector('[data-field=personId]')?.addEventListener('change', (e) => { d.personId = e.target.value ? Number(e.target.value) : null; keepFocus('[data-field=personId]'); });
      drawer.querySelector('[data-field=refundOf]')?.addEventListener('change', (e) => { d.refundOf = e.target.value ? Number(e.target.value) : null; });
      drawer.querySelector('[data-field=refundOriginalUnknown]')?.addEventListener('change', (e) => {
        d.refundOriginalUnknown = e.target.checked; if (e.target.checked) d.refundOf = null; keepFocus('[data-field=refundOriginalUnknown]');
      });
      const readTags = () => {
        const ids = [];
        drawer.querySelectorAll('[data-tag-group]').forEach((s) => { if (s.value) ids.push(Number(s.value)); });
        drawer.querySelectorAll('[data-tag]').forEach((c) => { if (c.checked) ids.push(Number(c.dataset.tag)); });
        d.tagIds = ids;
      };
      drawer.querySelectorAll('[data-tag-group],[data-tag]').forEach((el) => el.addEventListener('change', readTags));

      drawer.querySelector('[data-act=add-person]')?.addEventListener('click', async () => {
        try { d.personId = await store.addPerson(drawer.querySelector('#new-person').value); st.drawerErrors = []; }
        catch (err) { st.drawerErrors = [err instanceof StoreError ? err.message : 'The person could not be added.']; if (!(err instanceof StoreError)) console.error(err); }
        redrawDrawer();
      });

      const nextIdAfter = () => {
        const i = filtered.findIndex((r) => r.id === openRow.id);
        return i >= 0 && i + 1 < filtered.length ? filtered[i + 1].id : null;
      };
      const persist = async ({ reviewed, advance }) => {
        const follower = advance ? nextIdAfter() : null;
        try {
          if (!d.flow) throw new StoreError('Choose what happened to this money first.');
          await store.saveMarking(openRow.id, [{ ...normalizeLine({ ...d, amountPaise: openRow.amountPaise }) }], { reviewed });
          st.notice = reviewed ? 'Marked and reviewed.' : 'Saved.';
          if (advance || reviewed) {
            const next = follower != null ? (await store.ledgerRows()).find((r) => r.id === follower) : null;
            if (next) { st.openId = next.id; st.draft = draftFrom(next); st.refocus = '#drawer-title'; } else { st.openId = null; st.draft = null; }
          } else { st.draft = { ...d, isSplit: false }; }
          st.drawerErrors = [];
        } catch (err) {
          if (err instanceof ValidationError) st.drawerErrors = err.errors;
          else if (err instanceof StoreError) st.drawerErrors = [err.message];
          else { console.error(err); st.drawerErrors = ['Something went wrong. Nothing was saved.']; }
        }
        redraw();
      };
      drawer.querySelector('[data-act=save]').addEventListener('click', () => persist({ reviewed: false, advance: false }));
      drawer.querySelector('[data-act=save-next]').addEventListener('click', () => persist({ reviewed: false, advance: true }));
      drawer.querySelector('[data-act=review]').addEventListener('click', () => persist({ reviewed: true, advance: true }));
      drawer.querySelector('[data-act=clear]').addEventListener('click', async () => {
        try { await store.clearMarking(openRow.id); st.draft = blankDraft(); st.notice = 'Marking cleared.'; }
        catch (err) { console.error(err); st.drawerErrors = ['Something went wrong. Nothing was changed.']; }
        redraw();
      });
    };
    return { html: page, bind };
  };
}

export const transactionsView = makeView('transactions', {
  title: 'Transactions', intro: 'Every imported transaction. Click one to say what it was for.', status: 'all', order: 'date',
});
export const reviewView = makeView('review', {
  title: 'Review queue', intro: 'Everything not yet checked, largest first. Save and next moves down the list.', status: 'attention', fixedStatus: 'attention', order: 'amount',
});
