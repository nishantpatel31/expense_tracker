import { html } from '../html.js';
import * as ui from '../ui.js';
import { NAV } from '../shell.js';

export async function placeholderView({ key }) {
  const [, ico, title] = NAV.find((n) => n[0] === key) ?? [key, 'construction', 'Not found'];
  return { html: html`
<h1 class="font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface">${title}</h1>
<section class="${ui.card} p-10 flex flex-col items-center gap-3 text-center">
  <span class="${ui.muted}">${ui.icon(ico, 32)}</span>
  <p class="font-title text-title-md text-light-on-surface dark:text-dark-on-surface">Not built yet</p>
  <p class="${ui.hint}">This screen comes after statement import works on your real statements.</p>
  <a href="#/import" class="${ui.btnPrimary}">Go to Import</a>
</section>`, bind() {} };
}
