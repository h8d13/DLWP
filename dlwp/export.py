"""Writes what the page needs to run without this server (direct mode, e.g. on GitHub Pages).

    python3 -m dlwp.export [public/data]

  live.json    the live SQL queries, per-player fields and constants, so public/core/direct.js runs
               exactly the queries and decoding the server does
  assets.json  heroes, items and map trimmed from deadlock-api (~360 KB instead of ~7 MB)

Re-run after changing fields.py / feed.py / config.py, and after game patches (new heroes or items).
"""

import json
import os
import sys

from . import config
from .assets import build_assets
from .feed import QUERIES
from .fields import HISTORY_KEYS, PLAYER_FIELDS

DECODERS = {"num", "flag", "u32", "text", "raw", "account_id", "items", "abilities", "stacks", "statbuffs"}


def live_spec():
    fields = []
    for f in PLAYER_FIELDS:
        if f.decoder not in DECODERS:
            raise SystemExit(f"field {f.key}: decoder {f.decoder!r} has no browser copy in public/core/direct.js")
        fields.append({"key": f.key, "aliases": list(f.columns), "decoder": f.decoder})
    return {
        "queries": [{"name": n, "sql": sql, "handler": h, "min_ticks": t} for n, sql, h, t in QUERIES],
        "fields": fields,
        "history_keys": HISTORY_KEYS,
        "constants": {k: getattr(config, k) for k in (
            "TICK_RATE", "STEAM64_BASE", "HISTORY_STEP_S", "MAX_EVENTS", "CELL_UNITS", "CELL_CENTER",
            "MAP_RADIUS", "HEAT_GRID", "TEAMS")},
    }


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(config.PUBLIC, "data")
    os.makedirs(out, exist_ok=True)
    with open(os.path.join(out, "live.json"), "w") as f:
        json.dump(live_spec(), f, indent=1)
    with open(os.path.join(out, "assets.json"), "w") as f:
        json.dump(build_assets(), f, separators=(",", ":"))
    for name in ("live.json", "assets.json"):
        print(f"wrote {os.path.join(out, name)} ({os.path.getsize(os.path.join(out, name)) // 1024} KB)")


if __name__ == "__main__":
    main()
