// Money is whole paise (integers), never floats, so the balance-chain check compares exactly.
// 0.1 + 0.2 !== 0.3 in floating point; 10 + 20 === 30 always.

/** Parse a printed amount ("1,234.50", "₹ 99", "(250.00)", "5,000.00 Cr") into paise. Null if not a number. */
export function parseAmountPaise(value) {
  if (value === null || value === undefined) return null;
  let s = String(value).trim().toLowerCase();
  if (!s || s === 'nan' || s === 'none') return null;
  s = s.replace(/,/g, '').replace(/inr/g, '').replace(/rs\.?/g, '').replace(/₹/g, '').replace(/\s+/g, '');
  if (s.endsWith('cr') || s.endsWith('dr')) s = s.slice(0, -2);
  if (s.startsWith('(') && s.endsWith(')')) s = '-' + s.slice(1, -1);
  const m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (m[2] === '' && (m[3] === undefined || m[3] === ''))) return null;
  const negative = m[1] === '-';
  const whole = m[2] === '' ? 0 : Number(m[2]);
  const frac = (m[3] ?? '').padEnd(3, '0');
  let paise = whole * 100 + Number(frac.slice(0, 2));
  if (Number(frac[2]) >= 5) paise += 1;               // round half up on the third decimal
  if (!Number.isSafeInteger(paise)) return null;
  return negative ? -paise : paise;
}

/** Rupees typed by the person into paise; same rules, but empty means "not set". */
export function rupeesToPaise(text) {
  const t = String(text ?? '').trim();
  return t === '' ? null : parseAmountPaise(t);
}

/** Paise as ₹ with Indian digit grouping: ₹12,34,567.50 */
export function formatINR(paise) {
  if (paise === null || paise === undefined) return 'n/a';
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const ps = String(abs % 100).padStart(2, '0');
  let digits = String(rupees);
  if (digits.length > 3) {
    let head = digits.slice(0, -3);
    const tail = digits.slice(-3);
    const groups = [];
    while (head.length > 2) { groups.unshift(head.slice(-2)); head = head.slice(0, -2); }
    if (head) groups.unshift(head);
    digits = [...groups, tail].join(',');
  }
  return `${sign}₹${digits}.${ps}`;
}
