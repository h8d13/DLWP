#!/usr/bin/env python3
"""DLWP - live Deadlock match stats.

Standard library only. Paste a live match ID: the server finds its broadcast through deadlock-api.com,
runs one live SQL stream per match (shared by everyone watching it) and serves the stats page:
  * GET /                             -> match ID box
  * GET /?m=<match_id>                -> live stats for one match (old /m/<id> links redirect)
  * GET /api/rooms/<match_id>/events  SSE feed of the match state

Run:  python3 server.py  [--host 0.0.0.0] [--port 8000]
Env:  DEADLOCK_API_KEY (optional, sent as X-API-KEY for higher spectate limits)

Code lives in dlwp/:
  config.py        constants and settings
  deadlock_api.py  requests, value decoding, LiveQuery (one live SQL stream)
  fields.py        every per-player stat, declared once (SQL, parsing, history)
  events.py        feed event detectors (kill, death, buy, ...)
  feed.py          broadcast lookup + the list of live queries
  room.py          one match's state, snapshots, push loop
  assets.py        hero/item/map assets
  http.py          routes
"""

import argparse
import os
import threading
from http.server import ThreadingHTTPServer

from dlwp.feed import KNOWN_BROADCASTS
from dlwp.http import Handler
from dlwp.room import pusher


def main():
    ap = argparse.ArgumentParser(description="DLWP live Deadlock match stats")
    ap.add_argument("--host", default=os.environ.get("HOST", "127.0.0.1"))
    ap.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8000")))
    ap.add_argument("--broadcast", action="append", default=[], metavar="MATCH_ID=URL",
                    help="use this broadcast URL for a match instead of asking deadlock-api to spectate it "
                         "(saves a spectate request, 6/h without a key; the live query's own limits still apply; "
                         "a Deadlock client spectating with -condebug logs it as 'Playing Broadcast')")
    args = ap.parse_args()
    for item in args.broadcast:
        mid, _, url = item.partition("=")
        if not (mid.strip().isdigit() and url.startswith("http")):
            ap.error(f"--broadcast expects MATCH_ID=URL, got {item!r}")
        KNOWN_BROADCASTS[int(mid)] = url.strip()
    threading.Thread(target=pusher, daemon=True, name="pusher").start()
    srv = ThreadingHTTPServer((args.host, args.port), Handler)
    srv.daemon_threads = True
    print(f"DLWP listening on http://{args.host}:{args.port}")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
