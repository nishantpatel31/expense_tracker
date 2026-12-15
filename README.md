# Finance Tracker

Personal, local-first finance tracker. Design and decisions are in [PLAN.md](PLAN.md).

Status: **Tier 1, steps 1 to 3**: accounts, parser interface, balance-chain import with preview and
undo, and a local web app with the **Accounts** and **Import** screens (built from the Stitch design).
The other screens in the sidebar are marked "soon".

## Run the web app

```bash
pip install -e ".[dev]"
python -m tracker.web              # opens http://127.0.0.1:8000 ; data is kept in data/tracker.db
python -m tracker.web --db other.db --port 8100 --no-browser
```

1. **Accounts**: add each account with its statement format and opening balance.
2. **Import**: choose the account, drop the PDF or CSV, enter the password if it has one, then
   check the preview. Confirm is disabled while the balance check finds a problem.
3. Wrong import? **Undo this import** (latest import of an account only).

The app listens on 127.0.0.1 only, makes no requests to the internet (fonts, icons and styles are
bundled), deletes the uploaded file straight after reading it, and never stores the PDF password.

## Run from the command line (same logic, no browser)

```bash
pip install -e ".[dev]"
python -m pytest                      # 41 tests, all on generated data

python -m tracker.cli init
python -m tracker.cli add-account --name "Kotak Savings" --type bank --parser KOTAK \
        --opening 12345.67 --password-protected
python -m tracker.cli import statement.pdf --account 2            # preview only, saves nothing
python -m tracker.cli import statement.pdf --account 2 --commit   # save
python -m tracker.cli undo --batch 1                              # latest batch only
python -m tracker.cli accounts
```

`--opening` is the balance before the first row you will import. With it, a gap before the
first statement is caught too. For a password-protected PDF you are asked at a hidden prompt;
the password is held in memory for that one import and never stored or logged.

## How an import is checked

1. **Dedupe** against what is already stored, so overlapping or re-uploaded statements add nothing.
2. **Order**: statements must be imported oldest first.
3. **Balance chain**: previous balance + amount must equal each row's balance, starting from the
   stored closing balance of the account (or its opening balance on the first import).
   A failure reports the size of the difference, which is the missing amount.
4. Problems block the commit. `--force` overrides after you have read them.

Raw transaction fields are read-only in the database (a trigger enforces it). Amounts are integer
paise, never floats.

## Layout

```
tracker/legacy/statement_parser.py   your original parsers, unchanged except two import lines*
tracker/legacy/core_shim.py          stand-ins for core.exceptions / core.error_handler
tracker/parsers/                     common ParsedStatement shape, registry, adapter around the legacy code
tracker/ledger/chain.py              balance chain check
tracker/ledger/importer.py           preview, commit, undo
tracker/db.py, money.py, cli.py
tracker/web/                         FastAPI app, templates, bundled fonts and built CSS
ui/                                  Tailwind config (Stitch design tokens) and CSS build input
scripts/subset_icons.py              shrinks the icon font to the icons actually used
tests/                               generated data only, no real statements
```

### Changing the look
The built stylesheet `tracker/web/static/app.css` is committed, so you don't need Node to run the app.
Only after editing templates or `ui/tailwind.config.js`: `cd ui && npm install && npm run build`.

\* The file was also converted from Windows to Unix line endings. Nothing else differs.

## Parser coverage today

| Source | Works | Notes |
|---|---|---|
| Kotak PDF | yes | Direction and amount are derived from the balance change, which makes the chain check weaker for Kotak (see below) |
| RBL PDF | yes, with a known risk | A row with one amount column is read as a deposit. See the limitation test in `tests/test_legacy_parsers.py` |
| Bank of Baroda | CSV only | **No PDF parser.** Importing a BoB PDF gives a clear "not supported" error |
| Amazon ICICI credit card | **missing** | Needs a parser. Cards have no running balance, so they reconcile on statement totals instead |
| GPay, Super Money | parsed, **not imported** | These are UPI app histories of payments that also appear on the bank statement. Importing them as accounts would count each payment twice, so the importer refuses them until a matching step exists |

## Known limitations

- Kotak: because the amount is recomputed from the balance difference, a missing row is
  absorbed into the next row's amount instead of being flagged. Fixing this means using the
  printed amount and the balance only to decide direction. Needs a real Kotak sample.
- RBL: see above. The chain check blocks a wrongly-read statement, so nothing wrong is saved,
  but the statement would be rejected rather than imported.
- The first row of a first import can't be direction-checked unless the account has an
  opening balance.
- Statement-declared opening/closing balances are only reconciled when a parser provides them.
  The original parsers don't read them yet.
- Undo only works on the latest batch of an account.
- Generated test PDFs follow the layout described in the original parsers' comments. They
  prove the plumbing, not that every real statement parses.

## About the Stitch screens
The Stitch export is used for layout, style and components only. `PLAN.md` decides fields, rules and
numbers. Built so far: Accounts and Import (all three steps, history, undo). Not built yet: Dashboard,
Transactions and the drawer, Review queue, People, Tags and rules, Settings.

## Privacy

`data/`, `*.db`, `*.pdf` and `statements/` are git-ignored. Do not commit real statements,
account numbers or names. Only generated, fake samples belong in the repository.
