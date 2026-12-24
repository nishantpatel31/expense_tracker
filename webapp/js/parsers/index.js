// Statement formats the app can read. Every parser returns the same shape:
//   { source, role: 'ledger', transactions: [{ date, amountPaise (signed), balancePaise|null, description,
//     time, reference, paymentMode, vendorName }], openingBalancePaise, closingBalancePaise, warnings }
// Nothing downstream (balance chain, dedupe, storage) knows anything about any bank.

import { ParsingError } from './errors.js';
import { parseCsvBytes } from './csv.js';
import { extractPdfLines } from './pdf.js';
import { parseKotakLines } from './kotak.js';
import { parseRblLines } from './rbl.js';

export { ParsingError };

export const PARSERS = {
  KOTAK: { label: 'Kotak (PDF)', accepts: ['pdf', 'csv'] },
  RBL: { label: 'RBL (PDF)', accepts: ['pdf', 'csv'] },
  BOB: { label: 'Bank of Baroda (CSV only)', accepts: ['csv'] },
};
export const parserKeys = () => Object.keys(PARSERS);

const PDF_PARSERS = { KOTAK: parseKotakLines, RBL: parseRblLines };

export function fileKind(fileName) {
  const name = String(fileName ?? '').toLowerCase();
  return name.endsWith('.pdf') ? 'pdf' : name.endsWith('.csv') ? 'csv' : null;
}

/**
 * @param bytes  ArrayBuffer / Uint8Array of the file (read in the browser, never uploaded)
 * @param startBalancePaise  where this account's chain currently ends; lets a parser decide
 *                           credit vs debit for the first row of a statement
 */
export async function parseStatement({ key, fileName, bytes, password = null, startBalancePaise = null }) {
  const parser = PARSERS[key];
  if (!parser) throw new ParsingError('This account has no statement format. Set one on the Accounts page.');
  const kind = fileKind(fileName);
  if (!kind) throw new ParsingError('Only PDF and CSV statements can be imported.');
  if (!parser.accepts.includes(kind)) {
    throw new ParsingError(key === 'BOB' && kind === 'pdf'
      ? 'Bank of Baroda PDF statements are not supported yet. Download the statement as CSV and import that.'
      : `${parser.label} statements are not read from .${kind} files.`);
  }
  if (kind === 'csv') return parseCsvBytes(bytes, key, { startBalancePaise });
  return PDF_PARSERS[key](await extractPdfLines(bytes, password), { startBalancePaise });
}
