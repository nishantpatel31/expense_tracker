"""Command line for trying imports on real statements, on your own machine.

    python -m tracker.cli init
    python -m tracker.cli add-account --name "Kotak Savings" --type bank --parser KOTAK \
            --opening 12345.67 --password-protected
    python -m tracker.cli import statement.pdf --account 2          # preview only
    python -m tracker.cli import statement.pdf --account 2 --commit
    python -m tracker.cli undo --batch 1
    python -m tracker.cli accounts

A PDF password is asked for at a hidden prompt, held in memory for that one import,
and never written anywhere. It is not accepted as a command-line argument on purpose
(arguments end up in shell history).
"""

from __future__ import annotations

import argparse
import getpass
import sys

from tracker import db
from tracker.legacy.core_shim import ParsingError
from tracker.ledger.importer import ImportBlocked, commit_import, preview_import, undo_import
from tracker.money import format_inr, to_paise
from tracker.parsers import available, get_parser


def cmd_init(conn, args):
    db.init_db(conn)
    print(f"Database ready at {args.db}")


def cmd_add_account(conn, args):
    if args.parser and args.parser.upper() not in available():
        sys.exit(f"Unknown parser '{args.parser}'. Available: {', '.join(available())}")
    cursor = conn.execute(
        "INSERT INTO accounts (name, type, institution, parser_key, password_protected, "
        "opening_balance_paise) VALUES (?, ?, ?, ?, ?, ?)",
        (args.name, args.type, args.institution, args.parser.upper() if args.parser else None,
         1 if args.password_protected else 0, to_paise(args.opening)),
    )
    conn.commit()
    print(f"Added account {cursor.lastrowid}: {args.name}")


def cmd_accounts(conn, args):
    rows = conn.execute("SELECT * FROM accounts ORDER BY id").fetchall()
    for r in rows:
        print(f"{r['id']:>3}  {r['name']:<24} {r['type']:<12} parser={r['parser_key'] or '-':<10} "
              f"closing={format_inr(r['closing_balance_paise']):<16} last={r['last_txn_date'] or '-'}"
              f"{'  [password protected]' if r['password_protected'] else ''}")


def cmd_import(conn, args):
    account = conn.execute("SELECT * FROM accounts WHERE id = ?", (args.account,)).fetchone()
    if account is None:
        sys.exit(f"No account with id {args.account}.")
    if not account["parser_key"]:
        sys.exit("This account has no parser set. Re-add it with --parser.")

    password = None
    if account["password_protected"]:
        password = getpass.getpass("PDF password (not stored): ")
    try:
        statement = get_parser(account["parser_key"]).parse(
            args.file, password=password, filename=args.file
        )
    except ParsingError as exc:
        sys.exit(f"Could not read the statement: {exc}")
    finally:
        password = None

    preview = preview_import(conn, args.account, statement, file_name=args.file)

    print(f"\n{args.file}  ->  {account['name']}")
    print(f"  new rows:        {len(preview.new_rows)}")
    print(f"  already imported: {len(preview.duplicate_rows)}")
    if preview.chain and preview.chain.closing_paise is not None:
        print(f"  balance after import: {format_inr(preview.chain.closing_paise)}")
    for w in preview.warnings:
        print(f"  note: {w}")
    for i in preview.issues:
        print(f"  PROBLEM: {i}")

    if not args.commit:
        print("\nPreview only. Nothing was saved. Add --commit to save.")
        return
    try:
        batch_id = commit_import(conn, preview, allow_issues=args.force)
    except ImportBlocked:
        sys.exit("\nNot saved: fix the problems above, or use --force to save anyway.")
    print(f"\nSaved as batch {batch_id}." if batch_id else "\nNothing to save.")


def cmd_undo(conn, args):
    try:
        undo_import(conn, args.batch)
    except ValueError as exc:
        sys.exit(str(exc))
    print(f"Batch {args.batch} undone.")


def main(argv=None):
    p = argparse.ArgumentParser(prog="tracker")
    p.add_argument("--db", default="data/tracker.db")
    sub = p.add_subparsers(dest="command", required=True)

    sub.add_parser("init").set_defaults(func=cmd_init)

    a = sub.add_parser("add-account")
    a.add_argument("--name", required=True)
    a.add_argument("--type", required=True, choices=["bank", "credit_card", "wallet", "cash"])
    a.add_argument("--institution")
    a.add_argument("--parser", help=f"one of: {', '.join(available())}")
    a.add_argument("--opening", help="balance before the first imported row, in rupees")
    a.add_argument("--password-protected", action="store_true",
                   help="flag only; you'll be asked for the password at each import")
    a.set_defaults(func=cmd_add_account)

    sub.add_parser("accounts").set_defaults(func=cmd_accounts)

    i = sub.add_parser("import")
    i.add_argument("file")
    i.add_argument("--account", type=int, required=True)
    i.add_argument("--commit", action="store_true", help="save (default is preview only)")
    i.add_argument("--force", action="store_true", help="save even if problems were found")
    i.set_defaults(func=cmd_import)

    u = sub.add_parser("undo")
    u.add_argument("--batch", type=int, required=True)
    u.set_defaults(func=cmd_undo)

    args = p.parse_args(argv)
    conn = db.connect(args.db)
    if args.command != "init":
        db.init_db(conn)
    args.func(conn, args)


if __name__ == "__main__":
    main()
