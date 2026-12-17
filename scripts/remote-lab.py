"""Offline HTTPS ACME/DNS-provider endpoints and UDP DNS for isolated desktop acceptance."""
import base64
import datetime as dt
from hashlib import sha256
import json
import os
from pathlib import Path
import secrets
from socketserver import ThreadingMixIn
import ssl
import sys
import threading
import time
import requests
from urllib.parse import parse_qs
from wsgiref.simple_server import WSGIServer, WSGIRequestHandler, make_server

from acme.jws import JWS
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
import dns.resolver
from dnslib import A, TXT, QTYPE, RR
from dnslib.server import DNSServer, DNSLogger

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "provision"))
from broker import Broker, Cloudflare, Issuer, identity

root = Path(sys.argv[1]).resolve()
os.environ["REQUESTS_CA_BUNDLE"] = str(root / "ca.pem")
os.environ["NO_PROXY"] = "127.0.0.1"
ca = x509.load_pem_x509_certificate((root / "ca.pem").read_bytes())
key = serialization.load_pem_private_key((root / "root.key").read_bytes(), password=None)
records = {}
stats = dict(orders=0, validated=0, issued=0, leases=0)
suffix = "senn.test"


def record():
    temp = root / "stats.tmp"
    temp.write_text(json.dumps(dict(**stats, dns=list(records.values()))))
    temp.replace(root / "stats.json")


class LocalDNS:
    def resolve(self, request, handler):
        response = request.reply()
        name = str(request.q.qname).rstrip(".")
        row = records.get(name)
        if row and QTYPE[request.q.qtype] == row["type"]:
            if row["type"] == "A" and (root / "dns-down").exists():
                return response
            value = TXT(row["content"].strip('"')) if row["type"] == "TXT" else A(row["content"])
            response.add_answer(RR(name, request.q.qtype, ttl=1, rdata=value))
        return response


def provider(env):
    stats["providerCalls"] = stats.get("providerCalls", 0) + 1
    assert env.get("HTTP_AUTHORIZATION") == "Bearer lab"
    method = env["REQUEST_METHOD"]
    if method == "GET":
        name = parse_qs(env["QUERY_STRING"])["name"][0]
        return [records[name]] if name in records else []
    if method in ("DELETE", "PUT"):
        rid = env["PATH_INFO"].split("/")[-1]
        old = next(r for r in records.values() if r["id"] == rid)
        del records[old["name"]]
    if method != "DELETE":
        row = json.loads(env["wsgi.input"].read(int(env["CONTENT_LENGTH"])))
        assert row["name"].endswith(".senn.test") and row["ttl"] == 60
        assert row["type"] in ("A", "TXT") and not row.get("proxied")
        assert row["name"] not in records
        records[row["name"]] = dict(row, id=secrets.token_hex(16))
    record()
    return {}


def b64(value):
    return base64.urlsafe_b64encode(value).decode().rstrip("=")


account = None
nonces = set()
order = {}


def acme(env, path, headers):
    global account, order
    nonce = secrets.token_bytes(18)
    nonces.add(nonce)
    headers.append(("Replay-Nonce", b64(nonce)))
    if path == "/dir":
        return 200, dict(newNonce=url+"/nonce", newAccount=url+"/account", newOrder=url+"/new")
    if path == "/nonce":
        return 200, {}
    body = JWS.json_loads(env["wsgi.input"].read(int(env["CONTENT_LENGTH"])))
    header = body.signature.combined
    assert header.nonce in nonces and header.url == url + path
    nonces.remove(header.nonce)
    assert body.verify(header.jwk or account)
    if path == "/account":
        status = 200 if account else 201
        account = header.jwk
        headers.append(("Location", url+"/acct"))
        return status, {"status": "valid"}
    assert header.kid == url + "/acct"
    if path == "/new":
        identifiers = json.loads(body.payload)["identifiers"]
        assert len(identifiers) == 1 and identifiers[0]["type"] == "dns"
        headers.append(("Location", url+"/order"))
        order = dict(identifiers=identifiers, status="pending", authorizations=[url+"/auth"], finalize=url+"/end")
        stats["orders"] += 1
        return 201, order
    if path == "/order":
        return 200, order
    ident = order["identifiers"][0]
    token = b64(sha256(str(stats["orders"]).encode()).digest())
    challenge = dict(type="dns-01", url=url+"/challenge", token=token)
    if path == "/auth":
        status = "pending" if order["status"] == "pending" else "valid"
        return 200, dict(identifier=ident, status=status, challenges=[dict(challenge, status=status)])
    if path == "/challenge":
        expected = b64(sha256((token + "." + b64(account.thumbprint())).encode()).digest())
        rrset = resolver.resolve("_acme-challenge." + ident["value"] + ".", "TXT", lifetime=2)
        assert rrset[0].strings == (expected.encode(),)
        stats["validated"] += 1
        order["status"] = "ready"
        headers.append(("Link", "<"+url+'/auth>;rel="up"'))
        return 200, dict(challenge, status="valid")
    if path == "/end":
        assert order["status"] == "ready"
        csr = x509.load_der_x509_csr(base64.urlsafe_b64decode(json.loads(body.payload)["csr"] + "==="))
        assert csr.is_signature_valid and identity(csr.public_key(), suffix) == ident["value"]
        now = dt.datetime.now(dt.timezone.utc)
        life = int((root / "life").read_text()) if (root / "life").exists() else 3600
        cert = (x509.CertificateBuilder().subject_name(csr.subject).issuer_name(ca.subject)
                .public_key(csr.public_key()).serial_number(x509.random_serial_number())
                .not_valid_before(now - dt.timedelta(seconds=2)).not_valid_after(now + dt.timedelta(seconds=life))
                .add_extension(x509.SubjectAlternativeName([x509.DNSName(ident["value"])]), False)
                .add_extension(x509.BasicConstraints(False, None), True)
                .add_extension(x509.ExtendedKeyUsage([x509.ExtendedKeyUsageOID.SERVER_AUTH]), False)
                .sign(key, hashes.SHA256()))
        (root / "issued.pem").write_bytes(cert.public_bytes(serialization.Encoding.PEM))
        order.update(status="valid", certificate=url+"/cert")
        stats["issued"] += 1
        record()
        return 200, order
    assert path == "/cert"
    return 200, (root / "issued.pem").read_bytes()


def application(env, start):
    path = env["PATH_INFO"]
    headers = []
    if path == "/v1/lease":
        if not (root / "offline").exists():
            stats["leases"] += 1
            env["HTTP_X_SENN_SOURCE"] = env["REMOTE_ADDR"]
            return broker(env, start)
        status, result = 503, {}
    elif path.startswith("/records"):
        if (root / "provider-down").exists():
            start("503 offline", [("Content-Type", "application/json")])
            return [b"{}"]
        status, result = 200, dict(success=True, result=provider(env))
    else:
        status, result = acme(env, path, headers)
    pem = isinstance(result, bytes)
    start(f"{status} lab", headers + [("Content-Type", "application/pem-certificate-chain" if pem else "application/json")])
    return [result if pem else json.dumps(result).encode()]


class Quiet(WSGIRequestHandler):
    def log_message(self, *args):
        pass


class ThreadServer(ThreadingMixIn, WSGIServer):
    daemon_threads = True


def recovery_checks():
    host = "f"*32 + "." + suffix
    addr = "10.0.42.1"
    stamp = int(time.time() * 1000)
    with broker.db:
        broker.db.execute("INSERT INTO devices(host,stamp,address,lease,renew,chain) VALUES(?,?,?,?,?,?)",
                          (host, stamp-5000, addr, time.time()+60, time.time()+60, "cached"))
    assert not records
    assert broker.lease("local", host, addr, stamp, None)[0] == 200
    assert records[host]["content"] == addr
    assert broker.lease("local", host, addr, stamp, None)[0] == 409
    with broker.db:
        broker.db.execute("UPDATE devices SET checked=0,next_write=0 WHERE host=?", (host,))
    remaining = broker.db.execute("SELECT lease FROM devices WHERE host=?", (host,)).fetchone()[0]
    (root / "provider-down").touch()
    try:
        broker.lease("local", host, addr, stamp+2000, None)
        raise AssertionError("injected provider failure not observed")
    except requests.HTTPError as error:
        assert error.response.status_code == 503
    finally:
        (root / "provider-down").unlink()
    broker.sweep()
    assert tuple(broker.db.execute("SELECT lease,address FROM devices WHERE host=?", (host,)).fetchone()) == (remaining, addr)
    assert records[host]["content"] == addr
    challenge = "_acme-challenge." + host
    records[challenge] = dict(name=challenge, type="TXT", comment="not managed")
    with broker.db:
        broker.db.execute("UPDATE devices SET lease=1,txt=1 WHERE host=?", (host,))
    broker.sweep()
    assert host not in records and challenge in records
    del records[challenge]
    broker.sweep()
    before = stats["providerCalls"]
    assert broker.lease("local", host, "", stamp+2001, None)[0] == 200
    assert before == stats["providerCalls"]
    stats["recovery"] = dict(replayedStampDenied=True, addressRestored=True, providerFailurePreservesLease=True,
                             unmanagedTxtKept=True, expiredAddressRemoved=True, releaseIdempotent=True)
    record()


udp = DNSServer(LocalDNS(), address="127.0.0.1", port=0, logger=DNSLogger(log="-recv,-send,-request,-reply,-truncated,-error"))
udp.start_thread()
resolver = dns.resolver.Resolver(configure=False)
resolver.nameservers = ["127.0.0.1"]
resolver.port = udp.server.server_address[1]
http = make_server("127.0.0.1", 0, application, server_class=ThreadServer, handler_class=Quiet)
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain(root / "fullchain.pem", root / "key.pem")
http.socket = ctx.wrap_socket(http.socket, server_side=True)
url = "https://127.0.0.1:" + str(http.server_port)
api = Cloudflare("0"*32, "lab", suffix)
api.base = url+"/records"
broker = Broker(root, suffix, Issuer(url+"/dir", "lab@senn.test", root, api, resolver))
(root / "address").write_text("192.168.42.20")
(root / "profile-id").write_text("first")
(root / "ports.json").write_text(json.dumps(dict(port=http.server_port, dns=resolver.port)))
threading.Thread(target=http.serve_forever, daemon=True).start()
recovery_checks()
print("ready", flush=True)
sys.stdin.readline()
http.shutdown()
udp.stop()
