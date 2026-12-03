#!/usr/bin/env python3
"""
flander - local game hub + live chat.
Pure Python standard library. No pip install, no node, no build step.

    python server.py            # http://localhost:8080
    python server.py --port 9000 --host 0.0.0.0

The in-site browser (Scramjet) tunnels through /wisp/, served by wisp.py.
Run `python fetch_scramjet.py` once to vendor its runtime into public/.
"""

import argparse
import json
import mimetypes
import os
import posixpath
import queue
import re
import secrets
import socket
import threading
import time
import urllib.parse
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import wisp

ROOT = os.path.dirname(os.path.abspath(__file__))
PUBLIC = os.path.join(ROOT, "public")
DATA = os.path.join(ROOT, "data")

HISTORY_SIZE = 200
MAX_MESSAGE_LEN = 300
MESSAGE_COOLDOWN = 1.2        # seconds between messages from one client
CLIENT_TIMEOUT = 45.0         # drop a client we have not heard from in this long
SSE_PING_INTERVAL = 15.0

NAME_RE = re.compile(r"[^A-Za-z0-9_\-]")

BLOCKED_WORDS = [
    "fuck", "shit", "bitch", "cunt", "nigger", "nigga", "faggot", "retard",
    "whore", "slut", "rape", "kys",
]

MIME_EXTRA = {
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".webmanifest": "application/manifest+json",
    ".wasm": "application/wasm",
}

# Set from --wisp-allow-private. Off means the browser tunnel refuses
# loopback, LAN and other non-public destinations.
WISP_ALLOW_PRIVATE = False


def censor(text):
    out = text
    for word in BLOCKED_WORDS:
        pattern = re.compile(re.escape(word), re.IGNORECASE)
        out = pattern.sub(lambda m: m.group(0)[0] + "*" * (len(m.group(0)) - 1), out)
    return out


def clean_name(raw):
    name = NAME_RE.sub("", (raw or "").strip())[:16]
    if len(name) < 2:
        name = "guest" + secrets.token_hex(2)
    return name


class Client:
    def __init__(self, token, name, color):
        self.token = token
        self.name = name
        self.color = color
        self.queue = queue.Queue(maxsize=256)
        self.last_seen = time.time()
        self.last_message = 0.0


class ChatHub:
    """In-memory chat. One lock guards everything."""

    def __init__(self):
        self.lock = threading.Lock()
        self.clients = {}                       # token -> Client
        self.history = deque(maxlen=HISTORY_SIZE)
        self.seq = 0
        self.colors = [
            "#ff4d8d", "#5cf2d6", "#ffd166", "#8b7bff",
            "#67e8f9", "#ff9f45", "#a3e635", "#f472b6",
        ]
        self.color_cursor = 0

    # -- internals ---------------------------------------------------------
    def _next_color(self):
        color = self.colors[self.color_cursor % len(self.colors)]
        self.color_cursor += 1
        return color

    def _unique_name(self, name):
        taken = {c.name.lower() for c in self.clients.values()}
        if name.lower() not in taken:
            return name
        for i in range(2, 100):
            candidate = "%s%d" % (name[:14], i)
            if candidate.lower() not in taken:
                return candidate
        return name + secrets.token_hex(2)

    def _push(self, payload):
        """Append to history and fan out. Caller holds the lock."""
        self.seq += 1
        payload["id"] = self.seq
        payload.setdefault("ts", time.time())
        if payload.get("kind") != "presence":
            self.history.append(payload)
        dead = []
        for token, client in self.clients.items():
            try:
                client.queue.put_nowait(payload)
            except queue.Full:
                dead.append(token)
        for token in dead:
            self.clients.pop(token, None)

    def _presence(self):
        names = sorted((c.name for c in self.clients.values()), key=str.lower)
        self._push({"kind": "presence", "online": len(names), "users": names})

    # -- public API --------------------------------------------------------
    def join(self, raw_name):
        with self.lock:
            name = self._unique_name(clean_name(raw_name))
            token = secrets.token_urlsafe(18)
            client = Client(token, name, self._next_color())
            self.clients[token] = client
            backlog = list(self.history)
            self._push({
                "kind": "system",
                "text": "%s joined the arcade" % name,
            })
            self._presence()
            return {
                "token": token,
                "name": name,
                "color": client.color,
                "history": backlog,
            }

    def leave(self, token):
        with self.lock:
            client = self.clients.pop(token, None)
            if client is None:
                return False
            self._push({"kind": "system", "text": "%s left" % client.name})
            self._presence()
            return True

    def send(self, token, text):
        with self.lock:
            client = self.clients.get(token)
            if client is None:
                return False, "unknown session"
            now = time.time()
            client.last_seen = now
            if now - client.last_message < MESSAGE_COOLDOWN:
                return False, "slow down a second"
            body = (text or "").replace("\r", " ").replace("\n", " ").strip()
            if not body:
                return False, "empty message"
            body = censor(body[:MAX_MESSAGE_LEN])
            client.last_message = now
            self._push({
                "kind": "chat",
                "name": client.name,
                "color": client.color,
                "text": body,
            })
            return True, "ok"

    def stream_queue(self, token):
        with self.lock:
            client = self.clients.get(token)
            if client is None:
                return None
            client.last_seen = time.time()
            return client.queue

    def touch(self, token):
        with self.lock:
            client = self.clients.get(token)
            if client is None:
                return False
            client.last_seen = time.time()
            return True

    def snapshot(self):
        with self.lock:
            names = sorted((c.name for c in self.clients.values()), key=str.lower)
            return {"online": len(names), "users": names}

    def sweep(self):
        """Drop clients that stopped checking in."""
        with self.lock:
            now = time.time()
            stale = [t for t, c in self.clients.items()
                     if now - c.last_seen > CLIENT_TIMEOUT]
            for token in stale:
                client = self.clients.pop(token)
                self._push({"kind": "system", "text": "%s left" % client.name})
            if stale:
                self._presence()


PREMIUM_FILE = os.path.join(DATA, "premium-codes.json")
PREMIUM_COUNT = 11
ADMIN_CODE = "7177"
CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
REDEEM_COOLDOWN = 1.0          # seconds between tries from one address
REDEEM_MAX_FAILS = 6           # wrong tries before a lockout
REDEEM_LOCKOUT = 60.0


class Premium:
    """Eleven single-use ad-free codes, kept in data/premium-codes.json.
    ADMIN_CODE is not a stored code: it unlocks ad-free plus the admin panel."""

    def __init__(self):
        self.lock = threading.Lock()
        self.codes = []
        self.attempts = {}      # address -> [last try, fails, locked until]
        self._load()

    def _make_code(self):
        raw = "".join(secrets.choice(CODE_ALPHABET) for _ in range(8))
        return "FLN-%s-%s" % (raw[:4], raw[4:])

    def _load(self):
        try:
            with open(PREMIUM_FILE, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            codes = data.get("codes", [])
            if isinstance(codes, list) and all(isinstance(c, dict) and "code" in c for c in codes):
                self.codes = codes
        except (OSError, ValueError):
            pass
        if len(self.codes) < PREMIUM_COUNT:
            have = {c["code"] for c in self.codes}
            while len(self.codes) < PREMIUM_COUNT:
                code = self._make_code()
                if code not in have:
                    have.add(code)
                    self.codes.append({"code": code, "used": False, "usedAt": None})
            self._save()
            print("generated %d premium codes -> %s" % (PREMIUM_COUNT, PREMIUM_FILE))

    def _save(self):
        tmp = PREMIUM_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump({"codes": self.codes}, fh, indent=2)
        os.replace(tmp, PREMIUM_FILE)

    def _throttle(self, who):
        now = time.time()
        last, fails, locked = self.attempts.get(who, [0.0, 0, 0.0])
        if now < locked:
            return "locked", int(locked - now) + 1
        if now - last < REDEEM_COOLDOWN:
            return "slow", 1
        self.attempts[who] = [now, fails, 0.0]
        return None, 0

    def _fail(self, who):
        rec = self.attempts.setdefault(who, [time.time(), 0, 0.0])
        rec[1] += 1
        if rec[1] >= REDEEM_MAX_FAILS:
            rec[1] = 0
            rec[2] = time.time() + REDEEM_LOCKOUT

    def redeem(self, who, code):
        """Returns (status, detail). status: admin, ok, used, bad, slow, locked."""
        text = (code or "").strip()
        with self.lock:
            problem, wait = self._throttle(who)
            if problem:
                return problem, wait
            if text == ADMIN_CODE:
                self.attempts.pop(who, None)
                return "admin", 0
            norm = text.upper()
            for entry in self.codes:
                if entry["code"] == norm:
                    if entry["used"]:
                        self._fail(who)
                        return "used", 0
                    entry["used"] = True
                    entry["usedAt"] = time.time()
                    self._save()
                    self.attempts.pop(who, None)
                    return "ok", 0
            self._fail(who)
            return "bad", 0

    def admin_list(self, who, admin):
        with self.lock:
            problem, wait = self._throttle(who)
            if problem:
                return None
            if (admin or "").strip() != ADMIN_CODE:
                self._fail(who)
                return None
            return [dict(c) for c in self.codes]

    def admin_reset(self, who, admin, code):
        listing = self.admin_list(who, admin)
        if listing is None:
            return None
        with self.lock:
            for entry in self.codes:
                if entry["code"] == (code or "").strip().upper():
                    entry["used"] = False
                    entry["usedAt"] = None
            self._save()
            return [dict(c) for c in self.codes]


PREMIUM = Premium()

HUB = ChatHub()


def sweeper():
    while True:
        time.sleep(10)
        try:
            HUB.sweep()
        except Exception:
            pass


def load_games():
    path = os.path.join(DATA, "games.json")
    with open(path, "r", encoding="utf-8") as fh:
        return json.load(fh)


class Handler(BaseHTTPRequestHandler):
    server_version = "flander/1.0"
    protocol_version = "HTTP/1.1"

    # -- helpers -----------------------------------------------------------
    def log_message(self, fmt, *args):
        if self.path.startswith("/api/chat/stream"):
            return
        print("[%s] %s" % (time.strftime("%H:%M:%S"), fmt % args))

    def send_json(self, obj, status=200):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return {}
        if length <= 0 or length > 64 * 1024:
            return {}
        raw = self.rfile.read(length)
        try:
            parsed = json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return {}
        return parsed if isinstance(parsed, dict) else {}

    def safe_path(self, url_path):
        """Map a URL path onto PUBLIC, refusing escapes."""
        path = urllib.parse.urlparse(url_path).path
        path = urllib.parse.unquote(path)
        path = posixpath.normpath(path)
        if path in ("/", "", "."):
            path = "/index.html"
        parts = [p for p in path.split("/") if p not in ("", ".", "..")]
        full = os.path.join(PUBLIC, *parts)
        full = os.path.abspath(full)
        if not full.startswith(PUBLIC + os.sep) and full != PUBLIC:
            return None
        if os.path.isdir(full):
            full = os.path.join(full, "index.html")
        return full

    def serve_file(self, full):
        if not full or not os.path.isfile(full):
            self.send_json({"error": "not found"}, 404)
            return
        ext = os.path.splitext(full)[1].lower()
        ctype = MIME_EXTRA.get(ext) or mimetypes.guess_type(full)[0] \
            or "application/octet-stream"
        with open(full, "rb") as fh:
            body = fh.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(body)

    # -- SSE ---------------------------------------------------------------
    def serve_stream(self, token):
        q = HUB.stream_queue(token)
        if q is None:
            self.send_json({"error": "unknown session"}, 401)
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "keep-alive")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()
        try:
            self.wfile.write(b": connected\n\n")
            self.wfile.flush()
            snap = HUB.snapshot()
            snap["kind"] = "presence"
            self.wfile.write(("data: %s\n\n" % json.dumps(snap)).encode("utf-8"))
            self.wfile.flush()
            while True:
                try:
                    payload = q.get(timeout=SSE_PING_INTERVAL)
                except queue.Empty:
                    if not HUB.touch(token):
                        break
                    self.wfile.write(b": ping\n\n")
                    self.wfile.flush()
                    continue
                chunk = "data: %s\n\n" % json.dumps(payload)
                self.wfile.write(chunk.encode("utf-8"))
                self.wfile.flush()
                HUB.touch(token)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            pass
        finally:
            HUB.leave(token)

    # -- routes ------------------------------------------------------------
    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        route = parsed.path
        params = urllib.parse.parse_qs(parsed.query)

        if route == "/api/games":
            try:
                self.send_json(load_games())
            except (OSError, ValueError) as exc:
                self.send_json({"error": "catalog unreadable: %s" % exc}, 500)
            return

        if route == "/api/wisp-check":
            self.send_json(wisp.diagnose(WISP_ALLOW_PRIVATE))
            return

        if route in ("/wisp", "/wisp/"):
            wisp.serve(self, allow_private=WISP_ALLOW_PRIVATE)
            return

        if route == "/api/chat/stream":
            token = (params.get("token") or [""])[0]
            self.serve_stream(token)
            return

        if route == "/api/chat/presence":
            self.send_json(HUB.snapshot())
            return

        if route == "/api/health":
            self.send_json({"ok": True, "time": time.time(), "root": ROOT, "relay": True})
            return

        if route.startswith("/api/"):
            self.send_json({"error": "no such endpoint"}, 404)
            return

        self.serve_file(self.safe_path(route))

    def do_POST(self):
        route = urllib.parse.urlparse(self.path).path
        payload = self.read_json()

        if route == "/api/chat/join":
            self.send_json(HUB.join(payload.get("name")))
            return

        if route == "/api/chat/send":
            ok, msg = HUB.send(payload.get("token"), payload.get("text"))
            self.send_json({"ok": ok, "message": msg}, 200 if ok else 429)
            return

        if route == "/api/chat/leave":
            HUB.leave(payload.get("token"))
            self.send_json({"ok": True})
            return

        who = self.client_address[0]

        if route == "/api/premium/redeem":
            status, detail = PREMIUM.redeem(who, payload.get("code"))
            messages = {
                "admin": "Admin code accepted. Ads are off.",
                "ok": "Code accepted. Ads are off.",
                "used": "That code has already been used.",
                "bad": "That code is not valid.",
                "slow": "Slow down a second.",
                "locked": "Too many wrong tries. Wait %d seconds." % detail,
            }
            granted = status in ("ok", "admin")
            self.send_json({"ok": granted, "kind": status if granted else None,
                            "message": messages.get(status, "error")},
                           200 if granted else 429 if status in ("slow", "locked") else 403)
            return

        if route == "/api/premium/admin":
            listing = PREMIUM.admin_list(who, payload.get("admin"))
            if listing is None:
                self.send_json({"error": "refused"}, 403)
                return
            self.send_json({"codes": listing})
            return

        if route == "/api/premium/admin/reset":
            listing = PREMIUM.admin_reset(who, payload.get("admin"), payload.get("code"))
            if listing is None:
                self.send_json({"error": "refused"}, 403)
                return
            self.send_json({"codes": listing})
            return

        self.send_json({"error": "no such endpoint"}, 404)


class HubServer(ThreadingHTTPServer):
    """On Windows, SO_REUSEADDR lets a second server bind a port that is already
    in use and then never receive a connection, so an old copy keeps answering
    while the new one looks healthy. Take the port exclusively instead."""
    allow_reuse_address = False

    def server_bind(self):
        if os.name == "nt" and hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def main():
    parser = argparse.ArgumentParser(description="flander server")
    parser.add_argument("--host", default="127.0.0.1",
                        help="bind address (use 0.0.0.0 to share on the LAN)")
    parser.add_argument("--port", type=int, default=8080)
    parser.add_argument("--wisp-allow-private", action="store_true",
                        help="let the browser tunnel reach loopback and LAN addresses "
                             "even when the hub is shared (always on for 127.0.0.1)")
    args = parser.parse_args()

    global WISP_ALLOW_PRIVATE
    WISP_ALLOW_PRIVATE = args.wisp_allow_private or args.host in ("127.0.0.1", "localhost", "::1")

    threading.Thread(target=sweeper, daemon=True).start()
    try:
        httpd = HubServer((args.host, args.port), Handler)
    except OSError as exc:
        print("Cannot listen on %s:%d (%s)." % (args.host, args.port, exc))
        print("Another program, most likely an older copy of this server, already holds that port.")
        print("Close it, or start this one on another port:  python server.py --port %d" % (args.port + 1))
        return
    httpd.daemon_threads = True
    print("serving %s" % PUBLIC)
    shown = "localhost" if args.host in ("127.0.0.1", "0.0.0.0") else args.host
    print("flander running at http://%s:%d" % (shown, args.port))
    print("Ctrl+C to stop.")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nshutting down")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
