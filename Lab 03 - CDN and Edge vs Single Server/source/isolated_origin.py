"""Short-lived, single-file HTTP origin for the course experiment."""
import argparse
import hashlib
import ipaddress
import os
from pathlib import Path
import socket
import stat
import time

ASSET_PATH = b"/chart.umd.min.js"
ASSET_BYTES = 208522
ASSET_SHA256 = "48444a82d4edcb5bec0f1965faacdde18d9c17db3063d042abada2f705c9f54a"
MAX_HEADERS = 4096
REQUEST_SECONDS = 2.0
TIME_LIMIT_SECONDS = 45 * 60
REASONS = {
    200: "OK",
    400: "Bad Request",
    403: "Forbidden",
    404: "Not Found",
    405: "Method Not Allowed",
    431: "Request Header Fields Too Large",
}


def read_asset(path):
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as asset:
        info = os.fstat(asset.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_size != ASSET_BYTES:
            raise ValueError("asset is not a regular file of the expected size")
        body = asset.read(ASSET_BYTES + 1)
    if len(body) != ASSET_BYTES or hashlib.sha256(body).hexdigest() != ASSET_SHA256:
        raise ValueError("asset does not match the pinned SHA-256 and size")
    return body


def set_deadline(connection, deadline):
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise TimeoutError
    connection.settimeout(remaining)


def read_headers(connection, deadline):
    received = bytearray()
    while b"\r\n\r\n" not in received:
        remaining = MAX_HEADERS - len(received)
        if not remaining:
            return 431, b""
        set_deadline(connection, deadline)
        block = connection.recv(min(remaining, 1024))
        if not block:
            return 400, b""
        received.extend(block)
    return 200, bytes(received).split(b"\r\n\r\n", 1)[0]


def classify(headers):
    request_line, *fields = headers.split(b"\r\n")
    parts = request_line.split(b" ")
    if len(parts) != 3 or parts[2] not in (b"HTTP/1.0", b"HTTP/1.1"):
        return 400, False
    method, target, _ = parts
    if method not in (b"GET", b"HEAD"):
        return 405, False
    head = method == b"HEAD"
    if target != ASSET_PATH:
        return 404, head
    for field in fields:
        name, colon, value = field.partition(b":")
        if not colon or not name or not name.isascii() or name != name.strip():
            return 400, head
        name = name.lower()
        if name == b"transfer-encoding" or (name == b"content-length" and value.strip() != b"0"):
            return 400, head
    return 200, head


def send_response(connection, deadline, status, head, asset):
    body = asset if status == 200 else b""
    lines = [
        f"HTTP/1.1 {status} {REASONS[status]}",
        f"Content-Length: {len(body)}",
        "X-Content-Type-Options: nosniff",
        "Connection: close",
    ]
    if status == 200:
        lines.extend(("Content-Type: application/javascript", "Cache-Control: private, max-age=300"))
    else:
        lines.append("Cache-Control: no-store")
    if status == 405:
        lines.append("Allow: GET, HEAD")
    set_deadline(connection, deadline)
    connection.sendall(("\r\n".join(lines) + "\r\n\r\n").encode("ascii"))
    if body and not head:
        set_deadline(connection, deadline)
        connection.sendall(body)


def handle(connection, peer_ip, allowed_ip, asset):
    deadline = time.monotonic() + REQUEST_SECONDS
    try:
        if peer_ip != allowed_ip:
            send_response(connection, deadline, 403, False, asset)
            return
        status, headers = read_headers(connection, deadline)
        code, head = classify(headers) if status == 200 else (status, False)
        send_response(connection, deadline, code, head, asset)
    except OSError:
        # Timeouts and short-lived client disconnects end only this connection.
        return


def serve(bind, port, allowed_ip, asset):
    expires = time.monotonic() + TIME_LIMIT_SECONDS
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind((bind, port))
        listener.listen(2)
        print(f"Ready at {listener.getsockname()[0]}:{listener.getsockname()[1]}", flush=True)
        while time.monotonic() < expires:
            listener.settimeout(max(0.001, min(1, expires - time.monotonic())))
            try:
                connection, peer = listener.accept()
            except TimeoutError:
                continue
            with connection:
                handle(connection, peer[0], allowed_ip, asset)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bind", required=True, type=ipaddress.IPv4Address)
    parser.add_argument("--port", required=True, type=int)
    parser.add_argument("--allow-client", required=True, type=ipaddress.IPv4Address)
    parser.add_argument("--asset", required=True, type=Path)
    args = parser.parse_args()
    if os.geteuid() == 0:
        parser.error("the origin must not run as root")
    if args.bind.is_loopback:
        if not args.allow_client.is_loopback or args.port not in (0, 18080):
            parser.error("a loopback test requires a loopback client and port 0 or 18080")
    elif not args.bind.is_global or not args.allow_client.is_global or args.port != 18080:
        parser.error("public mode requires exact global IPv4 addresses and port 18080")
    if not args.asset.is_absolute():
        parser.error("use an absolute asset file path")
    try:
        asset = read_asset(args.asset)
        serve(str(args.bind), args.port, str(args.allow_client), asset)
    except (OSError, ValueError) as error:
        parser.exit(1, f"origin startup failed: {error.__class__.__name__}\n")


if __name__ == "__main__":
    main()
