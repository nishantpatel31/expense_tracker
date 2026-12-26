import { html } from './html.js';
import { openStore } from './store.js';
import { bindShell, applyPrefs, shell } from './shell.js';
import { accountsView } from './ui/accounts.js';
import { importView, resetImportFlow } from './ui/import.js';
import { placeholderView } from './ui/placeholder.js';
import { transactionsView, reviewView, closeDrawers } from './ui/transactions.js';
import { tagsView } from './ui/tags.js';
import * as ui from './ui.js';

const VIEWS = { import: importView, accounts: accountsView, transactions: transactionsView, review: reviewView, tags: tagsView };
const root = document.getElementById('app');
let store = null;
let drawing = Promise.resolve();
let lastKey = null;

const routeKey = () => (location.hash.replace(/^#\/?/, '').split('?')[0] || 'import');

async function draw() {
  const key = routeKey();
  if (key === 'import' && lastKey !== null && lastKey !== 'import') resetImportFlow();   // arriving from another page starts a fresh import
  if (lastKey !== null && lastKey !== key) closeDrawers();
  lastKey = key;
  try {
    const view = await (VIEWS[key] ?? placeholderView)({ store, key, rerender: () => { drawing = drawing.then(draw); } });
    root.innerHTML = shell(key, view.html).s;
    view.bind(root);
    applyPrefs();
    window.scrollTo(0, 0);
  } catch (err) {
    console.error(err);
    root.innerHTML = shell(key, ui.banner('error', 'This page could not be shown', 'Reload the page. Your saved data is not affected.')).s;
    applyPrefs();
  }
}

async function main() {
  bindShell();
  try {
    store = await openStore();
  } catch (err) {
    console.error(err);
    root.innerHTML = html`<main class="p-8 max-w-xl mx-auto">${ui.banner('error', 'This browser cannot store data here',
      'The app keeps your data in the browser\'s own database, which is blocked or unavailable (private windows often block it). Open the app in a normal window.')}</main>`.s;
    return;
  }
  try { await navigator.storage?.persist?.(); } catch { /* best effort: asks the browser not to evict our data */ }
  window.addEventListener('hashchange', () => { drawing = drawing.then(draw); });
  drawing = drawing.then(draw);
}
main();
