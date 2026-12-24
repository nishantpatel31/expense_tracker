"""Import flow: preview -> commit -> undo (PLAN.md section 10).

preview_import() never writes. It dedupes against what is already stored, runs the
balance-chain and continuity checks, and returns everything the person needs to
decide. commit_import() writes one batch. undo_import() removes the latest batch.
"""

from __future__ import annotations

import sqlite3
from collections import Counter
from dataclasses import dataclass, field

from tracker.ledger.chain import (
    BROKEN,
    UNCHECKED,
    ChainReport,
    check_chain,
    describe_issue,
    orient,
)
from tracker.money import format_inr
from tracker.parsers.base import LEDGER, ParsedStatement, ParsedTransaction


class ImportBlocked(Exception):
    """commit_import() was called on a preview that has blocking issues."""


@dataclass
class ImportPreview:
    account_id: int
    source: str
    file_name: str | None
    new_rows: list[ParsedTransaction] = field(default_factory=list)
    duplicate_rows: list[ParsedTransaction] = field(default_factory=list)
    chain: ChainReport | None = None
    issues: list[str] = field(default_factory=list)      # block the commit
    warnings: list[str] = field(default_factory=list)    # shown, don't block

    @property
    def ok(self) -> bool:
        return not self.issues


def _row_key(date_iso: str, amount: int, balance: int | None, description: str):
    # With a running balance the key is (date, amount, balance): robust to the same
    # transaction being worded or truncated differently on two statements, and two
    # identical ₹50 payments stay distinct because their balances differ. Without a
    # balance (credit cards) the description has to be part of the key.
    if balance is not None:
        return (date_iso, amount, balance)
    return (date_iso, amount, description.strip().lower())


def _key_of(t: ParsedTransaction):
    return _row_key(t.date.isoformat(), t.amount_paise, t.balance_paise, t.description)


def _stored_rows(conn: sqlite3.Connection, account_id: int) -> list[sqlite3.Row]:
    return conn.execute(
        "SELECT txn_date, amount_paise, balance_paise, description FROM transactions "
        "WHERE account_id = ? ORDER BY id", (account_id,)
    ).fetchall()


def chain_start(conn: sqlite3.Connection, account_id: int) -> int | None:
    """The balance the next imported row must continue from: the balance of the last stored
    row, or the account's opening balance when nothing is stored yet."""
    stored = conn.execute(
        "SELECT balance_paise FROM transactions WHERE account_id = ? ORDER BY id DESC LIMIT 1",
        (account_id,),
    ).fetchone()
    if stored is not None:
        return stored["balance_paise"]
    account = conn.execute(
        "SELECT opening_balance_paise FROM accounts WHERE id = ?", (account_id,)
    ).fetchone()
    return account["opening_balance_paise"] if account else None


def preview_import(conn: sqlite3.Connection, account_id: int,
                   statement: ParsedStatement, file_name: str | None = None) -> ImportPreview:
    account = conn.execute("SELECT * FROM accounts WHERE id = ?", (account_id,)).fetchone()
    if account is None:
        raise ValueError(f"No account with id {account_id}.")

    preview = ImportPreview(account_id=account_id, source=statement.source, file_name=file_name,
                            warnings=list(statement.warnings))

    if account["type"] == "memo":
        preview.issues.append("The Memo account has no statements to import.")
        return preview
    if statement.role != LEDGER:
        preview.issues.append(
            f"{statement.source} is a UPI app history. Those payments also appear on the bank "
            "statement, so importing it as an account would count them twice. It is not "
            "imported until the matching step exists."
        )
        return preview

    rows = orient(statement.transactions)
    if not rows:
        preview.issues.append("No transactions were found in this statement.")
        return preview

    stored = _stored_rows(conn, account_id)

    # 1. Dedupe against what is already stored (overlapping / re-uploaded statements).
    remaining = Counter(
        _row_key(r["txn_date"], r["amount_paise"], r["balance_paise"], r["description"])
        for r in stored
    )
    for row in rows:
        key = _key_of(row)
        if remaining[key] > 0:
            remaining[key] -= 1
            preview.duplicate_rows.append(row)
        else:
            preview.new_rows.append(row)

    if not preview.new_rows:
        preview.warnings.append("Nothing new: every row in this statement is already imported.")
        return preview

    # 2. Oldest first. A new row dated before the last imported date means this file
    #    belongs earlier in the sequence; importing it now would break the chain.
    if stored:
        last_date = max(r["txn_date"] for r in stored)
        older = [t for t in preview.new_rows if t.date.isoformat() < last_date]
        if older:
            preview.issues.append(
                f"{len(older)} row(s) are dated before your last imported transaction "
                f"({last_date}) and aren't already imported. Import statements oldest first."
            )
            return preview

    # 3. Balance chain: inside the batch, and continuity from the stored checkpoint.
    if stored:
        start = stored[-1]["balance_paise"]
        start_label = "last imported balance"
    else:
        start = account["opening_balance_paise"]
        start_label = "account opening balance"

    chain = check_chain(preview.new_rows, start)
    preview.chain = chain

    if chain.status == UNCHECKED:
        preview.warnings.append(
            "No running balance in this statement: duplicates are matched on date, amount and "
            "description, and missing rows can't be detected."
        )
    elif chain.status == BROKEN:
        for issue in chain.issues:
            is_continuity = issue.index == 0 and start is not None
            if is_continuity:
                text = describe_issue(issue, True) + f" (Compared with the {start_label}: "\
                    f"{format_inr(start)}.)"
            else:
                text = describe_issue(issue, False)
            preview.issues.append(text)

    # 4. Reconciliation against balances the parser could read from the statement itself.
    if chain.status != UNCHECKED:
        if statement.closing_balance_paise is not None and chain.closing_paise is not None \
                and statement.closing_balance_paise != chain.closing_paise:
            preview.issues.append(
                f"Closing balance mismatch: the statement says "
                f"{format_inr(statement.closing_balance_paise)} but the imported rows end at "
                f"{format_inr(chain.closing_paise)}."
            )
        if statement.opening_balance_paise is not None and chain.opening_paise is not None \
                and not stored and statement.opening_balance_paise != chain.opening_paise:
            preview.issues.append(
                f"Opening balance mismatch: the statement says "
                f"{format_inr(statement.opening_balance_paise)} but the rows imply "
                f"{format_inr(chain.opening_paise)}."
            )

    if start is None and chain.status != UNCHECKED and not stored:
        preview.warnings.append(
            "No opening balance is set on this account, so the first row was taken as the "
            "starting point. Set one to also catch a gap before the first statement."
        )
    return preview


def _refresh_checkpoint(conn: sqlite3.Connection, account_id: int) -> None:
    last = conn.execute(
        "SELECT balance_paise, txn_date FROM transactions WHERE account_id = ? "
        "ORDER BY id DESC LIMIT 1", (account_id,)
    ).fetchone()
    conn.execute(
        "UPDATE accounts SET closing_balance_paise = ?, last_txn_date = ? WHERE id = ?",
        (last["balance_paise"], last["txn_date"], account_id) if last else (None, None, account_id),
    )


def commit_import(conn: sqlite3.Connection, preview: ImportPreview,
                  allow_issues: bool = False) -> int | None:
    """Write the preview as one batch. Returns the batch id, or None if nothing was new."""
    if preview.issues and not allow_issues:
        raise ImportBlocked("; ".join(preview.issues))
    if not preview.new_rows:
        return None

    dates = [t.date.isoformat() for t in preview.new_rows]
    with conn:
        cursor = conn.execute(
            "INSERT INTO import_batches (account_id, file_name, status, period_start, period_end, "
            "row_count, duplicate_count) VALUES (?, ?, 'committed', ?, ?, ?, ?)",
            (preview.account_id, preview.file_name, min(dates), max(dates),
             len(preview.new_rows), len(preview.duplicate_rows)),
        )
        batch_id = cursor.lastrowid
        conn.executemany(
            "INSERT INTO transactions (account_id, batch_id, txn_date, txn_time, amount_paise, "
            "description, balance_paise, reference, payment_mode, vendor_name) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [
                (preview.account_id, batch_id, t.date.isoformat(), t.time, t.amount_paise,
                 t.description, t.balance_paise, t.reference, t.payment_mode, t.vendor_name)
                for t in preview.new_rows
            ],
        )
        _refresh_checkpoint(conn, preview.account_id)
    return batch_id


def undo_import(conn: sqlite3.Connection, batch_id: int) -> None:
    """Remove a batch. Only the latest committed batch of an account can be undone,
    because removing an earlier one would break the balance chain of the later ones."""
    batch = conn.execute("SELECT * FROM import_batches WHERE id = ?", (batch_id,)).fetchone()
    if batch is None:
        raise ValueError(f"No batch with id {batch_id}.")
    if batch["status"] != "committed":
        raise ValueError(f"Batch {batch_id} is already undone.")
    latest = conn.execute(
        "SELECT MAX(id) FROM import_batches WHERE account_id = ? AND status = 'committed'",
        (batch["account_id"],),
    ).fetchone()[0]
    if latest != batch_id:
        raise ValueError(
            f"Batch {batch_id} is not the latest import for this account (batch {latest} is). "
            "Undo the later batches first."
        )
    with conn:
        conn.execute("DELETE FROM transactions WHERE batch_id = ?", (batch_id,))
        conn.execute("UPDATE import_batches SET status = 'undone' WHERE id = ?", (batch_id,))
        _refresh_checkpoint(conn, batch["account_id"])
