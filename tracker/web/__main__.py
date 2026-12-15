"""python -m tracker.web [--db data/tracker.db] [--port 8000]

Listens on 127.0.0.1 only, so other devices on your network can't reach it.
"""
import argparse
import webbrowser

import uvicorn

from tracker.web.app import create_app


def main():
    p = argparse.ArgumentParser(prog="tracker.web")
    p.add_argument("--db", default="data/tracker.db")
    p.add_argument("--port", type=int, default=8000)
    p.add_argument("--no-browser", action="store_true")
    args = p.parse_args()
    url = f"http://127.0.0.1:{args.port}/"
    print(f"Finance tracker running at {url}  (Ctrl+C to stop). Data: {args.db}")
    if not args.no_browser:
        webbrowser.open(url)
    uvicorn.run(create_app(args.db), host="127.0.0.1", port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
