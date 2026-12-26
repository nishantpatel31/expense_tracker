import { html } from '../html.js';
import * as ui from '../ui.js';
import { StoreError } from '../store.js';

let flash = null;

export async function tagsView({ store, rerender }) {
  const groups = await store.tagGroups();
  const shown = flash; flash = null;
  const fail = (err) => { if (!(err instanceof StoreError)) console.error(err); flash = { kind: 'error', title: err instanceof StoreError ? err.message : 'Something went wrong. Nothing was changed.' }; };

  const view = html`
<div><h1 class="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">Tags</h1>
  <p class="${ui.hint}">Tags say what a purchase was like: healthy or not, which vehicle, worth it or nonsense. They are optional and never block saving.</p></div>
${shown ? ui.banner(shown.kind, shown.title) : ''}
<section class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4" aria-label="Tag groups">
  ${groups.map((g) => html`<article class="${ui.card} p-5 flex flex-col gap-3">
    <div class="flex items-start justify-between gap-3">
      <h2 class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">${g.name}</h2>
      <label class="inline-flex items-center gap-2 ${ui.hint}" title="When on, a transaction can hold only one tag from this group">
        <input type="checkbox" data-exclusive="${g.id}" ${g.exclusive ? html`checked` : ''} class="rounded border-light-outline text-light-primary focus:ring-light-primary">One per transaction</label>
    </div>
    <div class="flex flex-wrap gap-2">${g.tags.length ? g.tags.map((t) => ui.chip(t.name, 'primary')) : html`<span class="${ui.hint}">No tags yet.</span>`}</div>
    <form data-add-tag="${g.id}" class="flex gap-2" novalidate>
      <input name="name" maxlength="40" placeholder="Add a tag" aria-label="New tag in ${g.name}" class="${ui.input}">
      <button type="submit" class="${ui.btnSecondary}">Add</button></form>
  </article>`)}
</section>
<section class="${ui.card} p-6 flex flex-col gap-4">
  <h2 class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">New tag group</h2>
  <form id="group-form" class="flex flex-col gap-4 max-w-xl" novalidate>
    <div class="flex flex-col gap-1.5"><label for="group-name" class="${ui.label}">Group name</label>
      <input id="group-name" maxlength="40" placeholder="For example: Occasion" class="${ui.input}"></div>
    <label class="inline-flex items-start gap-3"><input id="group-exclusive" type="checkbox" checked class="mt-0.5 rounded border-light-outline text-light-primary focus:ring-light-primary">
      <span><span class="${ui.label}">One tag per transaction</span><br><span class="${ui.hint}">Keeps "healthy" and "unhealthy" from landing on the same purchase. Turn off for groups where several fit, like an occasion.</span></span></label>
    <div><button type="submit" class="${ui.btnPrimary}">Add group</button></div>
  </form>
  <p class="${ui.hint}">Rules that mark merchants automatically (for example, every petrol pump as Vehicle: bike) come in the next step.</p>
</section>`;

  const bind = (root) => {
    const run = async (action, okTitle) => {
      try { await action(); if (okTitle) flash = { kind: 'success', title: okTitle }; } catch (err) { fail(err); }
      rerender();
    };
    root.querySelector('#group-form').addEventListener('submit', (e) => {
      e.preventDefault();
      run(() => store.addTagGroup(root.querySelector('#group-name').value, root.querySelector('#group-exclusive').checked), 'Group added');
    });
    root.querySelectorAll('[data-add-tag]').forEach((f) => f.addEventListener('submit', (e) => {
      e.preventDefault();
      run(() => store.addTag(Number(f.dataset.addTag), f.elements.name.value), 'Tag added');
    }));
    root.querySelectorAll('[data-exclusive]').forEach((c) => c.addEventListener('change', () => {
      run(() => store.setGroupExclusive(Number(c.dataset.exclusive), c.checked));
    }));
  };
  return { html: view, bind };
}
