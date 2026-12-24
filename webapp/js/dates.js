// Dates are ISO strings ("2026-04-13") everywhere inside the app: they sort as text and
// never depend on the browser's time zone.

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function build(y, m, d) {
  if (y < 100) y += 2000;
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Parse a statement date, day first: 13/04/2026, 13-04-26, 13.04.2026, 13 Apr 2026, 13-Apr-2026, 2026-04-13. */
export function parseDate(value) {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  let m;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$/.exec(s))) return build(+m[1], +m[2], +m[3]);
  if ((m = /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2}|\d{4})(?:\s.*)?$/.exec(s))) return build(+m[3], +m[2], +m[1]);
  if ((m = /^(\d{1,2})[\s\-/]+([A-Za-z]{3})[A-Za-z]*[\s\-/,]+(\d{2}|\d{4})$/.exec(s))) {
    const month = MONTHS[m[2].toLowerCase()];
    return month ? build(+m[3], month, +m[1]) : null;
  }
  return null;
}

/** "2026-04-13" -> "13 Apr 2026"; empty/invalid -> "never". */
export function formatDate(iso) {
  if (!iso) return 'never';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${+m[3]} ${MONTH_NAMES[+m[2] - 1]} ${m[1]}` : String(iso);
}
