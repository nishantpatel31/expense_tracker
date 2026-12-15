from tracker.ledger.chain import BROKEN, OK, UNCHECKED, check_chain, orient
from tracker.money import format_inr, to_paise
from tests.helpers import tx


def test_clean_chain_is_ok():
    rows = [tx("2026-04-01", -450, 9550), tx("2026-04-02", 50000, 59550), tx("2026-04-03", -2000, 57550)]
    report = check_chain(rows)
    assert report.status == OK
    assert report.opening_paise == to_paise(10000)
    assert report.closing_paise == to_paise(57550)


def test_missing_row_gives_one_issue_with_the_missing_amount():
    # The -300 row between the 2nd and 3rd was left out of the statement data.
    rows = [tx("2026-04-01", -450, 9550), tx("2026-04-02", -100, 9450), tx("2026-04-04", -50, 9100)]
    report = check_chain(rows)
    assert report.status == BROKEN
    assert len(report.issues) == 1                      # re-syncs, no cascade
    assert report.issues[0].index == 2
    # statement shows 300 less than the rows explain: a ₹300 debit is missing
    assert report.issues[0].difference_paise == to_paise(-300)


def test_two_identical_chai_payments_pass():
    rows = [tx("2026-04-01", -50, 950, "UPI chai"), tx("2026-04-01", -50, 900, "UPI chai")]
    assert check_chain(rows).status == OK


def test_duplicated_row_is_caught():
    rows = [tx("2026-04-01", -50, 950), tx("2026-04-01", -50, 950)]   # same row twice
    assert check_chain(rows).status == BROKEN


def test_continuity_uses_supplied_start_balance():
    rows = [tx("2026-04-10", -100, 5000)]
    assert check_chain(rows, start_balance_paise=to_paise(5100)).status == OK
    broken = check_chain(rows, start_balance_paise=to_paise(7000))
    assert broken.status == BROKEN and broken.issues[0].index == 0


def test_no_running_balance_is_unchecked_not_failed():
    assert check_chain([tx("2026-04-01", -50, None)]).status == UNCHECKED


def test_newest_first_statement_is_reversed():
    rows = [tx("2026-04-03", -2000, 57550), tx("2026-04-02", 50000, 59550), tx("2026-04-01", -450, 9550)]
    oriented = orient(rows)
    assert [t.date.isoformat() for t in oriented] == ["2026-04-01", "2026-04-02", "2026-04-03"]
    assert check_chain(oriented).status == OK


def test_no_float_drift():
    assert to_paise(0.1 + 0.2) == 30
    rows = [tx("2026-04-01", 0.1, 0.1), tx("2026-04-01", 0.2, 0.3)]
    assert check_chain(rows).status == OK


def test_indian_grouping():
    assert format_inr(123456750) == "₹12,34,567.50"
    assert format_inr(-99900) == "-₹999.00"
    assert format_inr(None) == "n/a"


def test_row_checks_show_expected_vs_statement_and_resync():
    from tracker.ledger.chain import row_checks
    rows = [tx("2026-04-01", -450, 9550), tx("2026-04-02", -100, 9450), tx("2026-04-04", -50, 9100),
            tx("2026-04-05", -50, 9050)]
    checks = row_checks(rows, to_paise(10000))
    assert [c.matches for c in checks] == [True, True, False, True]      # one failure, then re-synced
    assert checks[2].expected_paise == to_paise(9400) and checks[2].actual_paise == to_paise(9100)
    # no start balance given: the first row is taken as the starting point
    assert row_checks(rows)[0].matches is True
    # statement without balances
    assert [c.matches for c in row_checks([tx("2026-04-01", -5, None)])] == [None]
