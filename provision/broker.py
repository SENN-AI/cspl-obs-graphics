"""Single-process lease broker. Expose only POST /v1/lease via the TLS proxy."""
import base64
import hashlib
import ipaddress
import json
import logging
import os
from pathlib import Path
import re
import sqlite3
import threading
import time

import dns.resolver
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from waitress import serve

from issuer import Cloudflare, Issuer, LABEL

LAN = tuple(map(ipaddress.ip_network, ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))
DAY = 86400


def identity(key, suffix):
    if not isinstance(key, ec.EllipticCurvePublicKey) or not isinstance(key.curve, ec.SECP256R1):
        raise ValueError("key type")
    spki = key.public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
    return hashlib.sha256(spki).hexdigest()[:32] + "." + suffix


def authorize(body, suffix, now):
    message = json.loads(body)
    if set(message) != {"csr", "address", "stamp", "signature"}:
        raise ValueError("fields")
    address, stamp = message["address"], message["stamp"]
    if type(stamp) is not int or abs(stamp - now * 1000) > 120000:
        raise ValueError("clock")
    if not isinstance(address, str) or (address and not any(ipaddress.IPv4Address(address) in n for n in LAN)):
        raise ValueError("address")
    der = base64.b64decode(message["csr"], validate=True)
    csr = x509.load_der_x509_csr(der)
    key = csr.public_key()
    host = identity(key, suffix)
    san = csr.extensions.get_extension_for_class(x509.SubjectAlternativeName)
    if (not csr.is_signature_valid or csr.subject != x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, host)])
            or len(csr.extensions) != 1 or list(san.value) != [x509.DNSName(host)]):
        raise ValueError("scope")
    signed = f"SENN-lease-v1\n{stamp}\n{address}\n{message['csr']}".encode()
    key.verify(base64.b64decode(message["signature"], validate=True), signed, ec.ECDSA(hashes.SHA256()))
    return host, address, stamp, csr.public_bytes(serialization.Encoding.PEM)


def validity(chain, host, suffix):
    crt = x509.load_pem_x509_certificate(chain.encode())
    if (identity(crt.public_key(), suffix) != host
            or list(crt.extensions.get_extension_for_class(x509.SubjectAlternativeName).value) != [x509.DNSName(host)]):
        raise ValueError("leaf scope")
    end = crt.not_valid_after_utc.timestamp()
    return end, end - (end - crt.not_valid_before_utc.timestamp()) / 3


class Broker:
    def __init__(self, storage, suffix, issuer):
        if len(suffix) > 210 or not re.fullmatch(rf"{LABEL}(?:\.{LABEL})+", suffix):
            raise ValueError("invalid suffix")
        self.suffix, self.issuer = suffix, issuer
        self.db = sqlite3.connect(storage / "leases.db", check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS devices (
              host TEXT PRIMARY KEY, stamp INTEGER, lease REAL DEFAULT 0, address TEXT,
              chain TEXT, renew REAL DEFAULT 0, retry REAL DEFAULT 0, txt INTEGER DEFAULT 0,
              checked REAL DEFAULT 0, next_write REAL DEFAULT 0);
            CREATE TABLE IF NOT EXISTS budget (at REAL, source TEXT, host TEXT, kind TEXT);
        """)
        columns = {row["name"] for row in self.db.execute("PRAGMA table_info(devices)")}
        with self.db:
            if "checked" not in columns:
                self.db.execute("ALTER TABLE devices ADD COLUMN checked REAL DEFAULT 0")
            if "next_write" not in columns:
                self.db.execute("ALTER TABLE devices ADD COLUMN next_write REAL DEFAULT 0")
        self.lock = threading.Lock()
        self.stripes = [threading.Lock() for _ in range(64)]
        self.jobs = set()
        self.sources = {}

    def stripe(self, host):
        return self.stripes[int(host[:2], 16) % len(self.stripes)]

    def reserve(self, host, source, kind, now):
        self.db.execute("DELETE FROM budget WHERE at < ?", (now - 7 * DAY,))
        rows = self.db.execute("SELECT * FROM budget WHERE (kind='new')=?", (kind == "new",)).fetchall()
        if kind == "new":
            allowed = len(rows) < 25 and sum(r["source"] == source and r["at"] > now - DAY for r in rows) < 3
        else:
            attempts = [r for r in rows if r["host"] == host]
            allowed = (len(rows) < 40 and len(attempts) < 4 and
                       sum(r["at"] > now - DAY for r in attempts) < 2 and
                       (kind != "first" or sum(r["kind"] == "first" for r in rows) < 28))
        if not allowed:
            return False
        self.db.execute("INSERT INTO budget VALUES(?,?,?,?)", (now, source, host, kind))
        return True

    def order(self, host, pem):
        try:
            chain = self.issuer.issue(host, pem)
            end, renew = validity(chain, host, self.suffix)
            if end <= time.time():
                raise ValueError("expired")
            with self.lock, self.db:
                self.db.execute("UPDATE devices SET chain=?,renew=?,retry=0 WHERE host=?", (chain, renew, host))
        except Exception as exc:
            logging.error("certificate issuance failed: %s", type(exc).__name__)
        finally:
            with self.lock:
                self.jobs.remove(host)

    def lease(self, source, host, address, stamp, pem):
        with self.stripe(host):
            now = time.time()
            with self.lock, self.db:
                row = self.db.execute("SELECT * FROM devices WHERE host=?", (host,)).fetchone()
                if not row:
                    if not address or not self.reserve(host, source, "new", now):
                        return 429, {}
                    self.db.execute("INSERT INTO devices(host,stamp) VALUES(?,0)", (host,))
                    row = self.db.execute("SELECT * FROM devices WHERE host=?", (host,)).fetchone()
                if stamp <= row["stamp"]:
                    return 409, {}
                if not address and row["lease"] in (0, 1):
                    self.db.execute("UPDATE devices SET stamp=? WHERE host=?", (stamp, host))
                    return 200, {}
                if address and row["address"] and stamp - row["stamp"] < 1500:
                    return 429, {}
                change = not address or row["address"] != address or row["lease"] <= now
                check_dns = change or now - row["checked"] >= 180
                if check_dns and address and now < row["next_write"]:
                    return 429, {}
                self.db.execute("UPDATE devices SET stamp=? WHERE host=?", (stamp, host))
                if check_dns:
                    self.db.execute("UPDATE devices SET next_write=? WHERE host=?", (now + 5, host))
                if change:
                    # On crash or failure, independently clean up any record the provider may have accepted.
                    self.db.execute("UPDATE devices SET lease=1,address=NULL WHERE host=?", (host,))
            if check_dns:
                self.issuer.dns.set(host, "A", address or None)
            with self.lock, self.db:
                self.db.execute("UPDATE devices SET address=?,lease=?,checked=? WHERE host=?",
                                (address, now + 600 if address else 0, now if check_dns else row["checked"], host))
                if not address:
                    return 200, {}
                due = row["renew"] <= now
                if due and host not in self.jobs and len(self.jobs) < 2 and now >= row["retry"]:
                    kind = "renew" if row["chain"] else "first"
                    if self.reserve(host, source, kind, now):
                        self.db.execute("UPDATE devices SET retry=?,txt=1 WHERE host=?", (now + 3600, host))
                        self.db.commit()
                        self.jobs.add(host)
                        threading.Thread(target=self.order, args=(host, pem), daemon=True).start()
                pending = host in self.jobs
                if not row["chain"] and not pending:
                    return 429, {}
                return 200, dict(chain=row["chain"], pending=pending, due=due)

    def sweep(self):
        with self.lock:
            rows = self.db.execute("SELECT host FROM devices WHERE txt=1 OR (lease>0 AND lease<=?)",
                                   (time.time(),)).fetchall()
        for (host,) in rows:
            with self.stripe(host):
                with self.lock:
                    row = self.db.execute("SELECT * FROM devices WHERE host=?", (host,)).fetchone()
                    clean_txt = row["txt"] and host not in self.jobs
                if 0 < row["lease"] <= time.time():
                    try:
                        self.issuer.dns.set(host, "A", None)
                        with self.lock, self.db:
                            self.db.execute("UPDATE devices SET lease=0,address=NULL WHERE host=?", (host,))
                    except Exception as exc:
                        logging.error("A cleanup pending: %s", type(exc).__name__)
                if clean_txt:
                    try:
                        self.issuer.dns.set(host, "TXT", None)
                        with self.lock, self.db:
                            self.db.execute("UPDATE devices SET txt=0 WHERE host=?", (host,))
                    except Exception as exc:
                        logging.error("TXT cleanup pending: %s", type(exc).__name__)
        with self.lock, self.db:
            self.db.execute("DELETE FROM devices WHERE lease=0 AND txt=0 AND stamp<?", ((time.time()-120*DAY)*1000,))

    def run_cleanup(self):
        while True:
            self.sweep()
            time.sleep(60)

    def handle(self, env):
        if env["REQUEST_METHOD"] != "POST" or env["PATH_INFO"] != "/v1/lease" or env.get("QUERY_STRING"):
            return 404, {}
        now = time.time()
        try:
            ip = ipaddress.ip_address(env["HTTP_X_SENN_SOURCE"])
            prefix = ipaddress.ip_network((ip, 24 if ip.version == 4 else 56), strict=False)
            source = hashlib.sha256(str(prefix).encode()).hexdigest()
            with self.lock:
                if len(self.sources) >= 4096:
                    self.sources = {k: v for k, v in self.sources.items() if v[0] > now}
                end, count = self.sources.get(source, (0, 0))
                if now >= end:
                    end, count = now + 60, 0
                if count >= 60 or len(self.sources) >= 4096:
                    return 429, {}
                self.sources[source] = end, count + 1
            size = int(env["CONTENT_LENGTH"])
            if not 0 < size <= 4096 or env["CONTENT_TYPE"] != "application/json":
                return 400, {}
            request = authorize(env["wsgi.input"].read(size), self.suffix, now)
        except Exception:
            return 400, {}
        return self.lease(source, *request)

    def __call__(self, env, start_response):
        try:
            status, result = self.handle(env)
        except Exception as exc:
            logging.error("lease failed: %s", type(exc).__name__)
            status, result = 503, {}
        start_response(f"{status} Lease", [("Content-Type", "application/json"), ("Cache-Control", "no-store")])
        return [json.dumps(result).encode()]


if __name__ == "__main__":
    os.umask(0o077)
    folder = Path(os.environ["STATE_DIRECTORY"])
    suffix = os.environ["SENN_SUFFIX"]
    dns_api = Cloudflare(os.environ["CF_ZONE_ID"], (Path(os.environ["CREDENTIALS_DIRECTORY"]) / "cf").read_text().strip(), suffix)
    if os.environ.get("ACME_AGREE") != "yes":
        raise ValueError("operator must accept CA terms")
    directory = "https://acme-v02.api.letsencrypt.org/directory" if os.environ.get("CA_MODE") == "live" else "https://acme-staging-v02.api.letsencrypt.org/directory"
    app = Broker(folder, suffix, Issuer(directory, os.environ["ACME_EMAIL"], folder, dns_api, dns.resolver.Resolver()))
    threading.Thread(target=app.run_cleanup, daemon=True).start()
    serve(app, host="127.0.0.1", port=8741, max_request_body_size=4096, connection_limit=48, threads=8)
