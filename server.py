#!/usr/bin/env python3
"""DLWP - live Deadlock match stats.

Standard library only. Paste a live match ID: the server finds its broadcast through deadlock-api.com,
runs one live SQL stream per match (shared by everyone watching it) and serves the stats page:
  * GET /                                -> match ID box and the matches being followed now
  * GET /?m=<match_id>                   -> live stats for one match (old /m/<id> links redirect)
  * GET /api/rooms                       matches being followed now
  * GET /api/rooms/<match_id>/events     SSE feed of the match state
  * POST /api/rooms/<match_id>/broadcast register a broadcast URL (needs DLWP_ADMIN_TOKEN)
  * POST /api/rooms/<match_id>/delay     hold a match's stats back N seconds (needs DLWP_ADMIN_TOKEN)
Match state is saved to data/matches/<match_id>.json and picked up again after a restart.

Run:  python3 server.py  [--host 0.0.0.0] [--port 8000] [--delay SECONDS] [--broadcast MATCH_ID=URL ...]
Env:  DEADLOCK_API_KEY (optional, sent as X-API-KEY for higher spectate limits)
      DLWP_ADMIN_TOKEN (optional, enables the POST routes above)
      DLWP_DELAY (optional, same as --delay)
"""

import argparse
import os
import signal
import sys
import threading
from http.server import ThreadingHTTPServer

from dlwp import config
from dlwp.http import Handler
from dlwp.room import get_room, pusher, resume_pinned, save_all


def main():
    ap = argparse.ArgumentParser(description="DLWP live Deadlock match stats")
    ap.add_argument("--host", default=os.environ.get("HOST", "127.0.0.1"))
    ap.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8000")))
    ap.add_argument("--broadcast", action="append", default=[], metavar="MATCH_ID=URL",
                    help="follow this match from now until it ends, with this broadcast URL instead of asking "
                         "deadlock-api to spectate it (saves a spectate request, 6/h without a key; the live "
                         "query's own limits still apply; a Deadlock client spectating with -condebug logs it "
                         "as 'Playing Broadcast')")
    ap.add_argument("--delay", type=float, default=config.DELAY_S, metavar="SECONDS",
                    help="hold every match's stats back this long, to line up with a delayed stream "
                         "(default 25; per match: POST /api/rooms/<match_id>/delay)")
    args = ap.parse_args()
    if not 0 <= args.delay <= config.MAX_DELAY_S:
        ap.error(f"--delay must be 0 to {config.MAX_DELAY_S} seconds")
    config.DELAY_S = args.delay
    known = []
    for item in args.broadcast:
        mid, _, url = item.partition("=")
        if not (mid.strip().isdigit() and url.startswith("http")):
            ap.error(f"--broadcast expects MATCH_ID=URL, got {item!r}")
        known.append((int(mid), url.strip()))
    resume_pinned()
    for mid, url in known:
        get_room(mid).register(url)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))  # podman/docker stop: save before exiting
    threading.Thread(target=pusher, daemon=True, name="pusher").start()
    srv = ThreadingHTTPServer((args.host, args.port), Handler)
    srv.daemon_threads = True
    print(f"DLWP listening on http://{args.host}:{args.port}")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        save_all()


if __name__ == "__main__":
    main()
