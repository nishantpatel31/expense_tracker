import sqlite3

import pytest

from tracker.ledger.importer import ImportBlocked, commit_import, preview_import, undo_import
from tracker.money import to_paise
from tracker.parsers.base import ENRICHMENT
from tests.helpers import statement, tx

# Opening balance on the fixture account is ₹1,000.00
STATEMENT_1 = [
    tx("2026-04-01", -100, 900, "Swiggy"),
    tx("2026-04-02", 500, 1400, "Refund"),
    tx("2026-04-03", -50, 1350, "Chai"),
]


def run(conn, account_id, rows, **kwargs):
    preview = preview_import(conn, account_id, statement(*rows, **kwargs), file_name="s.pdf")
    batch = commit_import(conn, preview) if preview.ok else None
    return preview, batch


def test_first_import_commits_and_sets_checkpoint(conn, account_id):
    preview, batch = run(conn, account_id, STATEMENT_1)
    assert preview.ok and batch == 1 and len(preview.new_rows) == 3
    acct = conn.execute("SELECT * FROM accounts WHERE id = ?", (account_id,)).fetchone()
    assert acct["closing_balance_paise"] == to_paise(1350)
    assert acct["last_txn_date"] == "2026-04-03"


def test_reuploading_same_statement_adds_nothing(conn, account_id):
    run(conn, account_id, STATEMENT_1)
    preview, batch = run(conn, account_id, STATEMENT_1)
    assert len(preview.duplicate_rows) == 3 and not preview.new_rows and batch is None
    assert conn.execute("SELECT COUNT(*) FROM transactions").fetchone()[0] == 3


def test_overlapping_statement_imports_only_new_rows(conn, account_id):
    run(conn, account_id, STATEMENT_1)
    overlapping = STATEMENT_1[1:] + [tx("2026-04-05", -200, 1150, "Fuel")]
    preview, batch = run(conn, account_id, overlapping)
    assert preview.ok and len(preview.duplicate_rows) == 2 and len(preview.new_rows) == 1
    assert conn.execute("SELECT COUNT(*) FROM transactions").fetchone()[0] == 4


def test_gap_between_statements_is_reported_with_the_difference(conn, account_id):
    run(conn, account_id, STATEMENT_1)
    # A -300 transaction happened between the two files and is in neither.
    later = [tx("2026-04-10", -50, 1000, "Chai")]
    preview, batch = run(conn, account_id, later)
    assert not preview.ok and batch is None
    assert "Gap" in preview.issues[0] and "₹300.00" in preview.issues[0]
    with pytest.raises(ImportBlocked):
        commit_import(conn, preview)
    # explicit override is possible
    assert commit_import(conn, preview, allow_issues=True) is not None


def test_wrong_opening_balance_is_caught_on_first_import(conn, account_id):
    rows = [tx("2026-04-01", -100, 500, "Swiggy")]       # implies opening 600, account says 1000
    preview, _ = run(conn, account_id, rows)
    assert not preview.ok and "₹400.00" in preview.issues[0]


def test_older_statement_after_newer_is_blocked(conn, account_id):
    run(conn, account_id, STATEMENT_1)
    older = [tx("2026-03-01", -10, 990, "x")]
    preview, _ = run(conn, account_id, older)
    assert not preview.ok and "oldest first" in preview.issues[0]


def test_two_identical_payments_in_one_statement_and_on_reupload(conn, account_id):
    rows = [tx("2026-04-01", -50, 950, "chai"), tx("2026-04-01", -50, 900, "chai")]
    preview, _ = run(conn, account_id, rows)
    assert len(preview.new_rows) == 2
    again, batch = run(conn, account_id, rows)
    assert len(again.duplicate_rows) == 2 and batch is None


def test_undo_latest_restores_checkpoint_and_blocks_earlier(conn, account_id):
    _, first = run(conn, account_id, STATEMENT_1)
    _, second = run(conn, account_id, [tx("2026-04-05", -200, 1150, "Fuel")])
    with pytest.raises(ValueError, match="not the latest"):
        undo_import(conn, first)
    undo_import(conn, second)
    acct = conn.execute("SELECT * FROM accounts WHERE id = ?", (account_id,)).fetchone()
    assert acct["closing_balance_paise"] == to_paise(1350)
    assert conn.execute("SELECT COUNT(*) FROM transactions").fetchone()[0] == 3
    # after undo the same file can be imported again
    _, again = run(conn, account_id, [tx("2026-04-05", -200, 1150, "Fuel")])
    assert again is not None


def test_raw_fields_are_read_only_but_interpretation_fields_are_not(conn, account_id):
    run(conn, account_id, STATEMENT_1)
    with pytest.raises(sqlite3.DatabaseError, match="read-only"):
        conn.execute("UPDATE transactions SET amount_paise = 1 WHERE id = 1")
    with pytest.raises(sqlite3.DatabaseError, match="read-only"):
        conn.execute("UPDATE transactions SET description = 'edited' WHERE id = 1")
    conn.execute("UPDATE transactions SET review_status = 'reviewed' WHERE id = 1")   # allowed


def test_upi_app_history_is_refused_to_avoid_double_counting(conn, account_id):
    preview, batch = run(conn, account_id, [tx("2026-04-01", -100, None)], role=ENRICHMENT)
    assert not preview.ok and "twice" in preview.issues[0] and batch is None


def test_statement_without_balance_dedupes_by_description(conn):
    card = conn.execute("INSERT INTO accounts (name, type) VALUES ('Card', 'credit_card')").lastrowid
    rows = [tx("2026-04-01", -300, None, "AMAZON"), tx("2026-04-02", -80, None, "ZOMATO")]
    preview, batch = run(conn, card, rows)
    assert preview.ok and batch and any("No running balance" in w for w in preview.warnings)
    again, batch2 = run(conn, card, rows)
    assert len(again.duplicate_rows) == 2 and batch2 is None


def test_statement_declared_closing_balance_is_reconciled(conn, account_id):
    preview, _ = run(conn, account_id, STATEMENT_1, closing_balance_paise=to_paise(9999))
    assert not preview.ok and "Closing balance mismatch" in preview.issues[0]


def test_memo_account_has_no_statements(conn):
    memo = conn.execute("SELECT id FROM accounts WHERE type = 'memo'").fetchone()["id"]
    preview = preview_import(conn, memo, statement(tx("2026-04-01", -1, 1)))
    assert not preview.ok
