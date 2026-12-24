"""The one shape every statement parser must produce.

Each bank gets its own parser (a plugin) that returns a ParsedStatement. Nothing
downstream (balance chain, dedupe, database) knows anything about any bank.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from typing import Protocol

# role: "ledger" statements describe real movements on a bank / card account and are
# imported into the ledger. "enrichment" statements (GPay, Super Money) are UPI app
# histories of payments that ALSO appear on the bank statement. Importing them as
# accounts would count every UPI payment twice, so they are refused until the
# matching step exists (see README, "UPI app statements").
LEDGER = "ledger"
ENRICHMENT = "enrichment"


@dataclass(frozen=True)
class ParsedTransaction:
    date: date
    amount_paise: int              # signed: debit negative, credit positive
    description: str
    balance_paise: int | None = None   # running balance AFTER this row, when the statement has one
    time: str | None = None
    reference: str | None = None       # bank reference / UPI id / counterparty identifier
    payment_mode: str | None = None
    vendor_name: str | None = None


@dataclass
class ParsedStatement:
    source: str                                   # parser key, e.g. "KOTAK"
    role: str = LEDGER
    transactions: list[ParsedTransaction] = field(default_factory=list)
    # Optional, for parsers that can read them from the statement header/footer.
    opening_balance_paise: int | None = None
    closing_balance_paise: int | None = None
    warnings: list[str] = field(default_factory=list)


class StatementParser(Protocol):
    key: str
    role: str

    def parse(self, file, *, password: str | None = None,
              filename: str | None = None) -> ParsedStatement:
        """Parse one statement file.

        `password` is used only to open the file, kept in memory for this call, and
        never stored or logged. Raise ParsingError with a user-readable message on failure.
        """
        ...
