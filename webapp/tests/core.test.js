import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAmountPaise, formatINR, rupeesToPaise } from '../js/money.js';
import { parseDate, formatDate } from '../js/dates.js';
import { checkChain, orient, rowChecks, OK, BROKEN, UNCHECKED } from '../js/chain.js';
import { tx } from './helpers.js';

const p = parseAmountPaise; // rupees -> paise for start balances

test('amounts parse to exact paise with no float drift', () => {
  assert.equal(parseAmountPaise('1,234.50'), 123450);
  assert.equal(parseAmountPaise('₹ 99'), 9900);
  assert.equal(parseAmountPaise('Rs. 10.5'), 1050);
  assert.equal(parseAmountPaise('(250.00)'), -25000);
  assert.equal(parseAmountPaise('5,000.00 Cr'), 500000);
  assert.equal(parseAmountPaise('12.345'), 1235);            // half up on the third decimal
  assert.equal(parseAmountPaise('0.1') + parseAmountPaise('0.2'), parseAmountPaise('0.3'));
  assert.equal(parseAmountPaise('19.99') * 3, 5997);
  for (const bad of ['', '  ', 'abc', '1.2.3', '.', null, undefined, 'nan']) assert.equal(parseAmountPaise(bad), null, String(bad));
  assert.equal(rupeesToPaise(''), null);
  assert.equal(rupeesToPaise('12345.67'), 1234567);
});

test('indian digit grouping', () => {
  assert.equal(formatINR(0), '₹0.00');
  assert.equal(formatINR(99999), '₹999.99');
  assert.equal(formatINR(123456789), '₹12,34,567.89');
  assert.equal(formatINR(-1234500), '-₹12,345.00');
  assert.equal(formatINR(10000000000), '₹10,00,00,000.00');
  assert.equal(formatINR(null), 'n/a');
});

test('dates are day-first and validated', () => {
  assert.equal(parseDate('13/04/2026'), '2026-04-13');
  assert.equal(parseDate('13-04-26'), '2026-04-13');
  assert.equal(parseDate('13.04.2026'), '2026-04-13');
  assert.equal(parseDate('13 Apr 2026'), '2026-04-13');
  assert.equal(parseDate('13-Apr-2026'), '2026-04-13');
  assert.equal(parseDate('1 January 2026'), '2026-01-01');
  assert.equal(parseDate('2026-04-13'), '2026-04-13');
  assert.equal(parseDate('02/03/2026'), '2026-03-02');          // 2 March, not 3 February
  for (const bad of ['31/02/2026', '13/13/2026', 'hello', '', null]) assert.equal(parseDate(bad), null, String(bad));
  assert.equal(formatDate('2026-04-03'), '3 Apr 2026');
  assert.equal(formatDate(null), 'never');
});

test('clean chain is ok', () => {
  const r = checkChain([tx('2026-04-01', -450, 9550), tx('2026-04-02', 1000, 10550)], p(10000));
  assert.equal(r.status, OK); assert.equal(r.closingPaise, 1055000); assert.equal(r.openingPaise, 1000000);
});

test('a missing row gives one issue, not a cascade', () => {
  // ₹10,000 start. -450 -> 9550. Then a missing ₹300 payment. -200 should reach 9350 but the statement says 9050.
  // The next row continues from the statement's own balance, so it passes.
  const rows = [tx('2026-04-01', -450, 9550), tx('2026-04-02', -200, 9050), tx('2026-04-03', -100, 8950)];
  const r = checkChain(rows, p(10000));
  assert.equal(r.status, BROKEN);
  assert.equal(r.issues.length, 1);
  assert.equal(r.issues[0].index, 1);
});

test('missing amount is reported exactly', () => {
  // 10000 -> -450 -> 9550 ; a ₹300 payment is missing ; next row -200 should give 9050 but shows 8750
  const r = checkChain([tx('2026-04-01', -450, 9550), tx('2026-04-02', -200, 9050)], p(10000));
  assert.equal(r.issues.length, 1);
  assert.equal(r.issues[0].differencePaise, -30000);
});

test('two identical chai payments pass', () => {
  assert.equal(checkChain([tx('2026-04-01', -50, 950, 'chai'), tx('2026-04-01', -50, 900, 'chai')], p(1000)).status, OK);
});

test('a duplicated row is caught', () => {
  const r = checkChain([tx('2026-04-01', -450, 9550), tx('2026-04-01', -450, 9550)], p(10000));
  assert.equal(r.status, BROKEN);
});

test('continuity uses the supplied start balance', () => {
  const r = checkChain([tx('2026-04-05', -100, 4900)], p(6000));
  assert.equal(r.status, BROKEN); assert.equal(r.issues[0].index, 0); assert.equal(r.issues[0].differencePaise, -100000);
});

test('no running balance is unchecked, not failed', () => {
  const r = checkChain([tx('2026-04-01', -450, null)], p(10000));
  assert.equal(r.status, UNCHECKED); assert.equal(r.status === OK, false);
});

test('newest-first statements are reversed, mixed order is left alone', () => {
  const rows = [tx('2026-04-03', 1, 3), tx('2026-04-02', 1, 2), tx('2026-04-01', 1, 1)];
  assert.deepEqual(orient(rows).map((r) => r.date), ['2026-04-01', '2026-04-02', '2026-04-03']);
  const mixed = [tx('2026-04-02', 1, 2), tx('2026-04-01', 1, 1), tx('2026-04-03', 1, 3)];
  assert.deepEqual(orient(mixed).map((r) => r.date), mixed.map((r) => r.date));
});

test('row checks show expected vs statement and re-sync after a mismatch', () => {
  const rows = [tx('2026-04-01', -450, 9550), tx('2026-04-02', -200, 8750), tx('2026-04-03', -50, 8700)];
  const c = rowChecks(rows, p(10000));
  assert.deepEqual(c.map((x) => x.matches), [true, false, true]);
  assert.equal(c[1].expectedPaise, 935000);
  assert.equal(c[1].actualPaise, 875000);
});
