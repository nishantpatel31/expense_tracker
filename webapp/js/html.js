// A tiny tagged template for building markup. Every interpolated value is HTML-escaped unless
// it was itself built with html`` (or marked with raw()). Statement text is untrusted input, so
// a bank narration like <img onerror=...> must only ever show up as text.

class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ESCAPES[c]);
export const raw = (s) => new Raw(String(s));

const render = (v) => {
  if (v === null || v === undefined || v === false) return '';
  if (Array.isArray(v)) return v.map(render).join('');
  return v instanceof Raw ? v.s : esc(v);
};

export function html(strings, ...values) {
  let out = '';
  strings.forEach((s, i) => { out += s; if (i < values.length) out += render(values[i]); });
  return new Raw(out);
}
