// Shared class strings and small components, taken from the Stitch design tokens.
import { html } from './html.js';
import { formatINR } from './money.js';

export const card = 'rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low';
export const input = 'w-full rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface font-body text-body-md px-3 py-2 focus:border-light-primary dark:focus:border-dark-primary focus:ring-1 focus:ring-light-primary dark:focus:ring-dark-primary';
export const label = 'font-label text-label-lg text-light-on-surface dark:text-dark-on-surface';
export const hint = 'font-body text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';
export const btnPrimary = 'inline-flex items-center gap-2 px-4 py-2 rounded bg-light-primary text-light-on-primary dark:bg-dark-primary dark:text-dark-on-primary font-label text-label-lg disabled:opacity-40 disabled:cursor-not-allowed';
export const btnSecondary = 'inline-flex items-center gap-2 px-4 py-2 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-lowest dark:bg-dark-surface-container-low font-label text-label-lg text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container';
export const btnDanger = 'inline-flex items-center gap-2 px-4 py-2 rounded border border-light-error/30 dark:border-dark-error/30 bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container font-label text-label-lg';
export const th = 'px-3 py-2 text-left font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant';
export const muted = 'text-light-on-surface-variant dark:text-dark-on-surface-variant';

// Size classes are written out in full so Tailwind can find them when it builds the CSS.
const SIZES = { 16: 'text-[16px]', 18: 'text-[18px]', 20: 'text-[20px]', 24: 'text-[24px]', 32: 'text-[32px]' };
export const icon = (name, size = 20) => html`<span class="material-symbols-outlined ${SIZES[size]}" aria-hidden="true">${name}</span>`;

/** Signed amount: money out is rose with "-", money in is green with "+". Never colour alone. */
export function money(paise) {
  if (paise === null || paise === undefined) return html`<span class="${muted}">n/a</span>`;
  return paise < 0
    ? html`<span class="amount tabular-nums text-light-outflow dark:text-dark-outflow">${formatINR(paise)}</span>`
    : html`<span class="amount tabular-nums text-light-income dark:text-dark-income">+${formatINR(paise)}</span>`;
}
export const plainMoney = (paise) => (paise === null || paise === undefined
  ? html`<span class="${muted}">n/a</span>` : html`<span class="amount tabular-nums">${formatINR(paise)}</span>`);

const CHIPS = {
  income: 'bg-light-income-container text-light-on-income-container dark:bg-dark-income-container dark:text-dark-on-income-container',
  error: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  warning: 'bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  primary: 'bg-light-primary-container text-light-on-primary-container dark:bg-dark-primary-container dark:text-dark-on-primary-container',
  neutral: 'bg-light-transfer-container text-light-on-transfer-container dark:bg-dark-transfer-container dark:text-dark-on-transfer-container',
};
export const chip = (text, kind = 'neutral') =>
  html`<span class="inline-flex items-center px-3 py-1 rounded-full font-label text-label-sm tabular-nums ${CHIPS[kind]}">${text}</span>`;

const BANNERS = {
  error: 'border-light-error/40 dark:border-dark-error/40 bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
  warning: 'border-light-warning/40 dark:border-dark-warning/40 bg-light-warning-container text-light-on-warning-container dark:bg-dark-warning-container dark:text-dark-on-warning-container',
  success: 'border-light-income/40 dark:border-dark-income/40 bg-light-income-container text-light-on-income-container dark:bg-dark-income-container dark:text-dark-on-income-container',
};
const BANNER_ICONS = { error: 'error', warning: 'warning', success: 'check_circle' };
export const banner = (kind, title, text = '') => html`
  <div role="${kind === 'error' ? 'alert' : 'status'}" class="flex items-start gap-3 rounded border p-4 ${BANNERS[kind]}">
    ${icon(BANNER_ICONS[kind], 20)}
    <div class="flex flex-col gap-0.5">
      <span class="font-label text-label-lg">${title}</span>
      ${text ? html`<span class="font-body text-body-sm">${text}</span>` : ''}
    </div>
  </div>`;
