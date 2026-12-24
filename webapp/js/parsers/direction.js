// Many statement layouts print ONE amount column with the other left blank, so a text
// extraction can't tell a debit from a credit by position. The running balance can:
// balance went up = credit, went down = debit.
//
// The printed amount is kept as the amount and only the SIGN comes from the balance trend.
// That matters: if a row is missing, the balance chain check later sees that the printed
// amount doesn't explain the balance change. (Deriving the amount from the balance change
// would hide missing rows, because the next row would silently absorb them.)

import { ParsingError } from './errors.js';

const CREDIT_HINTS = ['credit', 'salary', 'refund', 'interest', 'reversal', 'cashback', 'reward', 'neft cr', 'imps cr'];

/**
 * @param records  [{ ...fields, magnitudePaise, balancePaise, description, direction? }]
 *                 direction 'credit' | 'debit' when the layout made it certain
 * @param startPaise  balance before the first row (statement's own opening line, else the
 *                    account's stored balance); null when unknown
 * @returns { rows, warnings } with signed amountPaise
 */
export function resolveDirections(records, startPaise) {
  const rows = [];
  const warnings = [];
  let previous = startPaise ?? null;
  let guessed = 0;
  let unchanged = 0;

  for (const rec of records) {
    if (!rec.magnitudePaise) { continue; }
    let direction = rec.direction;
    if (!direction) {
      if (previous !== null && rec.balancePaise != null) {
        const diff = rec.balancePaise - previous;
        if (diff === 0) { unchanged += 1; previous = rec.balancePaise; continue; }
        direction = diff > 0 ? 'credit' : 'debit';
      } else {
        const text = (rec.description ?? '').toLowerCase();
        direction = CREDIT_HINTS.some((h) => text.includes(h)) ? 'credit' : 'debit';
        guessed += 1;
      }
    }
    const { direction: _d, magnitudePaise, ...rest } = rec;
    rows.push({ ...rest, amountPaise: direction === 'credit' ? magnitudePaise : -magnitudePaise });
    if (rec.balancePaise != null) previous = rec.balancePaise;
  }

  if (guessed) {
    warnings.push(`${guessed} row(s) have no earlier balance to compare with, so credit or debit was guessed from the ` +
      'description. The balance check below will flag any that are wrong.');
  }
  if (unchanged) {
    warnings.push(`${unchanged} row(s) were skipped because the balance did not change (for example a charge and its reversal).`);
  }
  if (!rows.length) throw new ParsingError('No transactions could be read from this statement.');
  return { rows, warnings };
}
