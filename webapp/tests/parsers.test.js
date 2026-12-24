import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { setPdfjs, extractPdfLines, itemsToLines } from '../js/parsers/pdf.js';
import { parseStatement, ParsingError } from '../js/parsers/index.js';
import { parseKotakLines } from '../js/parsers/kotak.js';
import { parseRblLines } from '../js/parsers/rbl.js';
import { parseCsvBytes } from '../js/parsers/csv.js';
import { narrationMetadata, inferPaymentMode } from '../js/parsers/text.js';
import { checkChain, OK } from '../js/chain.js';
import { parseAmountPaise as p } from '../js/money.js';

setPdfjs(pdfjs);
const fixture = (name) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const view = (s) => s.transactions.map((t) => [t.date, t.amountPaise, t.balancePaise, t.description]);

// ---- PDF text layout --------------------------------------------------------------------
test('PDF lines keep column gaps so rows can be split into cells', async () => {
  const lines = await extractPdfLines(fixture('kotak.pdf'));
  const row = lines.find((l) => l.includes('swiggy'));
  assert.match(row, /^1 {3}01 Apr 2026 {3}UPI\/412345678901\/10:30:45\/DR\/swiggy@ybl {3}000000000 {3}450\.00 {3}9,550\.00$/);
});

test('items on the same row merge by height, words close together get one space', () => {
  const item = (str, x, y, width) => ({ str, transform: [1, 0, 0, 1, x, y], width });
  const lines = itemsToLines([item('World', 40, 700, 25), item('Hello', 10, 700.4, 25), item('Next', 10, 680, 20), item('  ', 90, 700, 3)]);
  assert.deepEqual(lines, ['Hello World', 'Next']);
});

// ---- Kotak ------------------------------------------------------------------------------
test('Kotak: rows, wrapped narration, repeated headers and the statement opening balance', async () => {
  const s = await parseStatement({ key: 'KOTAK', fileName: 'k.pdf', bytes: fixture('kotak.pdf') });
  assert.deepEqual(view(s), [
    ['2026-04-01', p('-450'), p('9550'), 'UPI/412345678901/10:30:45/DR/swiggy@ybl'],
    ['2026-04-02', p('50000'), p('59550'), 'NEFT CR ACME PAYROLL SALARY'],
    ['2026-04-03', p('-2000'), p('57550'), 'ATM WDL MG ROAD BANGALORE'],
    ['2026-04-04', p('-20'), p('57530'), 'UPI/412345678999/09:15:00/DR/chai@okaxis'],
    ['2026-04-05', p('799'), p('58329'), 'IMPS CR REFUND AMAZON'],
  ]);
  assert.equal(s.openingBalancePaise, p('10000'));
  assert.equal(s.transactions[0].time, '10:30:45');
  assert.equal(s.transactions[0].paymentMode, 'upi');
  assert.equal(s.transactions[2].paymentMode, 'atm');
  assert.equal(checkChain(s.transactions, p('10000')).status, OK);
});

test('Kotak: a missing row is flagged by the chain check, not absorbed into the next row', async () => {
  const lines = await extractPdfLines(fixture('kotak.pdf'));
  const without = lines.filter((l) => !l.includes('ATM WDL'));          // drop the ₹2,000 withdrawal row
  const s = parseKotakLines(without);
  const chain = checkChain(s.transactions, p('10000'));
  assert.equal(chain.issues.length, 1);
  assert.equal(chain.issues[0].differencePaise, p('-2000'));            // the missing amount, exactly
});

test('Kotak: credit or debit of the first row comes from the stored balance when the file has no opening line', async () => {
  const lines = (await extractPdfLines(fixture('kotak.pdf'))).filter((l) => !/opening balance/i.test(l));
  const withHint = parseKotakLines(lines, { startBalancePaise: p('10000') });
  assert.equal(withHint.transactions[0].amountPaise, p('-450'));
  assert.equal(withHint.openingBalancePaise, null);
  const noHint = parseKotakLines(lines);
  assert.equal(noHint.transactions[0].amountPaise, p('-450'));          // guessed (no credit word), and says so
  assert.match(noHint.warnings.join(' '), /guessed/);
});

test('Kotak: a PDF that is not a Kotak statement says so', async () => {
  await assert.rejects(parseStatement({ key: 'KOTAK', fileName: 'x.pdf', bytes: fixture('rbl.pdf') }), /Kotak/);
});

// ---- RBL --------------------------------------------------------------------------------
test('RBL: debits are debits even though only one amount is printed (the original read them as credits)', async () => {
  const s = await parseStatement({ key: 'RBL', fileName: 'r.pdf', bytes: fixture('rbl.pdf'), startBalancePaise: p('10000') });
  assert.deepEqual(view(s), [
    ['2026-04-01', p('-300'), p('9700'), 'UPI/123456789012/09:00:00/DR/zomato'],
    ['2026-04-02', p('40000'), p('49700'), 'NEFT SALARY ACME'],
    ['2026-04-03', p('-100'), p('49600'), 'POS PURCHASE BOOKSHOP MUMBAI IN'],
  ]);
  assert.equal(s.transactions[0].reference, '000111');            // the printed Chq/Ref wins over the UPI id
  assert.equal(checkChain(s.transactions, p('10000')).status, OK);
});

test('RBL: a cheque number without decimals is not mistaken for money', () => {
  const s = parseRblLines(['Date  Narration  Chq/Ref  Withdrawals  Deposits  Balance',
    '01-04-2026  CHQ PAID  000123  500.00  9,500.00'], { startBalancePaise: p('10000') });
  assert.equal(s.transactions[0].amountPaise, p('-500'));
  assert.equal(s.transactions[0].reference, '000123');
});

test('RBL: the first row without any earlier balance is guessed from the text, and the warning says so', async () => {
  const s = await parseStatement({ key: 'RBL', fileName: 'r.pdf', bytes: fixture('rbl.pdf') });
  assert.match(s.warnings.join(' '), /guessed/);
  assert.equal(s.transactions[1].amountPaise, p('40000'));              // later rows still follow the balance
});

// ---- passwords --------------------------------------------------------------------------
test('password-protected PDF: needed, wrong, right', async () => {
  const bytes = fixture('kotak_locked.pdf');
  await assert.rejects(parseStatement({ key: 'KOTAK', fileName: 'k.pdf', bytes }), (e) => e instanceof ParsingError && /password protected/.test(e.message));
  await assert.rejects(parseStatement({ key: 'KOTAK', fileName: 'k.pdf', bytes, password: 'nope' }), (e) => e instanceof ParsingError && /provided password/.test(e.message));
  const s = await parseStatement({ key: 'KOTAK', fileName: 'k.pdf', bytes, password: 'test1234' });
  assert.equal(s.transactions.length, 5);
});

test('a PDF with no text is explained, not silently empty', async () => {
  await assert.rejects(parseStatement({ key: 'KOTAK', fileName: 'b.pdf', bytes: fixture('blank.pdf') }), /scanned image/);
});

test('garbage that is not a PDF is a clean error', async () => {
  await assert.rejects(parseStatement({ key: 'KOTAK', fileName: 'x.pdf', bytes: new TextEncoder().encode('not a pdf') }), ParsingError);
});

// ---- CSV --------------------------------------------------------------------------------
const csv = (s) => new TextEncoder().encode(s);

test('Bank of Baroda style CSV: header found below account details, quoted commas, Cr suffix', () => {
  const s = parseCsvBytes(csv([
    'Account Statement,,,,,,',
    'Account Name:,TEST PERSON,,,,,',
    'TRAN DATE,VALUE DATE,NARRATION,CHQ.NO.,WITHDRAWAL(DR),DEPOSIT(CR),BALANCE(INR)',
    '01/04/2026,01/04/2026,"UPI/412/10:30:45/DR/shop, mumbai",,450.00,,"9,550.00Cr"',
    '02/04/2026,02/04/2026,NEFT SALARY,,,"50,000.00","59,550.00Cr"',
    ',,Closing Balance,,,,"59,550.00Cr"',
  ].join('\r\n')), 'BOB', { startBalancePaise: p('10000') });
  assert.deepEqual(view(s), [
    ['2026-04-01', p('-450'), p('9550'), 'UPI/412/10:30:45/DR/shop, mumbai'],
    ['2026-04-02', p('50000'), p('59550'), 'NEFT SALARY'],
  ]);
  assert.equal(checkChain(s.transactions, p('10000')).status, OK);
});

test('CSV with one amount column uses a Dr/Cr column, or the balance trend, or refuses', () => {
  const withDir = parseCsvBytes(csv('Date,Description,Amount,Type,Balance\n01/04/2026,Shop,100.00,DR,900.00\n02/04/2026,Pay,500.00,CR,1400.00'), 'RBL');
  assert.deepEqual(withDir.transactions.map((t) => t.amountPaise), [p('-100'), p('500')]);
  const byBalance = parseCsvBytes(csv('Date,Description,Amount,Balance\n01/04/2026,Shop,100.00,900.00\n02/04/2026,Pay,500.00,1400.00'), 'RBL', { startBalancePaise: p('1000') });
  assert.deepEqual(byBalance.transactions.map((t) => t.amountPaise), [p('-100'), p('500')]);
  assert.throws(() => parseCsvBytes(csv('Date,Description,Amount\n01/04/2026,Shop,100.00'), 'RBL'), /nothing to tell debits from credits/);
});

test('CSV errors are specific', () => {
  assert.throws(() => parseCsvBytes(csv('foo,bar\n1,2'), 'BOB'), /column headings/);
  assert.throws(() => parseCsvBytes(csv('Date,Withdrawal,Deposit,Balance\nnot a date,1,,2'), 'BOB'), /No transactions/);
});

test('CSV in a legacy encoding and with a byte-order mark still reads', () => {
  const body = 'Date,Narration,Withdrawal,Deposit,Balance\n01/04/2026,Caf\u00e9,10.00,,90.00';
  const latin1 = Uint8Array.from([...body].map((c) => c.charCodeAt(0)));
  assert.equal(parseCsvBytes(latin1, 'RBL', { startBalancePaise: p('100') }).transactions[0].description, 'Café');
  assert.equal(parseCsvBytes(csv('\uFEFF' + body), 'RBL', { startBalancePaise: p('100') }).transactions.length, 1);
});

// ---- registry & helpers -----------------------------------------------------------------
test('registry refuses what it cannot read, with a way forward', async () => {
  await assert.rejects(parseStatement({ key: 'BOB', fileName: 'b.pdf', bytes: new Uint8Array() }), /download the statement as CSV/i);
  await assert.rejects(parseStatement({ key: null, fileName: 'b.csv', bytes: new Uint8Array() }), /no statement format/);
  await assert.rejects(parseStatement({ key: 'KOTAK', fileName: 'b.xlsx', bytes: new Uint8Array() }), /PDF and CSV/);
});

test('payment mode uses whole words (the original matched "pos" inside "deposit")', () => {
  assert.equal(inferPaymentMode('CASH DEPOSIT AT BRANCH'), 'cash');
  assert.equal(inferPaymentMode('Gift shop'), 'bank');
  assert.equal(inferPaymentMode('POS 4000 SHOP'), 'card');
  assert.deepEqual(narrationMetadata('xx UPI/9/08:05/DR/a@b/Payment'), { time: '08:05:00', paymentMode: 'upi', reference: 'a@b/payment' });
});
