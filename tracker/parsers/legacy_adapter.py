"""Wraps the original parser module (tracker/legacy/statement_parser.py) behind the
common StatementParser interface.

The original code is kept as it was (only its two `core.*` imports were pointed at
shims), so behaviour is unchanged. This adapter only converts its output dicts into
ParsedTransaction (integer paise, signed amounts). Each bank can later be rewritten
as its own parser file, one at a time, without touching anything else.
"""

from __future__ import annotations

from tracker.legacy import statement_parser as legacy
from tracker.legacy.core_shim import ParsingError
from tracker.money import to_paise
from tracker.parsers import register
from tracker.parsers.base import ENRICHMENT, LEDGER, ParsedStatement, ParsedTransaction


def to_parsed_transaction(raw: dict) -> ParsedTransaction:
    """Convert one dict from the original parsers into a ParsedTransaction."""
    amount = to_paise(raw["amount"])
    if amount is None:
        raise ParsingError("A parsed row has no amount.")
    amount = abs(amount)
    if raw["type"] == "withdrawal":
        amount = -amount
    elif raw["type"] != "credit":
        raise ParsingError(f"Unknown transaction type '{raw['type']}'.")

    return ParsedTransaction(
        date=raw["transaction_date"],
        amount_paise=amount,
        description=(raw.get("narration") or "").strip(),
        balance_paise=to_paise(raw.get("running_balance")),
        time=raw.get("transaction_time"),
        reference=raw.get("counterparty_identifier"),
        payment_mode=raw.get("payment_mode"),
        vendor_name=raw.get("vendor_name"),
    )


class LegacyParser:
    def __init__(self, key: str, role: str = LEDGER):
        self.key = key
        self.role = role

    def parse(self, file, *, password: str | None = None,
              filename: str | None = None) -> ParsedStatement:
        raw_rows = legacy.parse_statement(
            file, self.key, pdf_password=password, filename=filename
        )
        statement = ParsedStatement(
            source=self.key,
            role=self.role,
            transactions=[to_parsed_transaction(row) for row in raw_rows],
        )
        if not any(t.balance_paise is not None for t in statement.transactions):
            statement.warnings.append(
                "This statement has no running balance, so gaps and duplicates "
                "can't be verified with the balance chain."
            )
        return statement


# Bank statements -> imported into the ledger.
# BOB works from CSV only in the original code; BOB PDF is not supported yet.
register(LegacyParser("BOB"))
register(LegacyParser("RBL"))
register(LegacyParser("KOTAK"))
# UPI app histories -> enrichment only (not imported as accounts, see base.py).
register(LegacyParser("GPAY", role=ENRICHMENT))
register(LegacyParser("SUPERMONEY", role=ENRICHMENT))
