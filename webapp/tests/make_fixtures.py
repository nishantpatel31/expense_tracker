"""Regenerates the synthetic statement PDFs in tests/fixtures. Everything in them is made up.
Run only when the fixtures need to change:  python tests/make_fixtures.py  (needs reportlab and pypdf)
"""
from pathlib import Path

from pypdf import PdfReader, PdfWriter
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas

OUT = Path(__file__).parent / "fixtures"
OUT.mkdir(exist_ok=True)


def write(path, pages, password=None):
    c = canvas.Canvas(str(path), pagesize=A4)
    for lines in pages:
        c.setFont("Courier", 8)
        y = 800
        for cells in lines:
            for x, text in cells:
                c.drawString(x, y, text)
            y -= 14
        c.showPage()
    c.save()
    if password:
        writer = PdfWriter(clone_from=PdfReader(str(path)))
        writer.encrypt(password)
        with open(path, "wb") as fh:
            writer.write(fh)


# --- Kotak: # | Date | Description | Chq/Ref | Withdrawal | Deposit | Balance (blank amount column is just empty)
K_HEAD = [(30, "#"), (50, "Date"), (110, "Description"), (330, "Chq/Ref. No."), (400, "Withdrawal (Dr.)"), (465, "Deposit (Cr.)"), (525, "Balance")]
def krow(n, date, desc, ref, wd, dep, bal):
    cells = [(30, str(n)), (50, date), (110, desc), (330, ref)]
    if wd: cells.append((400, wd))
    if dep: cells.append((465, dep))
    cells.append((525, bal))
    return cells

kotak_page1 = [
    [(50, "Kotak Mahindra Bank")], [(50, "Account Statement")], [(50, "Account No: XXXXXX0000")],
    K_HEAD,
    [(110, "- - Opening Balance - -"), (525, "10,000.00")],
    krow(1, "01 Apr 2026", "UPI/412345678901/10:30:45/DR/swiggy@ybl", "000000000", "450.00", None, "9,550.00"),
    krow(2, "02 Apr 2026", "NEFT CR ACME PAYROLL SALARY", "000000000", None, "50,000.00", "59,550.00"),
    krow(3, "03 Apr 2026", "ATM WDL MG ROAD", "000000000", "2,000.00", None, "57,550.00"),
    [(110, "BANGALORE")],
    krow(4, "04 Apr 2026", "UPI/412345678999/09:15:00/DR/chai@okaxis", "000000000", "20.00", None, "57,530.00"),
]
kotak_page2 = [
    K_HEAD,
    krow(5, "05 Apr 2026", "IMPS CR REFUND AMAZON", "000000000", None, "799.00", "58,329.00"),
    [(110, "Closing Balance"), (525, "58,329.00")],
    [(50, "This is a computer generated statement")],
]
write(OUT / "kotak.pdf", [kotak_page1, kotak_page2])
write(OUT / "kotak_locked.pdf", [kotak_page1, kotak_page2], password="test1234")

# --- RBL: Date | Narration | Chq/Ref | Withdrawals | Deposits | Balance. One printed amount per row, except row 3.
R_HEAD = [(30, "Date"), (90, "Narration"), (300, "Chq/Ref"), (380, "Withdrawals"), (450, "Deposits"), (520, "Balance")]
rbl = [
    [(30, "RBL Bank Statement of Account")], [(30, "Customer ID: 00000")],
    R_HEAD,
    [(30, "01-04-2026"), (90, "UPI/123456789012/09:00:00/DR/zomato"), (300, "000111"), (380, "300.00"), (520, "9,700.00")],
    [(30, "02-04-2026"), (90, "NEFT SALARY ACME"), (300, "N0001234"), (450, "40,000.00"), (520, "49,700.00")],
    [(30, "03-04-2026"), (90, "POS PURCHASE BOOKSHOP"), (380, "100.00"), (450, "0.00"), (520, "49,600.00")],
    [(90, "MUMBAI IN")],
    [(30, "Total"), (380, "400.00"), (450, "40,000.00")],
]
write(OUT / "rbl.pdf", [rbl])

# A statement with no text at all (stands in for a scanned image)
c = canvas.Canvas(str(OUT / "blank.pdf"), pagesize=A4); c.showPage(); c.save()
print("fixtures written to", OUT)
