# Personal Finance Tracker: Planning Document

Status: planning (no code yet). Personal use, local-first, planned to be open-sourced on GitHub.

## 1. Goals

1. Show where every rupee goes, with "Other" kept small.
2. Show income, outflow and the gap between them (savings or loss).
3. Show money I have, money I owe, and money owed to me.
4. Support planning: monthly budget vs actual, goal clarity.
5. Let me compare spends by quality (healthy vs unhealthy, worth it vs nonsense, bike vs car).
6. Import about 2 years of history from PDF statements, and keep importing safely.

## 2. Why the first attempt failed (and the rule that prevents it)

Features and tags were built before the money model. Each new case became a new tag or feature.

**Rule: every new case must be expressed by combining the existing fields. If a case needs a new table or a new flow type, stop and discuss first.**

## 3. Core model: one ledger, three layers, many lenses

| Layer | Holds | Editable |
|---|---|---|
| Transaction | Raw bank/card/cash movement | Never |
| Allocation lines | What the money meant (the 4 marking fields) | Yes |
| Lenses | Saved filters that produce reports | Yes, no data change |

Every transaction is valid with just one auto-generated allocation line. Extra detail is optional enrichment.

## 4. The 4 marking fields

Marking a transaction means setting these on its allocation line(s). Only **Flow** is always required, and it is usually filled automatically by rules.

| # | Field | Question it answers | Values |
|---|---|---|---|
| 1 | **Flow** | What happened to the money? | Income, Expense, Investment, Transfer, Lent, Borrowed, Settlement, Refund (fixed list, never grows) |
| 2 | **Category** | What was it for? | Hierarchical tree, with a separate root per flow (see 4.2) |
| 3 | **Beneficiary** | Who benefited? | Self, Family, Household, Others |
| 4 | **Tags** | What quality or detail? | Many per line, user-defined, grouped (Health, Vehicle, Value, ...) |

A fifth, contextual field, **Person**, appears only where a flow needs one (Lent, Borrowed, Settlement, Transfer: Family). It is a link to the `people` table, not a free tag.

### 4.1 Which fields apply to which flow (this prevents conflicts)

Legend: **R** required, **O** optional, **-** not allowed (hidden in UI), **A** auto-inherited.

| Flow | Category | Beneficiary | Tags | Person | Notes |
|---|---|---|---|---|---|
| Expense | R | R (default Self) | O | - | Counts as spend |
| Income | R (income tree) | - | O | O | Salary, interest, ROI, cashback |
| Investment | R (investment tree) | - | O | - | SIP, stocks, FD, gold. Never counts as spend |
| Transfer | O (subtype) | - | O | O (required for Family subtype) | Own accounts, card bill payment, ATM to cash, Transfer: Family |
| Lent | - | - | O | R (or "Unassigned friends") | Creates a claim. Not an expense |
| Borrowed | - | - | O | R | Creates a claim. Not income |
| Settlement | - | - | O | R | Reduces claims. Not income or expense |
| Refund | A (from original) | A | A | - | Links to the original expense |

Why this works: the user never sees a field that doesn't apply, so a Transfer can't end up with a beneficiary and an Investment can't end up in "spend".

### 4.2 Category trees (one root per flow)

- Expense: Food, Groceries, Fuel, Transport, Bills and utilities, Housing, Health, Shopping, Entertainment, Education, Travel, Insurance, Fees and interest, Gifts, Other
- Income: Salary, Interest, ROI and dividends, Cashback and rewards, Side income, Other
- Investment: Mutual funds and SIP, Stocks, FD and RD, Gold, Other
- Transfer subtypes: Own account, Credit card bill, Cash withdrawal, Family, Wallet top-up

"Other" is allowed but is tracked as a health metric: the dashboard shows its share, and the review queue pushes large "Other" items to be fixed.

### 4.3 Tags

- Tags belong to **tag groups** the user creates (Health: healthy, unhealthy. Vehicle: bike, 4-wheel. Value: worth it, nonsense).
- A line can hold many tags, but at most one tag per group by default. This stops "healthy" and "unhealthy" on the same line. The rule is switchable per group.
- Tags are never mandatory. Untagged is a valid state.
- Tags attach to the allocation line, so they work for a whole bill and for a single split line.
- Rules can auto-add tags (Petrol pump: Vehicle = bike).

## 5. Conflict rules (enforced by the app)

1. Allocation line amounts must sum exactly to the transaction amount. Save is blocked otherwise.
2. A line's flow must match the transaction's direction: debits can hold Expense, Investment, Transfer, Lent, Settlement (paying back). Credits can hold Income, Transfer, Borrowed, Settlement (being repaid), Refund.
3. Transfers must be paired (bank debit with the matching card or account credit). Unpaired transfers appear in the review queue.
4. Credit card bill payment is always a Transfer on both sides. Only the individual card purchases are expenses. This prevents the double count.
5. Lent and Borrowed require a person. "Unassigned friends" is a valid person.
6. A claim below the threshold (default ₹200, editable) is not created. The amount becomes an Expense with beneficiary Others.
7. Settlement can't exceed the open claim balance. Any excess prompts: "Treat the rest as income / new claim in the other direction?"
8. Refund must link to an original transaction, or be explicitly marked "original unknown".
9. Raw transaction fields (date, amount, description, bank reference) are read-only after import.
10. Tags with group "exclusive" can't hold two tags from the same group on one line.

## 6. Every case mapped to the fields

| Case | Lines | Result |
|---|---|---|
| Swiggy order | Expense / Food / Self / Health: unhealthy | Rule does it automatically |
| DMart ₹3,000, no item entry | 1 line: Expense / Groceries / Family | Level 0, auto from rule |
| DMart, quick split | Lines by %: Groceries-Family 60%, Groceries-Self 20%, Shopping-Household 20% | Level 1, sliders |
| DMart, bill upload | Item lines extracted from the receipt, each categorised and tagged (healthy / for me / for family) | Level 2, review before save |
| Blinkit or Amazon with no items | 1 line from merchant rule, or upload the invoice | Same levels as above |
| Party, paid ₹5,000, share ₹800 | Expense / Food / Self ₹800, plus Lent ₹4,200 (people named or "Unassigned friends") | Split across two flows |
| Friend pays for me | Manual entry on the "Memo" account (no bank movement): Expense / category / Self for my share, plus a Borrowed claim for the same amount | My share counts as spend on that date. Repaying later is a Settlement, not a second expense |
| Friend repays by UPI | Settlement against the open claim (oldest first) | Not income |
| Money sent to parents | Transfer: Family, person = parent | Own line in "Sent to family", not in spend |
| Groceries bought for the house | Expense / Groceries / Family | Counts in total consumption |
| ATM withdrawal | Transfer: Cash withdrawal | Single "Cash" bucket, no detail tracking |
| Credit card purchase | Expense on the card account | Counts when swiped |
| Credit card bill payment | Transfer (bank debit paired with card credit) | Not spend |
| Card interest and late fee | Expense / Fees and interest / Self | Counts in "Money lost" |
| SIP, stock, FD | Investment | Excluded from spend, included in outflow |
| Salary, interest, ROI | Income | |
| Refund of an order | Refund linked to the original, category and tags inherited | Nets against spend (see open item 3) |
| Reimbursement | Settlement against a claim whose person is "Office" | Works with no extra build |
| Subscription | Expense plus a Recurring flag (tier 2) | |
| EMI | See open item 2 | |
| Security deposit | Lent to the landlord (claim), returned as Settlement | Asset, not expense |
| Wallet top-up then spend | Top-up is a Transfer, spend is an Expense | |
| Failed or reversed transaction | Debit and credit pair marked Reversal (a Transfer pair) | Net zero |
| Bad debt | Write-off settlement creates an Expense / Gifts or Bad debt / Others dated the write-off day | Shows in "Money lost" |
| "Keep it" (forgiven) | Same as write-off, with reason "gift" | Shows in gifts and generosity |
| Worth it vs nonsense | Tag group Value | Comparison chart |
| Petrol for bike vs car | Tag group Vehicle | Fuel by vehicle |

## 7. Lenses (the answer to "how much did I spend?")

Lenses are saved filters on the fields above. They don't change data, and new ones can be added anytime.

| Lens | Includes | Excludes |
|---|---|---|
| My real spend | Expense where beneficiary = Self | Family, Household, Others, Investment, Transfers, Lent |
| Total consumption | Expense where beneficiary = Self + Family + Household | Investment, Transfers, Lent, Others |
| Total outflow | Everything leaving my accounts | Own-account transfers and card bill payment |
| Money lost | Expense plus fees and interest plus write-offs | Investment, open claims |
| Savings | Income minus Expense | |

Toggles on top: skip Family, skip Others, show only Family, show only Others. Tag filters combine with any lens (for example, My real spend with Value = nonsense).

## 8. Claims, people and settlement

- A **claim** links a person, a direction (lent or borrowed), an amount, a source line, and a status (open, partly settled, settled, written off).
- **Person balance = sum of open claims** (calculated, never stored). It nets automatically, and the direction flips when the balance crosses zero.
- **Settlement matching:** oldest claim first, with manual override. The app suggests a match when a credit arrives from a known person. I confirm, and it remembers.
- **Write-off:** becomes an Expense in the month the write-off happens (not backdated).
- **Threshold:** ₹200 by default, editable in settings.
- **Names:** people are suggested from UPI descriptions and created once with aliases. The import never requires naming anyone. "Unassigned friends" covers the rest, and the app shows "Top 10 people by amount" after import to name the important ones.

## 9. Data model (14 tables)

Raw data
- `accounts`: name, type, institution, opening balance, `linked_bank_account_id` for cards. Includes one built-in **Memo** account for entries with no bank movement (a friend paid for me); it is excluded from balances and reconciliation
- `import_batches`: account, file, period, statement opening and closing balance, status (preview / committed / undone)
- `transactions`: account, batch, date, signed amount, raw description, running balance, bank reference, `linked_txn_id`, review status

Interpretation
- `allocations`: transaction, amount, **flow, category, beneficiary, person** (the marking fields live here, one row per line)
- `categories`: tree with a root per flow
- `tag_groups`: name, exclusive flag
- `tags`: group, name
- `allocation_tags`: allocation, tag

People and claims
- `people`: name, aliases
- `claims`: person, direction, amount, date, source allocation, status
- `settlements`: transaction line, claim, type (payment, write-off, forgiven)

Automation and extras
- `rules`: match pattern, then flow, category, beneficiary, tags, person, priority order
- `documents`: uploaded bills linked to a transaction, with extracted items as JSON
- `settings`: threshold, default lens, and so on

Note: the earlier draft put flow on the transaction. It now lives on the allocation line, because one transaction can hold different flows (the party case: Expense plus Lent). The transaction keeps its direction (debit or credit) and pairing link.

Budgets, recurring items and goals are tier 2 and 3 and have no tables yet.

## 10. Import, dedupe and reconciliation

Statements are mostly PDF (BoB, ABL, Kotak, Amazon ICICI card). I already have some parsers, which will be reviewed and moved behind a common interface.

1. **Parser per bank**, each a separate plugin file with a shared output format (date, description, amount, running balance, reference).
2. **Preview before commit.** Each upload is one batch that can be reviewed and undone.
3. **Balance chain check per row:** previous balance plus or minus amount equals this row's balance. This detects missing rows, duplicates and reordering, and keeps two identical ₹50 chai payments apart.
4. **Continuity check per batch:** the statement's opening balance must equal the stored closing balance for that account. Otherwise show the gap with dates and the difference.
5. **Reconciliation after import:** system balance vs statement closing balance, with the exact difference when they don't match.
6. **Account checkpoint:** last imported date and closing balance stored per account.
7. **Overlapping or older statements** are handled by the balance chain, not by dates alone.
8. **Credit cards** have no running balance. Reconcile against previous due, purchases, payments and total due.
9. **History import (2 years):** accounts with opening balances first, then statements oldest first. Everything lands as plain Expense, Income or Transfer with no claims or tags. Then the app lists the top merchants and people by amount, I tag those, and each tag creates a rule that auto-tags the rest of history.

## 11. Tiers and build order

**Tier 1 (MVP)**
1. Accounts, import batches, parser interface, PDF parsers for each bank
2. Balance chain check, continuity check, reconciliation, preview and undo
3. Transactions list with the 4 marking fields and the applicability matrix
4. Categories, rules, review queue
5. Transfer pairing and card to bank linking
6. Lenses and the monthly dashboard

**Tier 2**
7. Tag groups and tag comparisons (promoted early since tagging is the top priority, so it may move into Tier 1 step 3)
8. Split lines: quick split, then bill upload with item extraction
9. People, claims, settlements, People screen and net position
10. Budgets, recurring detection, EMIs

**Tier 3**
11. Email invoice parsing, goal tracking, net worth, alerts

Rule: don't start a tier until the previous one works with real data.

## 12. Tech and repository

- Local-first: data stays on my device, in the browser's own storage. A static web app. Stack in section 13.1.
- GitHub hygiene: data folder and statements in `.gitignore`, fake sample statements for demos, parsers as plugins so others can add their own bank without touching data.
- No real account numbers, names or statements in commits, tests or screenshots.

## 13. Decisions to review

Each item below is a proposed decision based on what we discussed. Status is **Proposed** until reviewed. Change anything you disagree with.

### 13.1 Stack (Decided 24 Dec 2026: browser-only)
- A static web app: plain JavaScript modules, no build step, no server code. Data is stored in the browser's own database (IndexedDB) on the device. PDFs are read in the browser with PDF.js (vendored, nothing loaded from the internet).
- Reasons: (1) the same code runs on a PC, a Mac and an iPhone home screen, so moving to Apple later needs no rewrite; (2) no compiled Python libraries, which a managed Windows machine can block (this happened: Application Control refused numpy); (3) the page is locked down with a Content Security Policy so it cannot make outside requests.
- Rules unchanged: money in whole paise, raw transaction fields never edited, statements never sent anywhere, PDF passwords never stored.
- The earlier Python version (SQLite + FastAPI) is kept in `python-reference/` as the working specification and test source for the parsers and the balance check. It is not the app.
- Trade-offs accepted: parsers were rewritten in JavaScript; browser storage can be cleared by the browser, so regular backups matter (restore from a backup file is not built yet); moving data between devices is by exported file.

### 13.2 EMI (Proposed)
- **Purchase converted to EMI** (phone on card EMI): the full purchase is an Expense on the purchase date. Monthly instalments are Transfers (they repay the card or loan), so the purchase is not counted twice.
- **Loan EMI** (home, bike, personal loan): each instalment is an Expense in category "Loan EMI". Splitting out principal and interest is a later improvement, because the interest part is what is truly "lost".
- Interest, processing fees and late charges are always Expense in "Fees and interest", counted in the Money lost lens.
- Tag the EMI line with a Recurring marker in tier 2 for budgeting.

### 13.3 Refund timing (Proposed)
- A refund reduces spend in the **month it is received**, and past months are not changed.
- It still links to the original transaction and inherits its category, beneficiary and tags, so the category and tag totals stay correct.
- Same logic as write-offs (counted on the day they happen), so closed months never change.

### 13.4 Exclusive tag groups (Proposed)
- Default is exclusive: one tag per group per line (healthy or unhealthy, bike or 4-wheel).
- The setting can be turned off per group, for groups where several tags are valid (for example an "Occasion" group with birthday and travel).

### 13.5 Beneficiary default (Proposed)
- Default is **Self**, except where a rule says otherwise.
- Built-in starting rules: Groceries and Household categories default to **Family**. Everything else defaults to Self.
- Beneficiary can be changed per line. The default only saves clicks and never locks the value.
- Built (25 Dec 2026): the default applies to **Groceries** only, because "Household" is not a category in the Expense tree in 4.2 (it is a beneficiary). Add a Household category, or drop it from this rule, when reviewing.

### 13.6 Income tagging (Proposed)
- Income is categorised (Salary, Interest, ROI and dividends, Cashback, Side income) and **tags are optional**, with no beneficiary.
- This is already how the field matrix in section 4.1 is written, so no model change is needed.

### 13.7 Other defaults taken in this document (for review)
- Cash is a single bucket. No detailed cash tracking.
- Transfers to family are Transfer: Family and shown on their own line in "Sent to family".
- Claims below ₹200 are not created (editable in settings).
- Settlement matching is oldest-claim-first with manual override.
- Write-offs count in the month they happen.
- Office reimbursement uses the normal claim mechanism with "Office" as the person. No special build.
- Bill upload (OCR or LLM extraction) is tier 2, with the same review step as any other split.

### 13.8 Still genuinely open
- Which exact PDF layouts each bank uses (BoB, ABL, Kotak, Amazon ICICI). This affects effort per parser, not the model. Password handling is settled in 13.10.
- LLM vs OCR for bills is settled in 13.9 (both supported).
- **UPI app statements (GPay, Super Money): new, found while wrapping the existing parsers.** These list payments that also appear on the bank statement, so importing them as accounts would count each payment twice. Proposed: treat them as **enrichment only**. Match each row to a bank transaction (same date, amount and UPI reference where present) and add the counterparty name and merchant to it, never as a separate ledger account. The importer already refuses them until this matching exists. Needs a decision, and it adds a step to Tier 1 or early Tier 2.
- **Parser gaps against the account list:** Bank of Baroda has no PDF parser (CSV only), and Amazon ICICI credit card has no parser at all. I read "ABL" in the handwritten notes as RBL, which is what the existing code has. Please confirm.

### 13.9 Bill extraction: LLM and OCR both (Decided)
- Bill and invoice extraction uses a pluggable **extractor** interface with two providers: **LLM** (used now) and **local OCR** (kept as an option from the start).
- The default provider is a setting, and it can be switched per upload ("use OCR for this bill"). If the chosen one fails or returns low confidence, the app offers the other.
- Both feed the same review screen (items, amounts, category, beneficiary, tags), so nothing is saved without my confirmation.
- Privacy: bill images go to an LLM only when the LLM provider is selected. Bank statements are parsed locally and are never sent to an LLM. API keys live in environment variables and are never committed.
- The raw output of the extractor is stored in `documents` with the provider name, so results can be compared and re-run later.

### 13.10 Password protected statements (Decided)
- When adding an account, I mark it **password protected** (a flag only).
- The password can be entered at account setup or at upload time. **It is never stored**: not in the database, not in files, not in logs. It is held in memory only for the duration of that import, then discarded.
- Entering it at setup is used only to test-open a sample file and confirm it works. After that the app asks again at each upload.
- A wrong password gives a clear error and the batch is not created.
- The same applies to password protected credit card statements.
