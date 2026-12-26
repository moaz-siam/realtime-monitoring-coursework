import hashlib
import http.client
import os
from pathlib import Path
import select
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

import isolated_origin as origin


BASE = Path(__file__).resolve().parents[1]
ASSET = BASE / "assets" / "chart.umd.min.js"


class AssetTests(unittest.TestCase):
    def test_wrong_contents_and_symlink_refused(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "asset"
            path.write_bytes(b"x" * origin.ASSET_BYTES)
            with self.assertRaises(ValueError):
                origin.read_asset(path)
            link = Path(directory) / "link"
            link.symlink_to(ASSET)
            with self.assertRaises(OSError):
                origin.read_asset(link)

    def test_root_refused_before_reading_asset(self):
        args = ["origin", "--bind", "127.0.0.1", "--port", "0", "--allow-client", "127.0.0.1", "--asset", str(ASSET)]
        with patch.object(sys, "argv", args), patch.object(os, "geteuid", return_value=0):
            with patch.object(origin, "read_asset") as read_asset, patch("sys.stderr"):
                with self.assertRaises(SystemExit) as exit_status:
                    origin.main()
                self.assertEqual(exit_status.exception.code, 2)
                read_asset.assert_not_called()

    def test_global_mode_requires_exact_addresses_and_port(self):
        for bind, port, client in [("0.0.0.0", "18080", "8.8.8.8"), ("8.8.8.8", "443", "9.9.9.9"), ("8.8.8.8", "18080", "127.0.0.1")]:
            args = ["origin", "--bind", bind, "--port", port, "--allow-client", client, "--asset", str(ASSET)]
            with patch.object(sys, "argv", args), patch.object(os, "geteuid", return_value=1000):
                with patch.object(origin, "serve") as serve, patch("sys.stderr"):
                    with self.assertRaises(SystemExit):
                        origin.main()
                    serve.assert_not_called()


@unittest.skipIf(os.geteuid() == 0, "origin process intentionally refuses root")
class LoopbackTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.service = subprocess.Popen(
            [
                sys.executable, "-IB", str(BASE / "isolated_origin.py"),
                "--bind", "127.0.0.1", "--port", "0", "--allow-client", "127.0.0.1", "--asset", str(ASSET),
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        cls.addClassCleanup(cls.stop_service)
        ready, _, _ = select.select([cls.service.stdout], [], [], 4)
        if not ready:
            raise AssertionError("loopback origin did not announce readiness")
        message = cls.service.stdout.readline()
        if not message.startswith("Ready at 127.0.0.1:"):
            raise AssertionError("loopback origin failed to bind")
        cls.port = int(message.rsplit(":", 1)[1])

    @classmethod
    def stop_service(cls):
        if cls.service.poll() is None:
            cls.service.terminate()
        cls.service.communicate(timeout=4)

    def request(self, method, path, headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=3)
        try:
            connection.request(method, path, headers=headers or {})
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            connection.close()

    def test_get_exact_bytes_and_metadata(self):
        status, headers, body = self.request("GET", "/chart.umd.min.js")
        self.assertEqual(status, 200)
        self.assertEqual(hashlib.sha256(body).hexdigest(), origin.ASSET_SHA256)
        self.assertEqual(len(body), origin.ASSET_BYTES)
        self.assertEqual(headers["Content-Type"], "application/javascript")
        self.assertEqual(headers["Content-Length"], str(origin.ASSET_BYTES))
        self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
        self.assertEqual(headers["Connection"], "close")

    def test_head_has_same_metadata_without_body(self):
        status, headers, body = self.request("HEAD", "/chart.umd.min.js")
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Length"], str(origin.ASSET_BYTES))
        self.assertEqual(headers["Content-Type"], "application/javascript")
        self.assertEqual(body, b"")

    def test_root_traversal_guessed_symlink_and_queries_refused(self):
        for path in ("/", "/../chart.umd.min.js", "/%2e%2e/chart.umd.min.js", "/alias/chart.umd.min.js", "/chart.umd.min.js?test=1"):
            with self.subTest(path=path):
                self.assertEqual(self.request("GET", path)[0], 404)

    def test_other_methods_and_bodies_refused(self):
        for method in ("POST", "PUT", "DELETE", "OPTIONS", "CONNECT"):
            with self.subTest(method=method):
                status, headers, body = self.request(method, "/chart.umd.min.js")
                self.assertEqual((status, headers["Allow"], body), (405, "GET, HEAD", b""))
        self.assertEqual(self.request("GET", "/chart.umd.min.js", {"Content-Length": "1"})[0], 400)
        self.assertEqual(self.request("GET", "/chart.umd.min.js", {"Transfer-Encoding": "chunked"})[0], 400)

    def test_unlisted_source_denied_before_headers(self):
        with socket.create_connection(("127.0.0.1", self.port), timeout=3, source_address=("127.0.0.2", 0)) as client:
            self.assertTrue(client.recv(4096).startswith(b"HTTP/1.1 403"))

    def test_header_byte_and_time_limits(self):
        with socket.create_connection(("127.0.0.1", self.port), timeout=3) as client:
            client.sendall(b"GET /chart.umd.min.js HTTP/1.1\r\nX-Oversize: " + b"x" * 4075)
            self.assertTrue(client.recv(4096).startswith(b"HTTP/1.1 431"))
        with socket.create_connection(("127.0.0.1", self.port), timeout=3) as client:
            client.sendall(b"GET /chart.umd.min.js HTTP/1.1\r\n")
            started = time.monotonic()
            self.assertEqual(client.recv(1), b"")
            self.assertLess(time.monotonic() - started, 2.8)
        self.assertEqual(self.request("GET", "/chart.umd.min.js")[0], 200)
