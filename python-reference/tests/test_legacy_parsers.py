"""Your original parsers, run through the new interface on synthetic statements.

The PDFs here are generated, not real. They follow the column layout described in the
original Kotak parser's comments, so they prove the plumbing (open PDF -> parse ->
convert -> balance check -> database) and the password handling. They do NOT prove the
parsers handle every real statement; that needs real sample files.
"""

from datetime import date

import pytest

from tracker.legacy.core_shim import ParsingError
from tracker.ledger.importer import commit_import, preview_import
from tracker.money import to_paise
from tracker.parsers import available, get_parser
from tracker.parsers.base import ENRICHMENT, LEDGER
from tracker.parsers.legacy_adapter import to_parsed_transaction
from tests.helpers import make_text_pdf

HEADER = [(30, "#"), (50, "Date"), (130, "Description"), (300, "Chq/Ref. No."),
          (380, "Withdrawal (Dr.)"), (460, "Deposit (Cr.)"), (530, "Balance")]

KOTAK_LINES = [
    [(30, "Kotak Mahindra Bank")],
    [(30, "Savings Account Transactions")],
    HEADER,
    [(100, "-"), (130, "Opening Balance"), (530, "10,000.00")],
    [(30, "1"), (50, "01 Apr 2026"), (130, "UPI/111111111111/09:15:00/Swiggy"),
     (300, "000000000"), (380, "450.00"), (530, "9,550.00")],
    [(30, "2"), (50, "02 Apr 2026"), (130, "Salary credit"),
     (300, "000000000"), (460, "50,000.00"), (530, "59,550.00")],
    [(30, "3"), (50, "03 Apr 2026"), (130, "ATM WDL"),
     (300, "000000000"), (380, "2,000.00"), (530, "57,550.00")],
]


def test_registry_roles():
    assert {"BOB", "RBL", "KOTAK", "GPAY", "SUPERMONEY"} <= set(available())
    assert get_parser("kotak").role == LEDGER
    assert get_parser("GPAY").role == ENRICHMENT and get_parser("SUPERMONEY").role == ENRICHMENT


def test_conversion_makes_debits_negative_and_uses_paise():
    debit = to_parsed_transaction({
        "transaction_date": date(2026, 4, 1), "type": "withdrawal", "amount": 450.0,
        "running_balance": 9550.0, "narration": "Swiggy", "counterparty_identifier": "x",
        "payment_mode": "upi", "transaction_time": None, "vendor_name": None})
    credit = to_parsed_transaction({
        "transaction_date": date(2026, 4, 2), "type": "credit", "amount": 0.1 + 0.2,
        "running_balance": None, "narration": ""})
    assert debit.amount_paise == -45000 and debit.balance_paise == 955000
    assert credit.amount_paise == 30 and credit.balance_paise is None


def test_kotak_pdf_end_to_end(conn, tmp_path):
    pdf = tmp_path / "kotak.pdf"
    make_text_pdf(pdf, KOTAK_LINES)

    parsed = get_parser("KOTAK").parse(str(pdf), filename=str(pdf))
    assert [t.amount_paise for t in parsed.transactions] == [
        to_paise(-450), to_paise(50000), to_paise(-2000)]
    assert [t.balance_paise for t in parsed.transactions] == [
        to_paise(9550), to_paise(59550), to_paise(57550)]
    assert parsed.transactions[0].payment_mode is not None

    account = conn.execute(
        "INSERT INTO accounts (name, type, parser_key, opening_balance_paise) "
        "VALUES ('Kotak', 'bank', 'KOTAK', ?)", (to_paise(10000),)).lastrowid
    preview = preview_import(conn, account, parsed, file_name="kotak.pdf")
    assert preview.ok, preview.issues
    assert commit_import(conn, preview) == 1
    again = preview_import(conn, account, parsed, file_name="kotak.pdf")
    assert len(again.duplicate_rows) == 3 and not again.new_rows


def test_password_protected_pdf_and_password_is_never_stored(conn, tmp_path):
    secret = "S3cretPassw0rd!"
    pdf = tmp_path / "locked.pdf"
    make_text_pdf(pdf, KOTAK_LINES, password=secret)
    parser = get_parser("KOTAK")

    with pytest.raises(ParsingError, match="password protected"):
        parser.parse(str(pdf), filename=str(pdf))
    with pytest.raises(ParsingError, match="Could not open the PDF"):
        parser.parse(str(pdf), password="wrong", filename=str(pdf))

    parsed = parser.parse(str(pdf), password=secret, filename=str(pdf))
    assert len(parsed.transactions) == 3

    account = conn.execute(
        "INSERT INTO accounts (name, type, parser_key, password_protected) "
        "VALUES ('Kotak', 'bank', 'KOTAK', 1)").lastrowid
    commit_import(conn, preview_import(conn, account, parsed, file_name="locked.pdf"))
    dump = "\n".join(conn.iterdump())
    assert secret not in dump                       # only the flag is stored
    assert "password_protected" in dump


def test_bob_pdf_is_reported_as_unsupported_not_silently_empty(tmp_path):
    pdf = tmp_path / "bob.pdf"
    make_text_pdf(pdf, [[(30, "Bank of Baroda statement")]])
    with pytest.raises(ParsingError, match="only for GPay, RBL, Kotak"):
        get_parser("BOB").parse(str(pdf), filename=str(pdf))


def test_chain_check_blocks_rbl_rows_whose_direction_is_misread(conn, tmp_path):
    """KNOWN LIMITATION, kept visible on purpose.

    In the original RBL parser a row with a single amount column is read as a deposit
    (it only treats a row as a withdrawal when it sees three numbers). If a real RBL
    statement leaves the unused column blank, debits come out as credits. This test uses
    a synthetic statement with that layout. The point it locks in: the balance chain
    catches the mistake and the preview refuses to commit, so nothing wrong is saved.
    Once a real RBL sample confirms the layout, fix the parser and update this test.
    """
    cols = [(30, "Date"), (100, "Narration"), (300, "Chq/Ref No"),
            (380, "Withdrawals"), (450, "Deposits"), (520, "Balance")]
    lines = [
        [(30, "RBL Bank Statement of Account")], cols,
        [(30, "01-04-2026"), (100, "UPI/Swiggy order"), (300, "REF0001"), (380, "450.00"), (520, "9,550.00")],
        [(30, "02-04-2026"), (100, "Salary credit"), (300, "REF0002"), (450, "50,000.00"), (520, "59,550.00")],
        [(30, "03-04-2026"), (100, "ATM cash"), (300, "REF0003"), (380, "2,000.00"), (520, "57,550.00")],
    ]
    pdf = tmp_path / "rbl.pdf"
    make_text_pdf(pdf, lines)
    parsed = get_parser("RBL").parse(str(pdf), filename=str(pdf))

    account = conn.execute(
        "INSERT INTO accounts (name, type, parser_key, opening_balance_paise) "
        "VALUES ('RBL', 'bank', 'RBL', ?)", (to_paise(10000),)).lastrowid
    preview = preview_import(conn, account, parsed, file_name="rbl.pdf")
    assert not preview.ok
    assert any("₹900.00" in issue for issue in preview.issues)      # row 1 vs opening balance
    assert any("₹4,000.00" in issue for issue in preview.issues)    # row 3 vs row 2
    assert conn.execute("SELECT COUNT(*) FROM transactions").fetchone()[0] == 0
