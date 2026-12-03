"""
wisp - a WebSocket + Wisp v1 relay, standard library only.

The Scramjet browser tunnels every request through a Wisp server. libcurl.js
(the transport the hub ships) speaks Wisp v1, so that is what this implements:

    packet   = type (1 byte) | stream id (u32 LE) | payload
    CONNECT  = 0x01  payload: stream type (1 tcp, 2 udp) | port (u16 LE) | host (utf-8)
    DATA     = 0x02  payload: raw bytes
    CONTINUE = 0x03  payload: u32 LE buffer allowance (stream 0 = initial allowance)
    CLOSE    = 0x04  payload: reason (1 byte)

TLS is end to end inside the client, so this server only ever moves opaque TCP
bytes. It is wired into server.py as GET /wisp/ with an Upgrade: websocket.

When the hub is shared on a network (--host 0.0.0.0) it refuses destinations
that are not on the public internet (loopback, RFC 1918, link-local, shared
100.64/10, multicast, reserved), so a visitor cannot use the tunnel to reach
this machine's LAN. When the hub is bound to loopback only, the one user is
the machine's owner and nothing is blocked. Every refusal and every failed
dial is printed to the console.
"""

import base64
import hashlib
import ipaddress
import os
import queue
import socket
import struct
import threading
import time
import urllib.parse

WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

# -- websocket opcodes ------------------------------------------------------
OP_CONT = 0x0
OP_TEXT = 0x1
OP_BINARY = 0x2
OP_CLOSE = 0x8
OP_PING = 0x9
OP_PONG = 0xA

# -- wisp v1 ----------------------------------------------------------------
PKT_CONNECT = 0x01
PKT_DATA = 0x02
PKT_CONTINUE = 0x03
PKT_CLOSE = 0x04

STREAM_TCP = 0x01
STREAM_UDP = 0x02

# close reasons, from the Wisp protocol document
CLOSE_VOLUNTARY = 0x02
CLOSE_NETWORK_ERROR = 0x03
CLOSE_INVALID = 0x41
CLOSE_UNREACHABLE = 0x42
CLOSE_TIMEOUT = 0x43
CLOSE_REFUSED = 0x44
CLOSE_BLOCKED = 0x48
CLOSE_THROTTLED = 0x49

BUFFER_PACKETS = 128          # allowance advertised to the client
CONTINUE_EVERY = 64           # re-open the allowance after this many writes
MAX_STREAMS = 256             # per websocket
MAX_MESSAGE = 4 * 1024 * 1024
CONNECT_TIMEOUT = 6.0
RECV_SIZE = 65536


class ProtocolError(Exception):
    pass


def log(message):
    print("[%s] wisp: %s" % (time.strftime("%H:%M:%S"), message), flush=True)


# ---------------------------------------------------------------------------
# destination policy
# ---------------------------------------------------------------------------

def address_allowed(addr, allow_private):
    """True when `addr` (a string from getaddrinfo) may be dialled."""
    try:
        ip = ipaddress.ip_address(addr.split("%", 1)[0])
    except ValueError:
        return False
    if ip.version == 6 and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    if ip.is_unspecified or ip.is_multicast:
        return False
    if allow_private:
        return True
    if ip.is_loopback or ip.is_link_local:
        return False
    return ip.is_global


# ---------------------------------------------------------------------------
# name resolution and dialling
# ---------------------------------------------------------------------------

PUBLIC_DNS = ("1.1.1.1", "8.8.8.8")


def is_ip_literal(host):
    try:
        ipaddress.ip_address(host.strip("[]"))
        return True
    except ValueError:
        return False


def public_lookup(host):
    """IPv4 addresses for `host` from a public resolver, over plain UDP DNS.
    Used when the system resolver fails or hands back sinkhole answers."""
    try:
        labels = b"".join(
            bytes([len(p)]) + p for p in
            (part.encode("idna") for part in host.rstrip(".").split(".")))
    except (UnicodeError, ValueError):
        return []
    if not labels or any(len(p) > 63 for p in host.split(".")):
        return []

    qid = os.urandom(2)
    query = qid + b"\x01\x00\x00\x01\x00\x00\x00\x00\x00\x00" + labels + b"\x00\x00\x01\x00\x01"

    for server in PUBLIC_DNS:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            sock.settimeout(2.5)
            sock.sendto(query, (server, 53))
            data, _addr = sock.recvfrom(2048)
        except OSError:
            continue
        finally:
            sock.close()

        if len(data) < 12 or data[:2] != qid or (data[3] & 0x0F) != 0:
            continue
        found = []
        try:
            pos = 12
            for _ in range(struct.unpack(">H", data[4:6])[0]):      # skip questions
                while data[pos] != 0:
                    pos += data[pos] + 1
                pos += 5
            for _ in range(struct.unpack(">H", data[6:8])[0]):      # answers
                if data[pos] & 0xC0 == 0xC0:
                    pos += 2
                else:
                    while data[pos] != 0:
                        pos += data[pos] + 1
                    pos += 1
                rtype, _cls, _ttl, rdlen = struct.unpack(">HHIH", data[pos:pos + 10])
                pos += 10
                if rtype == 1 and rdlen == 4:
                    found.append(socket.inet_ntoa(data[pos:pos + 4]))
                pos += rdlen
        except (IndexError, struct.error):
            pass
        if found:
            return found
    return []


def system_lookup(host, port, socktype):
    try:
        infos = socket.getaddrinfo(host, port, type=socktype)
    except (socket.gaierror, UnicodeError, OSError):
        return []
    return [(i[0], i[1], i[2], i[4]) for i in infos]


def dial_host(host, port, kind, allow_private, cancelled=lambda: False):
    """Open a socket to host:port. Returns (socket, None, notes) or
    (None, close reason, notes). Tries the system resolver first and a public
    resolver second, so a broken, filtered or sinkholing local DNS does not
    take the browser down with it."""
    notes = []
    socktype = socket.SOCK_STREAM if kind == STREAM_TCP else socket.SOCK_DGRAM
    literal = is_ip_literal(host)
    tried = set()
    reason = CLOSE_UNREACHABLE
    saw_blocked = False

    def candidates(entries, label):
        nonlocal saw_blocked
        usable = []
        for family, stype, proto, sockaddr in entries:
            addr = sockaddr[0]
            # A name that resolves to loopback is a sinkhole, not a destination.
            sinkhole = not literal and host.lower() != "localhost" and (
                ipaddress.ip_address(addr.split("%", 1)[0]).is_loopback)
            if sinkhole or not address_allowed(addr, allow_private):
                saw_blocked = True
                notes.append("%s gave %s (not usable)" % (label, addr))
                continue
            if sockaddr in tried:
                continue
            usable.append((family, stype, proto, sockaddr))
        # IPv4 first: no working IPv6 would burn the timeout on every AAAA.
        usable.sort(key=lambda e: 0 if e[0] == socket.AF_INET else 1)
        return usable

    stages = [("system dns", lambda: system_lookup(host, port, socktype))]
    if not literal and kind == STREAM_TCP:
        stages.append(("public dns", lambda: [
            (socket.AF_INET, socket.SOCK_STREAM, 6, (ip, port)) for ip in public_lookup(host)]))

    for label, lookup in stages:
        entries = lookup()
        if not entries:
            notes.append("%s: no answer" % label)
            continue
        notes.append("%s: %s" % (label, ", ".join(sorted({e[3][0] for e in entries}))))
        for family, stype, proto, sockaddr in candidates(entries, label):
            if cancelled():
                return None, CLOSE_VOLUNTARY, notes
            tried.add(sockaddr)
            candidate = socket.socket(family, stype, proto)
            try:
                candidate.settimeout(CONNECT_TIMEOUT)
                candidate.connect(sockaddr)
                candidate.settimeout(None)
                if label != "system dns":
                    notes.append("connected via %s" % label)
                return candidate, None, notes
            except socket.timeout:
                reason = CLOSE_TIMEOUT
                notes.append("%s timed out" % sockaddr[0])
            except ConnectionRefusedError:
                reason = CLOSE_REFUSED
                notes.append("%s refused" % sockaddr[0])
            except OSError as exc:
                reason = CLOSE_UNREACHABLE
                notes.append("%s: %s" % (sockaddr[0], exc))
            candidate.close()

    if not tried and saw_blocked:
        reason = CLOSE_BLOCKED
        notes.append("every address was non-public; --wisp-allow-private lifts this when the hub is shared")
    return None, reason, notes


def diagnose(allow_private):
    """Dial a few well-known hosts and report what happened, for the UI."""
    report = []
    for host in ("www.google.com", "duckduckgo.com", "www.wikipedia.org"):
        started = time.time()
        sock, reason, notes = dial_host(host, 443, STREAM_TCP, allow_private)
        if sock is not None:
            sock.close()
        report.append({
            "host": host,
            "ok": sock is not None,
            "ms": int((time.time() - started) * 1000),
            "close": None if sock is not None else reason,
            "notes": notes,
        })
    return {"allow_private": allow_private, "results": report}


# ---------------------------------------------------------------------------
# websocket framing (RFC 6455, server side)
# ---------------------------------------------------------------------------

def unmask(payload, mask):
    n = len(payload)
    if n == 0:
        return payload
    key = (mask * (n // 4 + 1))[:n]
    mixed = int.from_bytes(payload, "big") ^ int.from_bytes(key, "big")
    return mixed.to_bytes(n, "big")


class WebSocket:
    def __init__(self, rfile, sock):
        self.rfile = rfile
        self.sock = sock
        self.send_lock = threading.Lock()
        self.alive = True

    def _read_exact(self, n):
        data = self.rfile.read(n)
        if data is None or len(data) < n:
            raise ConnectionError("peer closed")
        return data

    def recv_message(self):
        """Next complete data message as bytes, or None once the peer is gone."""
        parts = []
        total = 0
        try:
            while True:
                b0, b1 = self._read_exact(2)
                fin = bool(b0 & 0x80)
                opcode = b0 & 0x0F
                masked = bool(b1 & 0x80)
                length = b1 & 0x7F
                if length == 126:
                    length = struct.unpack(">H", self._read_exact(2))[0]
                elif length == 127:
                    length = struct.unpack(">Q", self._read_exact(8))[0]
                if length > MAX_MESSAGE:
                    raise ProtocolError("frame too large")
                mask = self._read_exact(4) if masked else None
                payload = self._read_exact(length) if length else b""
                if mask:
                    payload = unmask(payload, mask)

                if opcode >= 0x8:
                    if opcode == OP_CLOSE:
                        self._send(OP_CLOSE, payload[:2])
                        return None
                    if opcode == OP_PING:
                        self._send(OP_PONG, payload)
                    continue

                total += len(payload)
                if total > MAX_MESSAGE:
                    raise ProtocolError("message too large")
                parts.append(payload)
                if fin:
                    return b"".join(parts)
        except (OSError, ConnectionError, ProtocolError, struct.error):
            return None

    def _send(self, opcode, payload):
        n = len(payload)
        head = bytes([0x80 | opcode])
        if n < 126:
            head += bytes([n])
        elif n < 65536:
            head += b"\x7e" + struct.pack(">H", n)
        else:
            head += b"\x7f" + struct.pack(">Q", n)
        with self.send_lock:
            if not self.alive:
                return False
            try:
                self.sock.sendall(head + payload)
                return True
            except OSError:
                self.alive = False
                return False

    def send_binary(self, payload):
        return self._send(OP_BINARY, payload)

    def abort(self):
        self.alive = False
        try:
            self.sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass


def handshake(handler):
    """Complete the HTTP upgrade. Returns a WebSocket, or None after replying with an error."""
    headers = handler.headers
    upgrade = (headers.get("Upgrade") or "").lower()
    connection = (headers.get("Connection") or "").lower()
    key = headers.get("Sec-WebSocket-Key")
    version = headers.get("Sec-WebSocket-Version")

    if upgrade != "websocket" or "upgrade" not in connection or not key:
        handler.send_json({"error": "websocket upgrade required"}, 400)
        return None
    if version != "13":
        handler.send_response(426)
        handler.send_header("Sec-WebSocket-Version", "13")
        handler.send_header("Content-Length", "0")
        handler.end_headers()
        return None

    # A page on another origin must not be able to drive this relay.
    origin = headers.get("Origin")
    if origin:
        origin_host = urllib.parse.urlparse(origin).netloc.lower()
        # Behind a tunnel or reverse proxy the Host header can be rewritten, so
        # the forwarded host counts too.
        allowed_hosts = {(headers.get("Host") or "").lower(),
                         (headers.get("X-Forwarded-Host") or "").lower()}
        if origin_host not in allowed_hosts:
            log("refused websocket from origin %s (Host %s)" % (origin, headers.get("Host")))
            handler.send_json({"error": "cross-origin websocket refused"}, 403)
            return None

    accept = base64.b64encode(
        hashlib.sha1((key + WS_GUID).encode("ascii")).digest()).decode("ascii")
    handler.send_response(101, "Switching Protocols")
    handler.send_header("Upgrade", "websocket")
    handler.send_header("Connection", "Upgrade")
    handler.send_header("Sec-WebSocket-Accept", accept)
    handler.end_headers()
    handler.wfile.flush()
    return WebSocket(handler.rfile, handler.connection)


# ---------------------------------------------------------------------------
# wisp streams
# ---------------------------------------------------------------------------

def packet(ptype, stream_id, payload=b""):
    return struct.pack("<BI", ptype, stream_id) + payload


class Stream:
    """One tunnelled TCP or UDP flow. A worker thread dials and then drains
    `outq` into the upstream socket; a second thread pumps upstream bytes back."""

    def __init__(self, session, stream_id, kind, host, port):
        self.session = session
        self.id = stream_id
        self.kind = kind
        self.host = host
        self.port = port
        self.outq = queue.Queue()
        self.sock = None
        self.closed = threading.Event()
        self.state_lock = threading.Lock()
        self.closed_by_client = False
        self.written = 0
        self.thread = threading.Thread(target=self._run, daemon=True)

    # -- lifecycle -----------------------------------------------------------
    def start(self):
        self.thread.start()

    def push(self, data):
        if not self.closed.is_set():
            self.outq.put(data)

    def close_from_client(self):
        self.closed_by_client = True
        self._teardown()

    def _teardown(self):
        self.closed.set()
        self.outq.put(None)
        sock = self.sock
        if sock is not None:
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            try:
                sock.close()
            except OSError:
                pass

    def _finish(self, reason):
        with self.state_lock:
            was_open = not self.closed.is_set()
            self.closed.set()
        self._teardown()
        if was_open and not self.closed_by_client:
            self.session.send(packet(PKT_CLOSE, self.id, bytes([reason])))
        self.session.forget(self.id)

    # -- dialling ------------------------------------------------------------
    def _dial(self):
        """Returns (socket, None) or (None, close reason)."""
        sock, reason, notes = dial_host(
            self.host, self.port, self.kind, self.session.allow_private,
            cancelled=self.closed.is_set)
        if sock is None and reason != CLOSE_VOLUNTARY:
            log("%s:%d failed (close 0x%02x): %s"
                % (self.host, self.port, reason, "; ".join(notes) or "no detail"))
        return sock, reason

    # -- worker --------------------------------------------------------------
    def _run(self):
        sock, reason = self._dial()
        if sock is None:
            self._finish(reason)
            return
        self.sock = sock
        if self.closed.is_set():
            self._teardown()
            self.session.forget(self.id)
            return

        pump = threading.Thread(target=self._pump, daemon=True)
        pump.start()

        try:
            while True:
                data = self.outq.get()
                if data is None or self.closed.is_set():
                    break
                if self.kind == STREAM_TCP:
                    sock.sendall(data)
                else:
                    sock.send(data)
                self.written += 1
                if self.written % CONTINUE_EVERY == 0:
                    self.session.send(packet(PKT_CONTINUE, self.id,
                                             struct.pack("<I", BUFFER_PACKETS)))
        except OSError:
            self._finish(CLOSE_NETWORK_ERROR)
            return
        self._finish(CLOSE_VOLUNTARY)

    def _pump(self):
        sock = self.sock
        try:
            while not self.closed.is_set():
                data = sock.recv(RECV_SIZE)
                if not data and self.kind == STREAM_TCP:
                    break
                if not data:
                    continue
                if not self.session.send(packet(PKT_DATA, self.id, data)):
                    break
        except OSError:
            self._finish(CLOSE_NETWORK_ERROR)
            return
        self._finish(CLOSE_VOLUNTARY)


class Session:
    def __init__(self, ws, allow_private):
        self.ws = ws
        self.allow_private = allow_private
        self.streams = {}
        self.lock = threading.Lock()

    def send(self, data):
        return self.ws.send_binary(data)

    def forget(self, stream_id):
        with self.lock:
            self.streams.pop(stream_id, None)

    def _connect(self, stream_id, payload):
        if len(payload) < 4:
            self.send(packet(PKT_CLOSE, stream_id, bytes([CLOSE_INVALID])))
            return
        kind = payload[0]
        port = struct.unpack("<H", payload[1:3])[0]
        try:
            host = payload[3:].decode("utf-8")
        except UnicodeDecodeError:
            host = ""
        if kind not in (STREAM_TCP, STREAM_UDP) or not host or port == 0:
            self.send(packet(PKT_CLOSE, stream_id, bytes([CLOSE_INVALID])))
            return

        with self.lock:
            if stream_id in self.streams:
                return
            if len(self.streams) >= MAX_STREAMS:
                self.send(packet(PKT_CLOSE, stream_id, bytes([CLOSE_THROTTLED])))
                return
            stream = Stream(self, stream_id, kind, host, port)
            self.streams[stream_id] = stream
        stream.start()

    def run(self):
        self.send(packet(PKT_CONTINUE, 0, struct.pack("<I", BUFFER_PACKETS)))
        while True:
            message = self.ws.recv_message()
            if message is None:
                break
            if len(message) < 5:
                continue
            ptype = message[0]
            stream_id = struct.unpack("<I", message[1:5])[0]
            payload = message[5:]

            if ptype == PKT_CONNECT:
                self._connect(stream_id, payload)
            elif ptype == PKT_DATA:
                with self.lock:
                    stream = self.streams.get(stream_id)
                if stream is not None:
                    stream.push(payload)
            elif ptype == PKT_CLOSE:
                with self.lock:
                    stream = self.streams.pop(stream_id, None)
                if stream is not None:
                    stream.close_from_client()
            # CONTINUE from a client carries nothing this server needs.

        self.shutdown()

    def shutdown(self):
        with self.lock:
            streams = list(self.streams.values())
            self.streams.clear()
        for stream in streams:
            stream.close_from_client()
        self.ws.abort()


def serve(handler, allow_private=False):
    """Entry point from server.py. Blocks for the life of the websocket."""
    ws = handshake(handler)
    handler.close_connection = True
    if ws is None:
        return
    Session(ws, allow_private).run()
