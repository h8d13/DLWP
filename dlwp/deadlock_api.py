"""Talking to deadlock-api.com: JSON requests, value decoding, and live SQL streams (LiveQuery)."""

import json
import re
import threading
import traceback
import urllib.error
import urllib.parse
import urllib.request

from .config import API, API_KEY


def u32(hexstr):
    """Binary columns arrive as little-endian hex strings."""
    if hexstr is None:
        return None
    if isinstance(hexstr, int):
        return hexstr
    try:
        b = bytes.fromhex(hexstr)
    except ValueError:
        return None
    return int.from_bytes(b[:4].ljust(4, b"\0"), "little")  # pad short values, ignore extra bytes


def num(v, default=0):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) else default  # bool is an int subclass


def clean_text(s, n):
    s = re.sub(r"\s+", " ", str(s or "")).strip()
    return s[:n]


def api_headers():
    h = {"User-Agent": "dlwp-watch-party/1.0", "Accept": "application/json"}
    if API_KEY:
        h["X-API-KEY"] = API_KEY
    return h


def http_json(path, timeout=30):
    req = urllib.request.Request(API + path, headers=api_headers())
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode())


def _msg(payload):
    try:
        d = json.loads(payload)
        return d.get("message") or d.get("error") or payload
    except Exception:
        return payload


class LiveQuery(threading.Thread):
    """One SSE stream from /v1/matches/demo/live/query. Reconnects until stopped."""

    HEAD_RE = re.compile(r'^\{"tick":(\d+),"entity_index":(\d+)')
    TICK_RE = re.compile(r'^\{"tick":(\d+)')

    def __init__(self, feed, name, sql, on_row, min_ticks=0, seen=None):
        super().__init__(daemon=True, name=f"live-{feed.match_id}-{name}")
        self.feed, self.qname, self.sql, self.on_row = feed, name, sql, on_row
        self.min_ticks = min_ticks
        self.seen = seen  # {query name: last demo tick received}; None = never skip this stream's replays
        self.skip_until = -1  # what was seen when this stream (re)connected: rows up to it are its replayed backlog
        self.last_tick = {}  # entity_index -> last tick passed on
        self.resp = None

    def wanted(self, payload):
        """Drop rows closer than min_ticks to the last kept one, without a full JSON parse."""
        if not self.min_ticks:
            return True
        m = self.HEAD_RE.match(payload)
        if not m:
            return True
        tick, ent = int(m.group(1)), m.group(2)
        last = self.last_tick.get(ent)
        if last is not None and 0 <= tick - last < self.min_ticks:
            return False
        self.last_tick[ent] = tick
        return True

    def fresh(self, payload):
        """The row's tick (-1 without one), or None for a row a reconnect or restart replays."""
        m = self.TICK_RE.match(payload)
        tick = int(m.group(1)) if m else -1
        if self.seen is None or tick < 0:
            return tick
        if tick <= self.skip_until:
            return None
        if tick > self.seen[self.qname]:
            self.seen[self.qname] = tick
        return tick

    def run(self):
        backoff = 5
        while not self.feed.stopped.is_set():
            url = self.feed.broadcast_url
            if not url:
                return
            params = urllib.parse.urlencode({"query": self.sql, "broadcast_url": url})
            req = urllib.request.Request(f"{API}/v1/matches/demo/live/query?{params}",
                                         headers={**api_headers(), "Accept": "text/event-stream"})
            ended = False
            try:
                self.resp = urllib.request.urlopen(req, timeout=90)
                backoff = 5
                if self.seen is not None:
                    self.skip_until = self.seen[self.qname]
                self.feed.on_open(self.qname)
                ended = self._consume(self.resp)
            except urllib.error.HTTPError as e:
                body = e.read().decode(errors="replace")[:300]
                self.feed.set_status("error", f"{self.qname}: HTTP {e.code} {body}")
                if e.code == 429:
                    backoff = max(backoff, 30)
            except Exception as e:  # network errors, timeouts
                if self.feed.stopped.is_set():
                    return
                self.feed.set_status("reconnecting", f"{self.qname}: {e}")
            finally:
                try:
                    self.resp and self.resp.close()
                except Exception:
                    pass
            if ended:
                if self.feed.on_end(self.qname):
                    return
                backoff = 30
            self.feed.stopped.wait(backoff)
            backoff = min(backoff * 2, 60)

    def _consume(self, resp):
        event, data = "message", []
        for raw in resp:
            if self.feed.stopped.is_set():
                return False
            line = raw.decode("utf-8", errors="replace").rstrip("\r\n")
            if line == "":
                if data:
                    payload = "\n".join(data)
                    if event == "message":
                        tick = self.fresh(payload)
                        if tick is None or not self.wanted(payload):
                            event, data = "message", []
                            continue
                        try:
                            self.feed.deliver(self.qname, tick, self.on_row, json.loads(payload))
                        except Exception:
                            traceback.print_exc()
                    elif event == "status":
                        self.feed.set_status("waiting", _msg(payload))
                    elif event == "error":
                        self.feed.set_status("error", f"{self.qname}: {_msg(payload)}")
                    elif event == "end":
                        return True
                event, data = "message", []
            elif line.startswith(":"):
                continue
            elif line.startswith("event:"):
                event = line[6:].strip()
            elif line.startswith("data:"):
                data.append(line[5:].lstrip())
        return False

    def close(self):
        try:
            self.resp and self.resp.close()
        except Exception:
            pass
