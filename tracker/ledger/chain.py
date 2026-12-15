"""Balance chain check (PLAN.md section 10, items 3-4).

Bank statements list the balance after every row, so each row can be verified:

    previous balance + signed amount == this row's balance

A row that fails the check means a transaction is missing (the difference is its
amount), or rows were duplicated or reordered. Two genuinely identical ₹50 chai
payments pass, because their running balances differ.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date

from tracker.money import format_inr
from tracker.parsers.base import ParsedTransaction

OK = "ok"
BROKEN = "broken"
UNCHECKED = "unchecked"   # statement has no running balance (credit cards, UPI apps)


@dataclass(frozen=True)
class ChainIssue:
    index: int                      # position in the checked list (0-based)
    date: date
    expected_paise: int             # previous balance + this row's amount
    actual_paise: int               # balance printed on the statement
    description: str = ""

    @property
    def difference_paise(self) -> int:
        """Positive: the statement has more money than the rows explain."""
        return self.actual_paise - self.expected_paise


@dataclass
class ChainReport:
    status: str
    issues: list[ChainIssue] = field(default_factory=list)
    opening_paise: int | None = None    # balance before the first row
    closing_paise: int | None = None    # balance after the last row

    @property
    def ok(self) -> bool:
        return self.status in (OK, UNCHECKED)


def orient(transactions: list[ParsedTransaction]) -> list[ParsedTransaction]:
    """Return rows oldest-first. Some banks print newest-first; a fully descending
    list is reversed. A list that is neither is left alone and the chain check
    will report it."""
    dates = [t.date for t in transactions]
    if dates == sorted(dates):
        return list(transactions)
    if dates == sorted(dates, reverse=True):
        return list(reversed(transactions))
    return list(transactions)


def check_chain(transactions: list[ParsedTransaction],
                start_balance_paise: int | None = None) -> ChainReport:
    """Verify the running balance row by row.

    start_balance_paise is the balance the first row must continue from (the stored
    closing balance of the account, or its opening balance). Without it, the first
    row's implied opening balance is used and only the rows after it are checked.

    After a failed row the check re-syncs to the statement's own balance, so one
    missing transaction produces one issue, not a cascade.
    """
    if not transactions:
        return ChainReport(status=OK, opening_paise=start_balance_paise,
                           closing_paise=start_balance_paise)
    if any(t.balance_paise is None for t in transactions):
        return ChainReport(status=UNCHECKED)

    first = transactions[0]
    implied_opening = first.balance_paise - first.amount_paise
    previous = start_balance_paise if start_balance_paise is not None else implied_opening

    issues: list[ChainIssue] = []
    for index, txn in enumerate(transactions):
        expected = previous + txn.amount_paise
        if expected != txn.balance_paise:
            issues.append(ChainIssue(index, txn.date, expected, txn.balance_paise,
                                     txn.description))
        previous = txn.balance_paise

    return ChainReport(
        status=BROKEN if issues else OK,
        issues=issues,
        opening_paise=start_balance_paise if start_balance_paise is not None else implied_opening,
        closing_paise=transactions[-1].balance_paise,
    )


@dataclass(frozen=True)
class RowCheck:
    """One row of the balance chain, for showing 'expected vs statement' in the preview."""
    expected_paise: int | None      # previous balance + amount; None when it can't be computed
    actual_paise: int | None        # balance printed on the statement
    matches: bool | None            # None when the statement has no balance for this row


def row_checks(transactions: list[ParsedTransaction],
               start_balance_paise: int | None = None) -> list[RowCheck]:
    """Per-row expected vs statement balance, using the same re-sync rule as check_chain:
    after a mismatch the next row is checked against the statement's own balance."""
    if not transactions:
        return []
    first = transactions[0]
    previous = start_balance_paise
    if previous is None and first.balance_paise is not None:
        previous = first.balance_paise - first.amount_paise
    checks: list[RowCheck] = []
    for txn in transactions:
        expected = None if previous is None else previous + txn.amount_paise
        if txn.balance_paise is None:
            checks.append(RowCheck(expected, None, None))
            previous = expected
        else:
            checks.append(RowCheck(expected, txn.balance_paise,
                                   expected is not None and expected == txn.balance_paise))
            previous = txn.balance_paise
    return checks


def describe_issue(issue: ChainIssue, is_continuity: bool) -> str:
    """Human-readable text for one failed row.

    is_continuity: the failed row is the first one and a stored balance was supplied,
    so the problem is between the last imported transaction and this statement.
    """
    diff = issue.difference_paise
    direction = "more" if diff > 0 else "less"
    if is_continuity:
        return (
            f"Gap before {issue.date.strftime('%d %b %Y')}: this statement doesn't continue from the "
            f"last imported balance. It has {format_inr(abs(diff))} {direction} than the rows "
            f"explain, so transactions between the last import and this file may be missing."
        )
    return (
        f"Row {issue.index + 1} ({issue.date.strftime('%d %b %Y')}): balance doesn't add up. "
        f"The statement shows {format_inr(abs(diff))} {direction} than the rows explain, "
        f"so a transaction of about {format_inr(abs(diff))} may be missing here."
    )
