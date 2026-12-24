# Finance Tracker

A personal, local-first finance tracker that shows where every rupee goes. Your data stays in your own
browser on your own device. Design and decisions: [PLAN.md](PLAN.md).

**Status:** Tier 1, early. Working today: **Accounts** and **Import** (bank statements with a balance
check, preview and undo). The other screens in the sidebar are marked "soon".

## Run it

You need Python 3 only to hand the files to your browser. The app itself is plain JavaScript.

```
cd webapp
python serve.py
```

It opens http://127.0.0.1:8000. (Windows: use `python` or `py`. Mac and Linux: `python3`.)
Any static file server works too, for example `npx serve webapp`; it must be served over http, not opened
as a file.

1. **Accounts**: add each account with its statement format and opening balance.
2. **Import**: choose the account, drop the PDF or CSV, enter the password if the file has one, then check
   the preview. Confirm stays disabled while the balance check finds a problem.
3. Wrong import? **Undo this import** (the latest import of an account only).
4. **Backup**: Accounts page, "Download backup". Browsers can clear site data, so do this regularly.
   Restoring from a backup file is not built yet.

## Privacy

- Everything is read and stored in your browser. There is no server and no account.
- The page has a Content Security Policy that blocks every outside request: no scripts, fonts, images or
  network calls can leave the page (checked in a real browser run: zero requests beyond the local files).
- A PDF password is held in memory for that one import and is never saved or shown again.
- Statement text is treated as untrusted: a hostile narration is shown as plain text and never runs.
- Never commit real statements. `.gitignore` blocks `*.pdf`, `statements/` and database files; only the made-up
  fixtures in `webapp/tests/fixtures` are allowed.

## Statement formats

| Bank | PDF | CSV | Notes |
|---|---|---|---|
| Kotak | yes | yes | Credit/debit comes from the balance trend. |
| RBL | yes | yes | Same. The earlier version read single-amount debits as credits; fixed here. |
| Bank of Baroda | not yet | yes | Header-based CSV. The old headerless CSV layout is not ported. |
| Amazon ICICI card | no | no | Not written yet. |
| GPay, Super Money | no | no | Left out on purpose: they would double count bank payments. |

**Not verified on real statements.** Every parser is tested only against generated files that follow the
layouts described in the original parser code. Expect to adjust each bank once you try a real, redacted
statement. Scanned (image-only) PDFs need OCR, which is not built.

## Tests

```
cd webapp
npm install      # test-only dependencies (fake-indexeddb, pdfjs-dist for Node); the app needs none
npm test         # 46 tests: money, dates, balance chain, import/undo, storage, parsers, passwords
```

`webapp/tests/make_fixtures.py` regenerates the made-up statement PDFs (needs `reportlab` and `pypdf`).

## Styles

`webapp/app.css` is built from the Stitch design tokens and committed, so you do not need Node to run the app.
To change markup classes or tokens: `cd ui && npm install && npm run build`.
The icon font is a small subset: `scripts/subset_icons.py` (see its header) when you add an icon.

## Layout

- `webapp/`: the app. `js/` (logic and screens), `vendor/pdfjs` (PDF.js, Apache-2.0), `fonts/`, `serve.py`.
- `python-reference/`: the earlier Python version (SQLite and FastAPI). Kept as the specification and test
  source for the parsers and the balance check. Not the app. Run its tests: `cd python-reference && pip install -e ".[dev]" && python -m pytest`.
- `ui/`, `scripts/`: style and icon build tools.
