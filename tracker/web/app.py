"""Local web app (FastAPI + Jinja). Runs on this computer only.

Security choices, because this app handles bank data:
* Bound to 127.0.0.1 by the launcher, and a Host check rejects anything else (DNS rebinding).
* Every POST needs a per-run token that only pages served by this app contain (CSRF).
* An uploaded statement is written to a temporary file, parsed, and deleted straight away.
* A PDF password is read from the form, passed to the parser, and dropped. It is never put in
  the database, the preview cache, a log line or a template.
* All pages, fonts and icons come from this app. Nothing is loaded from the internet.
"""

from __future__ import annotations

import hmac
import logging
import os
import secrets
import tempfile
import time
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path
from urllib.parse import quote_plus

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import HTMLResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from starlette.middleware.trustedhost import TrustedHostMiddleware

from tracker import db
from tracker.legacy.core_shim import ParsingError
from tracker.ledger.chain import row_checks
from tracker.ledger.importer import (
    ImportBlocked,
    chain_start,
    commit_import,
    preview_import,
    undo_import,
)
from tracker.money import format_inr, to_paise
from tracker.parsers import available, get_parser
from tracker.parsers.base import LEDGER

log = logging.getLogger("tracker.web")

HERE = Path(__file__).parent
MAX_UPLOAD_BYTES = 25 * 1024 * 1024
ALLOWED_EXTENSIONS = {".pdf", ".csv"}
ACCOUNT_TYPES = [("bank", "Bank account"), ("credit_card", "Credit card"),
                 ("wallet", "Wallet"), ("cash", "Cash")]
PREVIEW_TTL_SECONDS = 30 * 60
PREVIEW_CACHE_MAX = 20

PLACEHOLDER_PAGES = {
    "dashboard": ("Dashboard", "dashboard"),
    "transactions": ("Transactions", "receipt_long"),
    "review": ("Review queue", "rate_review"),
    "people": ("People", "group"),
    "tags": ("Tags and rules", "label"),
    "settings": ("Settings", "settings"),
}


def ledger_parser_keys() -> list[str]:
    """Parsers whose statements can be imported as an account (UPI app histories are refused)."""
    return [k for k in available() if get_parser(k).role == LEDGER]


def parse_rupees(text: str | None) -> int | None:
    """'12,345.67' -> paise. Blank -> None. Raises ValueError with a readable message."""
    cleaned = (text or "").replace(",", "").replace("₹", "").strip()
    if not cleaned:
        return None
    try:
        value = Decimal(cleaned)
    except InvalidOperation:
        raise ValueError("Opening balance must be a number, for example 12345.67") from None
    if not value.is_finite():
        raise ValueError("Opening balance must be a number, for example 12345.67")
    return to_paise(value)


def create_app(db_path: str | Path = "data/tracker.db") -> FastAPI:
    app = FastAPI(title="Finance tracker", docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(TrustedHostMiddleware,
                       allowed_hosts=["localhost", "127.0.0.1", "testserver"])
    app.mount("/static", StaticFiles(directory=HERE / "static"), name="static")

    templates = Jinja2Templates(directory=str(HERE / "templates"))
    templates.env.filters["inr"] = format_inr
    templates.env.filters["dmy"] = lambda iso: (
        date.fromisoformat(iso).strftime("%d %b %Y") if iso else "never")
    templates.env.globals["ledger_parser_keys"] = ledger_parser_keys

    csrf_token = secrets.token_urlsafe(32)
    previews: dict[str, dict] = {}          # token -> {"statement", "account_id", "file_name", "at"}

    with db.connect(db_path) as init_conn:
        db.init_db(init_conn)

    # ---- helpers ---------------------------------------------------------------------------
    def open_db():
        return db.connect(db_path)

    def check_csrf(token: str):
        if not hmac.compare_digest(token or "", csrf_token):
            raise HTTPException(status_code=403, detail="Form expired. Reload the page and try again.")

    def render(request: Request, name: str, **context):
        context.update(csrf=csrf_token, path=request.url.path)
        return templates.TemplateResponse(request, name, context)

    def remember_preview(statement, account_id: int, file_name: str) -> str:
        now = time.time()
        for key in [k for k, v in previews.items() if now - v["at"] > PREVIEW_TTL_SECONDS]:
            del previews[key]
        while len(previews) >= PREVIEW_CACHE_MAX:
            del previews[min(previews, key=lambda k: previews[k]["at"])]
        token = secrets.token_urlsafe(16)
        previews[token] = {"statement": statement, "account_id": account_id,
                           "file_name": file_name, "at": now}
        return token

    def account_rows(conn):
        rows = []
        for a in conn.execute("SELECT * FROM accounts ORDER BY type = 'memo', id").fetchall():
            info = dict(a)
            total = conn.execute(
                "SELECT COALESCE(SUM(amount_paise), 0) AS s, COUNT(*) AS n FROM transactions "
                "WHERE account_id = ?", (a["id"],)).fetchone()
            info["txn_count"] = total["n"]
            if a["type"] in ("memo",):
                info["status"] = "memo"
            elif total["n"] == 0:
                info["status"] = "empty"
            elif a["closing_balance_paise"] is None:
                info["status"] = "no_balance"
            elif a["opening_balance_paise"] is None:
                info["status"] = "no_opening"
            else:
                diff = a["opening_balance_paise"] + total["s"] - a["closing_balance_paise"]
                info["status"] = "ok" if diff == 0 else "mismatch"
                info["diff"] = diff
            if a["linked_bank_account_id"]:
                linked = conn.execute("SELECT name FROM accounts WHERE id = ?",
                                      (a["linked_bank_account_id"],)).fetchone()
                info["linked_name"] = linked["name"] if linked else None
            rows.append(info)
        return rows

    def importable_accounts(conn):
        keys = set(ledger_parser_keys())
        return [dict(a) for a in conn.execute(
            "SELECT * FROM accounts WHERE type != 'memo' ORDER BY id").fetchall()
            if a["parser_key"] in keys]

    def history(conn):
        rows = conn.execute(
            "SELECT b.*, a.name AS account_name FROM import_batches b "
            "JOIN accounts a ON a.id = b.account_id ORDER BY b.id DESC LIMIT 25").fetchall()
        latest = {r["account_id"]: r["id"] for r in conn.execute(
            "SELECT account_id, MAX(id) AS id FROM import_batches WHERE status = 'committed' "
            "GROUP BY account_id")}
        return [dict(r, can_undo=(r["status"] == "committed" and latest.get(r["account_id"]) == r["id"]))
                for r in rows]

    def import_page(request, conn, *, step=1, error=None, notice=None, **extra):
        return render(request, "import.html", step=step, error=error, notice=notice,
                      accounts=importable_accounts(conn), history=history(conn), **extra)

    def preview_context(conn, token: str, entry: dict):
        statement, account_id = entry["statement"], entry["account_id"]
        preview = preview_import(conn, account_id, statement, file_name=entry["file_name"])
        checks = row_checks(preview.new_rows, chain_start(conn, account_id)) \
            if preview.new_rows and preview.chain and preview.chain.status != "unchecked" else []
        account = conn.execute("SELECT * FROM accounts WHERE id = ?", (account_id,)).fetchone()
        return dict(preview=preview, token=token, account=dict(account), file_name=entry["file_name"],
                    rows=list(zip(preview.new_rows, checks or [None] * len(preview.new_rows))))

    # ---- routes ----------------------------------------------------------------------------
    @app.get("/", include_in_schema=False)
    def home():
        return RedirectResponse("/import", status_code=303)

    @app.get("/accounts", response_class=HTMLResponse)
    def accounts_page(request: Request, added: str | None = None, error: str | None = None):
        with open_db() as conn:
            banks = [dict(r) for r in conn.execute(
                "SELECT id, name FROM accounts WHERE type = 'bank' ORDER BY name")]
            return render(request, "accounts.html", accounts=account_rows(conn), banks=banks,
                          account_types=ACCOUNT_TYPES, parsers=ledger_parser_keys(),
                          added=added, error=error)

    @app.post("/accounts")
    def create_account(request: Request,
                       csrf: str = Form(""), name: str = Form(""), type: str = Form("bank"),
                       institution: str = Form(""), parser: str = Form(""),
                       opening: str = Form(""), password_protected: str = Form(""),
                       linked_bank: str = Form("")):
        check_csrf(csrf)
        name = name.strip()
        problems = []
        if not name:
            problems.append("Give the account a name.")
        if type not in dict(ACCOUNT_TYPES):
            problems.append("Pick an account type.")
        parser_key = parser.strip().upper() or None
        if parser_key and parser_key not in ledger_parser_keys():
            problems.append("That statement format is not available.")
        try:
            opening_paise = parse_rupees(opening)
        except ValueError as exc:
            problems.append(str(exc))
            opening_paise = None
        with open_db() as conn:
            if name and conn.execute("SELECT 1 FROM accounts WHERE name = ?", (name,)).fetchone():
                problems.append(f"An account named '{name}' already exists.")
            linked_id = None
            if linked_bank.strip():
                row = conn.execute("SELECT id FROM accounts WHERE id = ? AND type = 'bank'",
                                   (linked_bank.strip(),)).fetchone() if linked_bank.strip().isdigit() else None
                if row is None:
                    problems.append("Pick a bank account to link this card to.")
                else:
                    linked_id = row["id"]
            if problems:
                return RedirectResponse("/accounts?error=" + quote_plus(" ".join(problems)),
                                        status_code=303)
            conn.execute(
                "INSERT INTO accounts (name, type, institution, parser_key, password_protected, "
                "opening_balance_paise, linked_bank_account_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (name, type, institution.strip() or None, parser_key,
                 1 if password_protected else 0, opening_paise,
                 linked_id if type == "credit_card" else None))
            conn.commit()
        return RedirectResponse("/accounts?added=1", status_code=303)

    @app.get("/import", response_class=HTMLResponse)
    def import_form(request: Request, undone: str | None = None, error: str | None = None):
        with open_db() as conn:
            notice = "Import undone. The batch was removed and the account balance restored." if undone else None
            return import_page(request, conn, notice=notice, error=error)

    @app.post("/import/preview", response_class=HTMLResponse)
    async def import_preview(request: Request, csrf: str = Form(""), account_id: int = Form(...),
                             password: str = Form(""), file: UploadFile = File(...)):
        check_csrf(csrf)
        with open_db() as conn:
            account = conn.execute("SELECT * FROM accounts WHERE id = ?", (account_id,)).fetchone()
            if account is None or not account["parser_key"] or account["parser_key"] not in ledger_parser_keys():
                return import_page(request, conn, error="Pick an account that has a statement format set.")

            file_name = os.path.basename(file.filename or "statement")
            suffix = Path(file_name).suffix.lower()
            if suffix not in ALLOWED_EXTENSIONS:
                return import_page(request, conn, error="Only PDF and CSV statements can be imported.")
            data = await file.read(MAX_UPLOAD_BYTES + 1)
            if not data:
                return import_page(request, conn, error="That file is empty.")
            if len(data) > MAX_UPLOAD_BYTES:
                return import_page(request, conn, error="That file is larger than 25 MB.")

            pdf_password = password or None
            password = ""                       # drop the form copy right away
            tmp_path = None
            try:
                with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
                    tmp.write(data)
                    tmp_path = tmp.name
                statement = get_parser(account["parser_key"]).parse(
                    tmp_path, password=pdf_password, filename=file_name)
            except ParsingError as exc:
                return import_page(request, conn, error=str(exc))
            except Exception:
                log.exception("Unexpected error while parsing %s", account["parser_key"])
                return import_page(request, conn, error=(
                    "This file could not be read. It may not be a statement in the format set for "
                    "this account. Check the statement format on the Accounts page."))
            finally:
                pdf_password = None
                data = b""
                if tmp_path:
                    try:
                        os.unlink(tmp_path)
                    except OSError:
                        log.warning("Could not delete temporary statement file")

            token = remember_preview(statement, account_id, file_name)
            ctx = preview_context(conn, token, previews[token])
            return import_page(request, conn, step=2, **ctx)

    @app.post("/import/commit", response_class=HTMLResponse)
    def import_commit(request: Request, csrf: str = Form(""), token: str = Form(""),
                      allow_issues: str = Form("")):
        check_csrf(csrf)
        entry = previews.get(token)
        with open_db() as conn:
            if entry is None:
                return import_page(request, conn, error="That preview has expired. Upload the file again.")
            # Re-check against the database as it is now, in case something changed since the preview.
            preview = preview_import(conn, entry["account_id"], entry["statement"],
                                     file_name=entry["file_name"])
            try:
                batch_id = commit_import(conn, preview, allow_issues=bool(allow_issues))
            except ImportBlocked:
                return import_page(request, conn, step=2, **preview_context(conn, token, entry))
            previews.pop(token, None)
            account = conn.execute("SELECT * FROM accounts WHERE id = ?", (entry["account_id"],)).fetchone()
            return import_page(request, conn, step=3, batch_id=batch_id, preview=preview,
                               account=dict(account), file_name=entry["file_name"],
                               forced=bool(preview.issues))

    @app.post("/import/undo/{batch_id}")
    def import_undo(batch_id: int, csrf: str = Form("")):
        check_csrf(csrf)
        with open_db() as conn:
            try:
                undo_import(conn, batch_id)
            except ValueError as exc:
                return RedirectResponse("/import?error=" + quote_plus(str(exc)), status_code=303)
        return RedirectResponse("/import?undone=1", status_code=303)

    @app.get("/{page}", response_class=HTMLResponse, include_in_schema=False)
    def placeholder(request: Request, page: str):
        if page not in PLACEHOLDER_PAGES:
            raise HTTPException(status_code=404)
        title, icon = PLACEHOLDER_PAGES[page]
        return render(request, "placeholder.html", title=title, icon=icon)

    return app
