// Page frame: sidebar, top bar, theme / hide-amounts / collapse preferences.
import { html } from './html.js';
import { icon } from './ui.js';

export const NAV = [
  ['dashboard', 'dashboard', 'Dashboard', false],
  ['transactions', 'receipt_long', 'Transactions', false],
  ['review', 'rate_review', 'Review queue', false],
  ['import', 'upload_file', 'Import', true],
  ['people', 'group', 'People', false],
  ['tags', 'label', 'Tags and rules', false],
  ['accounts', 'account_balance', 'Accounts', true],
  ['settings', 'settings', 'Settings', false],
];

export function shell(activeKey, content) {
  return html`
<div class="min-h-screen flex">
  <aside id="app-sidebar" class="w-60 shrink-0 sticky top-0 h-screen border-r border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low flex flex-col justify-between">
    <div>
      <div class="h-14 px-4 flex items-center justify-between border-b border-light-outline-variant dark:border-dark-outline-variant">
        <a href="#/import" aria-label="Home" class="inline-flex items-center justify-center w-8 h-8 rounded text-light-primary dark:text-dark-primary hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M2 10.5C4.5 7.5 7.5 7.5 10 10.5C12.5 13.5 15.5 13.5 18 10.5C19.5 8.7 20.8 8.3 22 8.7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
            <path d="M2 15.5C4.5 12.5 7.5 12.5 10 15.5C12.5 18.5 15.5 18.5 18 15.5C19.5 13.7 20.8 13.3 22 13.7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
          </svg>
        </a>
        <button id="sidebar-collapse-btn" type="button" aria-label="Collapse sidebar" class="inline-flex items-center justify-center w-8 h-8 rounded text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container-high">
          ${icon('left_panel_close', 18)}
        </button>
      </div>
      <nav aria-label="Primary" class="p-3 flex flex-col gap-1">
        ${NAV.map(([key, ico, text, built]) => {
          const active = key === activeKey;
          return html`<a href="#/${key}" ${active ? html`aria-current="page"` : ''}
            class="flex items-center gap-3 px-3 py-2 rounded font-label text-label-lg ${active
              ? 'bg-light-primary-container text-light-on-primary-container dark:bg-dark-primary-container dark:text-dark-on-primary-container'
              : 'text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container'}">
            ${icon(ico, 20)}<span class="nav-label flex-1">${text}</span>
            ${built ? '' : html`<span class="nav-label font-label text-label-sm opacity-60">soon</span>`}
          </a>`;
        })}
      </nav>
    </div>
    <div class="p-3 border-t border-light-outline-variant dark:border-dark-outline-variant">
      <button id="theme-toggle-btn" type="button" class="w-full flex items-center gap-3 px-3 py-2 rounded text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container font-label text-label-lg">
        ${icon('dark_mode', 20)}<span class="nav-label" id="theme-toggle-label">Dark mode</span>
      </button>
    </div>
  </aside>
  <div class="flex-1 min-w-0 flex flex-col">
    <header class="sticky top-0 z-20 h-14 px-6 border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low flex items-center justify-between gap-3">
      <div class="flex items-center gap-2 text-light-on-surface-variant dark:text-dark-on-surface-variant font-label text-label-sm">
        ${icon('lock', 16)}<span>Stored on this device only</span>
      </div>
      <button id="hide-amounts-btn" type="button" aria-pressed="false" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-light-outline-variant dark:border-dark-outline-variant font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container">
        ${icon('visibility_off', 16)}<span id="hide-amounts-label">Hide amounts</span>
      </button>
    </header>
    <main class="flex-1 p-6 flex flex-col gap-6 max-w-[1200px] w-full mx-auto">${content}</main>
  </div>
</div>`;
}

const save = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage can be unavailable */ } };
const load = (k) => { try { return localStorage.getItem(k); } catch { return null; } };

/** Re-apply saved preferences to freshly rendered markup. Click handling is delegated once in bindShell. */
export function applyPrefs() {
  const root = document.documentElement;
  const dark = root.classList.contains('dark');
  const themeLabel = document.getElementById('theme-toggle-label');
  if (themeLabel) themeLabel.textContent = dark ? 'Light mode' : 'Dark mode';
  const themeIcon = document.querySelector('#theme-toggle-btn .material-symbols-outlined');
  if (themeIcon) themeIcon.textContent = dark ? 'light_mode' : 'dark_mode';

  const hidden = load('hideAmounts') === '1';
  document.body.classList.toggle('hide-amounts', hidden);
  const hideBtn = document.getElementById('hide-amounts-btn');
  if (hideBtn) hideBtn.setAttribute('aria-pressed', hidden ? 'true' : 'false');
  const hideLabel = document.getElementById('hide-amounts-label');
  if (hideLabel) hideLabel.textContent = hidden ? 'Show amounts' : 'Hide amounts';

  const collapsed = load('sidebarCollapsed') === '1';
  const side = document.getElementById('app-sidebar');
  if (side) {
    side.classList.toggle('w-60', !collapsed);
    side.classList.toggle('w-16', collapsed);
    side.querySelectorAll('.nav-label').forEach((el) => { el.hidden = collapsed; });
    const btn = document.getElementById('sidebar-collapse-btn');
    btn?.setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
    const ico = btn?.querySelector('.material-symbols-outlined');
    if (ico) ico.textContent = collapsed ? 'left_panel_open' : 'left_panel_close';
  }
}

export function bindShell() {
  document.addEventListener('click', (e) => {
    if (e.target.closest('#theme-toggle-btn')) {
      document.documentElement.classList.toggle('dark');
      save('theme', document.documentElement.classList.contains('dark') ? 'dark' : 'light');
      applyPrefs();
    } else if (e.target.closest('#hide-amounts-btn')) {
      save('hideAmounts', load('hideAmounts') === '1' ? '0' : '1');
      applyPrefs();
    } else if (e.target.closest('#sidebar-collapse-btn')) {
      save('sidebarCollapsed', load('sidebarCollapsed') === '1' ? '0' : '1');
      applyPrefs();
    }
  });
}
