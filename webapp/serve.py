"""Run the app: python serve.py   (then open http://127.0.0.1:8000)

This only hands the files in this folder to your own browser, on this computer. It binds to
127.0.0.1, so nothing else on your network can reach it, and it keeps no data: your
transactions live in the browser itself.

It sets file types explicitly because on Windows Python reads them from the registry, where
.js is sometimes "text/plain" and the browser then refuses to run the app.
"""
import argparse
import http.server
import socketserver
import webbrowser
from pathlib import Path

TYPES = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".woff2": "font/woff2", ".json": "application/json", ".svg": "image/svg+xml",
}


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, **TYPES}

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")      # always pick up the latest files after an update
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def do_GET(self):                                     # keep developer files out of what the browser can fetch
        first = self.path.lstrip("/").split("/", 1)[0].split("?", 1)[0]
        if first in {"node_modules", "tests", "package.json", "package-lock.json", "serve.py"}:
            self.send_error(404)
            return
        super().do_GET()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--no-browser", action="store_true")
    args = ap.parse_args()
    root = Path(__file__).parent
    handler = lambda *a, **kw: Handler(*a, directory=str(root), **kw)  # noqa: E731
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(("127.0.0.1", args.port), handler) as server:
        url = f"http://127.0.0.1:{args.port}/"
        print(f"Running at {url}  (Ctrl+C to stop)")
        if not args.no_browser:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("\nStopped.")


if __name__ == "__main__":
    main()
