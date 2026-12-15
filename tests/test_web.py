import re
import sqlite3

import pytest
from fastapi.testclient import TestClient

from tests.helpers import make_text_pdf
from tests.test_legacy_parsers import KOTAK_LINES
from tracker.web.app import create_app

SECRET = "S3cretPassw0rd!"


@pytest.fixture
def client(tmp_path):
    app = create_app(tmp_path / "t.db")
    c = TestClient(app)
    c.db_path = tmp_path / "t.db"
    return c


def token(client, path="/accounts"):
    return re.search(r'name="csrf" value="([^"]+)"', client.get(path).text).group(1)


def add_account(client, **fields):
    data = {"csrf": token(client), "name": "Kotak Savings", "type": "bank", "parser": "KOTAK",
            "opening": "10000"}
    data.update(fields)
    return client.post("/accounts", data=data, follow_redirects=False)


@pytest.fixture
def kotak_pdf(tmp_path):
    path = tmp_path / "kotak.pdf"
    make_text_pdf(path, KOTAK_LINES)
    return path


def upload(client, path, account_id=2, password="", name=None):
    return client.post("/import/preview", data={
        "csrf": token(client, "/import"), "account_id": str(account_id), "password": password},
        files={"file": (name or path.name, path.read_bytes())})


# ---------------------------------------------------------------- pages and security
def test_pages_render_and_use_no_outside_resources(client):
    for path in ["/accounts", "/import", "/dashboard", "/transactions", "/review", "/people",
                 "/tags", "/settings"]:
        r = client.get(path)
        assert r.status_code == 200, path
        links = re.findall(r'(?:src|href)="([^"]+)"', r.text)
        assert all(not l.startswith(("http:", "https:", "//")) for l in links), (path, links)
    assert client.get("/nope").status_code == 404
    assert client.get("/").headers["content-type"].startswith("text/html")   # redirected to /import
    css = client.get("/static/app.css")
    assert css.status_code == 200
    assert "@import" not in css.text                                   # nothing fetched from elsewhere
    assert not re.findall(r"url\(\s*['\"]?(?:https?:)?//", css.text)  # fonts and images are local


def test_other_host_names_are_rejected(client):
    assert client.get("/import", headers={"host": "evil.example"}).status_code == 400


def test_posts_without_the_form_token_are_refused(client):
    assert client.post("/accounts", data={"name": "x", "type": "bank"}).status_code == 403
    assert client.post("/accounts", data={"csrf": "wrong", "name": "x"}).status_code == 403
    assert client.post("/import/undo/1", data={"csrf": "wrong"}).status_code == 403
    assert client.post("/import/commit", data={"token": "x"}).status_code == 403


# ---------------------------------------------------------------- accounts
def test_add_account_and_validation(client):
    assert add_account(client).headers["location"] == "/accounts?added=1"
    page = client.get("/accounts").text
    assert "Kotak Savings" in page and "No transactions yet" in page

    dup = add_account(client)
    assert "already+exists" in dup.headers["location"]
    assert "number" in add_account(client, name="B", opening="abc").headers["location"]
    assert "not+available" in add_account(client, name="C", parser="GPAY").headers["location"]   # UPI app history
    assert "Give+the+account+a+name" in add_account(client, name="  ").headers["location"]
    assert "nan" not in add_account(client, name="D", opening="nan").headers["location"].lower().replace("name", "")
    with sqlite3.connect(client.db_path) as c:
        assert c.execute("SELECT COUNT(*) FROM accounts WHERE name IN ('B','C','D')").fetchone()[0] == 0


def test_credit_card_can_link_to_a_bank_account(client):
    add_account(client)
    add_account(client, name="Card", type="credit_card", parser="", opening="", linked_bank="2")
    page = client.get("/accounts").text
    assert "Linked to" in page
    bad = add_account(client, name="Card2", type="credit_card", parser="", linked_bank="999")
    assert "link" in bad.headers["location"]


# ---------------------------------------------------------------- import flow
def test_full_import_flow_preview_commit_history_undo(client, kotak_pdf):
    add_account(client)
    r = upload(client, kotak_pdf)
    assert r.status_code == 200
    assert "3 new rows" in r.text and "Nothing has been saved yet" in r.text
    assert "₹9,550.00" in r.text and "₹57,550.00" in r.text           # expected and statement balances
    with sqlite3.connect(client.db_path) as c:
        assert c.execute("SELECT COUNT(*) FROM transactions").fetchone()[0] == 0   # preview saves nothing

    tok = re.search(r'name="token" value="([^"]+)"', r.text).group(1)
    done = client.post("/import/commit", data={"csrf": token(client, "/import"), "token": tok})
    assert "3 transactions imported into Kotak Savings" in done.text
    with sqlite3.connect(client.db_path) as c:
        assert c.execute("SELECT COUNT(*) FROM transactions").fetchone()[0] == 3
    history = client.get("/import").text
    assert "kotak.pdf" in history and "Committed" in history and ">Undo<" in history
    assert "₹57,550.00" in client.get("/accounts").text and "Reconciled" in client.get("/accounts").text

    again = client.post("/import/commit", data={"csrf": token(client, "/import"), "token": tok})
    assert "expired" in again.text                                      # a preview can be used once

    undo = client.post("/import/undo/1", data={"csrf": token(client, "/import")}, follow_redirects=True)
    assert "Import undone" in undo.text
    with sqlite3.connect(client.db_path) as c:
        assert c.execute("SELECT COUNT(*) FROM transactions").fetchone()[0] == 0
    assert "Undone" in client.get("/import").text


def test_reuploading_the_same_statement_adds_nothing(client, kotak_pdf):
    add_account(client)
    tok = re.search(r'name="token" value="([^"]+)"', upload(client, kotak_pdf).text).group(1)
    client.post("/import/commit", data={"csrf": token(client, "/import"), "token": tok})
    r = upload(client, kotak_pdf)
    assert "3 already imported" in r.text and "0 new rows" in r.text
    assert re.search(r"<button[^>]*disabled[^>]*>Confirm import", r.text)


def test_balance_gap_blocks_confirm_but_can_be_overridden(client, kotak_pdf):
    add_account(client, opening="9000")                  # statement implies 10,000
    r = upload(client, kotak_pdf)
    assert "1 problem" in r.text and "₹1,000.00" in r.text and "Import anyway" in r.text
    assert re.search(r"<button[^>]*disabled[^>]*>Confirm import", r.text)
    tok = re.search(r'name="token" value="([^"]+)"', r.text).group(1)

    blocked = client.post("/import/commit", data={"csrf": token(client, "/import"), "token": tok})
    assert "Confirm import" in blocked.text and "imported into" not in blocked.text   # still on step 2
    forced = client.post("/import/commit", data={"csrf": token(client, "/import"), "token": tok,
                                                 "allow_issues": "1"})
    assert "3 transactions imported" in forced.text and "unresolved problem" in forced.text
    # the account page shows the batch was forced in: opening 9,000 + rows (+47,550) != 57,550
    accounts_page = client.get("/accounts").text
    assert "Mismatch" in accounts_page and "₹1,000.00" in accounts_page


def test_bad_uploads_give_readable_errors(client, kotak_pdf, tmp_path):
    add_account(client)
    assert "Only PDF and CSV" in upload(client, kotak_pdf, name="statement.exe").text
    empty = tmp_path / "e.pdf"; empty.write_bytes(b"")
    assert "empty" in upload(client, empty).text
    junk = tmp_path / "junk.pdf"; junk.write_bytes(b"not a pdf at all")
    assert "Could not open the PDF" in upload(client, junk).text
    assert "Pick an account" in upload(client, kotak_pdf, account_id=1).text        # Memo has no format
    assert "expired" in client.post("/import/commit", data={"csrf": token(client, "/import"), "token": "bogus"}).text


# ---------------------------------------------------------------- passwords and files
def test_password_is_used_but_never_stored_or_echoed(client, tmp_path, monkeypatch):
    locked = tmp_path / "locked.pdf"
    make_text_pdf(locked, KOTAK_LINES, password=SECRET)
    add_account(client, password_protected="1")

    no_pw = upload(client, locked)
    assert "password protected" in no_pw.text
    wrong = upload(client, locked, password="wrong")
    assert "Could not open the PDF" in wrong.text and "wrong" not in wrong.text.replace("Could not open the PDF with the provided password", "")
    ok = upload(client, locked, password=SECRET)
    assert "3 new rows" in ok.text and SECRET not in ok.text and SECRET not in no_pw.text + wrong.text

    tok = re.search(r'name="token" value="([^"]+)"', ok.text).group(1)
    client.post("/import/commit", data={"csrf": token(client, "/import"), "token": tok})
    raw = client.db_path.read_bytes()
    assert SECRET.encode() not in raw
    with sqlite3.connect(client.db_path) as c:
        assert SECRET not in "\n".join(c.iterdump())
        assert c.execute("SELECT password_protected FROM accounts WHERE id = 2").fetchone()[0] == 1


def test_uploaded_statement_file_is_deleted_after_parsing(client, kotak_pdf, monkeypatch):
    import os
    from tracker.parsers import get_parser
    seen = []
    parser = get_parser("KOTAK")
    real = parser.parse

    def spy(file, **kw):
        seen.append(file)
        assert os.path.exists(file)             # exists while parsing
        return real(file, **kw)

    monkeypatch.setattr(parser, "parse", spy)
    add_account(client)
    upload(client, kotak_pdf)
    assert seen and not os.path.exists(seen[0])  # gone afterwards


def test_unexpected_parser_error_does_not_leak_details(client, kotak_pdf, monkeypatch):
    from tracker.parsers import get_parser
    parser = get_parser("KOTAK")
    monkeypatch.setattr(parser, "parse", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("secret detail 12345")))
    add_account(client)
    r = upload(client, kotak_pdf)
    assert r.status_code == 200 and "could not be read" in r.text and "secret detail" not in r.text
