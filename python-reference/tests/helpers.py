from __future__ import annotations

from datetime import date

from tracker.money import to_paise
from tracker.parsers.base import ParsedStatement, ParsedTransaction


def tx(day: str, amount: float, balance: float | None, desc: str = "") -> ParsedTransaction:
    """tx('2026-04-01', -450, 9550, 'Swiggy'): rupees in, ParsedTransaction out."""
    return ParsedTransaction(
        date=date.fromisoformat(day),
        amount_paise=to_paise(amount),
        description=desc or f"txn {day} {amount}",
        balance_paise=to_paise(balance),
    )


def statement(*rows: ParsedTransaction, **kwargs) -> ParsedStatement:
    return ParsedStatement(source="TEST", transactions=list(rows), **kwargs)


def make_text_pdf(path, lines: list[tuple[list[tuple[int, str]]]] | list, password: str | None = None):
    """Write a simple one-page PDF. Each line is a list of (x_position, text) cells."""
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfgen import canvas

    c = canvas.Canvas(str(path), pagesize=A4)
    c.setFont("Courier", 8)
    y = 800
    for cells in lines:
        for x, text in cells:
            c.drawString(x, y, text)
        y -= 14
    c.save()

    if password:
        from pypdf import PdfReader, PdfWriter
        writer = PdfWriter(clone_from=PdfReader(str(path)))
        writer.encrypt(password)
        with open(path, "wb") as fh:
            writer.write(fh)
