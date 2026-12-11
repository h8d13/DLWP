"""HTTP routes: the stats page, static files, assets JSON, the per-match SSE feed and broadcast registration."""

import hmac
import json
import mimetypes
import os
import queue
import re
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler

from .assets import get_assets
from .config import ADMIN_TOKEN, MAX_DELAY_S, PUBLIC
from .room import get_room, playing


class Handler(BaseHTTPRequestHandler):
    server_version = "DLWP/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        if "/events" not in (self.path or ""):
            super().log_message(fmt, *args)

    # ---- utils
    def send_json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    # ---- routing
    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        m = re.fullmatch(r"/api/rooms/(\d{1,12})/events", path)
        if m:
            return self.events(int(m.group(1)))
        if path == "/api/rooms":
            return self.send_json(200, playing())
        if path == "/api/assets":
            try:
                body = get_assets()
            except Exception as e:
                return self.send_json(502, {"error": f"Assets unavailable: {e}"})
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-cache")  # small (~370 KB); changes with game patches
            self.end_headers()
            self.wfile.write(body)
            return
        m = re.fullmatch(r"/m/(\d{1,12})/?", path)
        if m:  # old links: the page now takes the match as ?m=<id> (works on static hosting too)
            self.send_response(302)
            self.send_header("Location", f"/?m={m.group(1)}")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if path in ("/", ""):
            return self.static("index.html")
        return self.static(path.lstrip("/"))

    def do_POST(self):
        """With "Authorization: Bearer $DLWP_ADMIN_TOKEN":
          POST /api/rooms/<match_id>/broadcast  {"url": "http://.../tv/<id>_<token>", "delay": 120}
            follow the match until it ends; "delay" (seconds, optional) holds the stats back
          POST /api/rooms/<match_id>/delay      {"delay": 120}"""
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = -1
        if not 0 <= length <= 4096:
            self.close_connection = True
            return self.send_json(413, {"error": "Body too large"})
        body = self.rfile.read(length)  # read before any answer, or keep-alive takes it for the next request
        m = re.fullmatch(r"/api/rooms/(\d{1,12})/(broadcast|delay)", urllib.parse.urlparse(self.path).path)
        if not m:
            return self.send_json(404, {"error": "Not found"})
        if not ADMIN_TOKEN:
            return self.send_json(403, {"error": "Registration is off: set DLWP_ADMIN_TOKEN"})
        auth = self.headers.get("Authorization", "")
        if not hmac.compare_digest(auth.encode(), f"Bearer {ADMIN_TOKEN}".encode()):
            return self.send_json(401, {"error": "Bad token"})
        try:
            data = json.loads(body or b"{}")
            if not isinstance(data, dict):
                raise TypeError
        except (ValueError, TypeError):
            return self.send_json(400, {"error": "Expected a JSON object"})
        delay = data.get("delay")
        if delay is not None and not (isinstance(delay, (int, float)) and not isinstance(delay, bool)
                                      and 0 <= delay <= MAX_DELAY_S):
            return self.send_json(400, {"error": f'"delay" is seconds, 0 to {MAX_DELAY_S}'})
        if m.group(2) == "delay":
            if delay is None:
                return self.send_json(400, {"error": 'Expected {"delay": <seconds>}'})
            room = get_room(int(m.group(1)))
            room.set_delay(delay)
        else:
            url = data.get("url")
            if not (isinstance(url, str) and re.fullmatch(r"https?://\S{1,500}", url.strip())):
                return self.send_json(400, {"error": 'Expected {"url": "http://.../tv/<match_id>_<token>"}'})
            room = get_room(int(m.group(1)))
            room.register(url.strip(), delay)
        return self.send_json(200, {"match_id": room.match_id, "status": room.status, "pinned": room.pinned,
                                    "delay": room.delay_s()})

    def events(self, match_id):
        room = get_room(match_id)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Accel-Buffering", "no")
        self.send_header("Connection", "keep-alive")
        self.end_headers()
        q = queue.Queue(maxsize=200)
        with room.lock:
            room.clients.add(q)
        room.ensure_feed()
        try:
            self.wfile.write(b"retry: 3000\n\n")
            self.wfile.write(f"event: match\ndata: {json.dumps(room.snapshot(full=True))}\n\n".encode())
            self.wfile.flush()
            while True:
                try:
                    msg = q.get(timeout=15)
                except queue.Empty:
                    msg = b": keepalive\n\n"
                self.wfile.write(msg)
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            with room.lock:
                room.clients.discard(q)
                room.last_viewer = time.time()
            self.close_connection = True

    def static(self, rel):
        full = os.path.realpath(os.path.join(PUBLIC, rel))
        if not full.startswith(PUBLIC + os.sep) or not os.path.isfile(full):
            return self.send_json(404, {"error": "Not found"})
        ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
        with open(full, "rb") as f:
            body = f.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype + ("; charset=utf-8" if ctype.startswith("text/") or ctype.endswith("javascript") else ""))
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)
