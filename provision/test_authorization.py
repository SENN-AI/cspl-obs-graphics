"""Local contract checks with real P-256 signatures. No DNS or network access."""
import base64
import json
import sqlite3
import time
import unittest
from tempfile import TemporaryDirectory
from pathlib import Path
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec

from broker import Broker, authorize, identity

SUFFIX = "senn.test"


def signed(key, address="192.168.0.2", names=None, skew=0):
    host = identity(key.public_key(), SUFFIX)
    request = (x509.CertificateSigningRequestBuilder()
               .subject_name(x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, host)]))
               .add_extension(x509.SubjectAlternativeName([x509.DNSName(n) for n in names or [host]]), False)
               .sign(key, hashes.SHA256()))
    der = request.public_bytes(serialization.Encoding.DER)
    csr = base64.b64encode(der).decode()
    stamp = int(time.time() * 1000) + skew
    data = f"SENN-lease-v1\n{stamp}\n{address}\n{csr}".encode()
    signature = base64.b64encode(key.sign(data, ec.ECDSA(hashes.SHA256()))).decode()
    return dict(address=address, stamp=stamp, csr=csr, signature=signature)


class Requests(unittest.TestCase):
    def test_upgrade_preserves_old_lease(self):
        with TemporaryDirectory() as root:
            db = sqlite3.connect(Path(root) / "leases.db")
            db.executescript("""
                CREATE TABLE devices (host TEXT PRIMARY KEY, stamp INTEGER, lease REAL DEFAULT 0,
                    address TEXT, chain TEXT, renew REAL DEFAULT 0, retry REAL DEFAULT 0, txt INTEGER DEFAULT 0);
                INSERT INTO devices VALUES('host',123,456,'10.2.3.4','certificate',7,8,1);
            """)
            db.close()
            for _ in range(2):
                db = Broker(Path(root), SUFFIX, None).db
                self.assertEqual(tuple(db.execute("SELECT * FROM devices").fetchone()),
                                 ("host", 123, 456, "10.2.3.4", "certificate", 7, 8, 1, 0, 0))
                db.close()

    def test_budget_survives_restart(self):
        now = time.time()
        with TemporaryDirectory() as root:
            broker = Broker(Path(root), SUFFIX, None)
            with broker.db:
                for i in range(3):
                    self.assertTrue(broker.reserve(str(i), "same", "new", now))
                self.assertFalse(broker.reserve("fourth", "same", "new", now))
                for i in range(28):
                    self.assertTrue(broker.reserve(str(i), "same", "first", now))
                self.assertFalse(broker.reserve("next", "same", "first", now))
            broker.db.close()
            broker = Broker(Path(root), SUFFIX, None)
            with broker.db:
                for i in range(12):
                    self.assertTrue(broker.reserve(str(i), "same", "renew", now))
                self.assertFalse(broker.reserve("other", "same", "renew", now))
                self.assertTrue(broker.reserve("other", "same", "new", now + 604801))
            broker.db.close()

    def test_contract(self):
        a, b = [ec.generate_private_key(ec.SECP256R1()) for _ in range(2)]
        first = signed(a)
        second = signed(b)
        host, _, _, pem = authorize(json.dumps(first), SUFFIX, time.time())
        self.assertNotIn(b"PRIVATE", pem)
        self.assertNotEqual(host, authorize(json.dumps(second), SUFFIX, time.time())[0])
        self.assertEqual(authorize(json.dumps(signed(a, "")), SUFFIX, time.time())[0], host)
        for invalid in [
            dict(first, address="192.168.0.3"), dict(first, signature=second["signature"]),
            dict(first, host="stolen"), dict(first, type="TXT"), signed(b, names=[host]),
            signed(a, names=[host, "*.senn.test"]), signed(a, skew=-200000),
            *[signed(a, ip) for ip in ("127.0.0.1", "169.254.169.254", "8.8.8.8", "100.64.0.1", "::1")],
        ]:
            with self.assertRaises(Exception):
                authorize(json.dumps(invalid), SUFFIX, time.time())


if __name__ == "__main__":
    unittest.main()
