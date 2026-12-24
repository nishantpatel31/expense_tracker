"""SQLite storage. Only the tables Tier 1 steps 1-2 need exist so far.

Allocations, categories, tags, people, claims, rules and the rest (PLAN.md
section 9) are added when their tier starts, not before.
"""

from __future__ import annotations

import sqlite3
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS accounts (
    id                      INTEGER PRIMARY KEY,
    name                    TEXT NOT NULL UNIQUE,
    type                    TEXT NOT NULL CHECK (type IN
                                ('bank', 'credit_card', 'wallet', 'cash', 'memo')),
    institution             TEXT,
    parser_key              TEXT,                 -- e.g. KOTAK, RBL, BOB
    password_protected      INTEGER NOT NULL DEFAULT 0,   -- flag only, never the password
    opening_balance_paise   INTEGER,              -- balance before the first imported row
    linked_bank_account_id  INTEGER REFERENCES accounts(id),  -- for cards (bill payment pairing)
    -- checkpoint, recomputed after every commit / undo
    closing_balance_paise   INTEGER,
    last_txn_date           TEXT
);

CREATE TABLE IF NOT EXISTS import_batches (
    id               INTEGER PRIMARY KEY,
    account_id       INTEGER NOT NULL REFERENCES accounts(id),
    file_name        TEXT,
    status           TEXT NOT NULL CHECK (status IN ('committed', 'undone')),
    period_start     TEXT,
    period_end       TEXT,
    row_count        INTEGER NOT NULL,
    duplicate_count  INTEGER NOT NULL DEFAULT 0,
    created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS transactions (
    id               INTEGER PRIMARY KEY,         -- insertion order = statement order
    account_id       INTEGER NOT NULL REFERENCES accounts(id),
    batch_id         INTEGER NOT NULL REFERENCES import_batches(id),
    txn_date         TEXT NOT NULL,               -- ISO yyyy-mm-dd
    txn_time         TEXT,
    amount_paise     INTEGER NOT NULL,            -- signed: debit negative, credit positive
    description      TEXT NOT NULL DEFAULT '',
    balance_paise    INTEGER,                     -- running balance after this row, if the statement has one
    reference        TEXT,                        -- bank reference / UPI id / counterparty identifier
    payment_mode     TEXT,
    vendor_name      TEXT,
    -- interpretation fields (editable)
    linked_txn_id    INTEGER REFERENCES transactions(id),
    review_status    TEXT NOT NULL DEFAULT 'new'
);

CREATE INDEX IF NOT EXISTS idx_txn_account_date ON transactions(account_id, txn_date);

-- Rule 9 in PLAN.md: raw fields never change after import. Fixing a tag later edits
-- interpretation tables only, so re-importing or editing can't destroy raw data.
-- (Deleting a whole batch via undo is allowed.)
CREATE TRIGGER IF NOT EXISTS transactions_raw_readonly
BEFORE UPDATE OF account_id, batch_id, txn_date, txn_time, amount_paise,
                 description, balance_paise, reference ON transactions
BEGIN
    SELECT RAISE(ABORT, 'raw transaction fields are read-only');
END;
"""


def connect(path: str | Path = "data/tracker.db") -> sqlite3.Connection:
    if str(path) != ":memory:":
        Path(path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db(conn: sqlite3.Connection) -> None:
    conn.executescript(SCHEMA)
    # Built-in Memo account: entries with no bank movement (a friend paid for me).
    # Excluded from balances and reconciliation.
    conn.execute(
        "INSERT OR IGNORE INTO accounts (name, type, institution) VALUES ('Memo', 'memo', NULL)"
    )
    conn.commit()
