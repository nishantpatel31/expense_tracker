import { parseAmountPaise } from '../js/money.js';

/** tx('2026-04-01', -450, 9550, 'Swiggy'): rupees in, parsed transaction out. */
export function tx(date, amount, balance, description = '') {
  return { date, amountPaise: parseAmountPaise(amount), balancePaise: balance === null ? null : parseAmountPaise(balance),
           description: description || `txn ${date} ${amount}` };
}
export const statement = (rows, extra = {}) => ({ source: 'TEST', role: 'ledger', transactions: rows, warnings: [], ...extra });
