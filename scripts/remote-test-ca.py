"""Create a throwaway loopback CA and a fresh Firefox profile. Never write system trust."""
import ctypes as c
import os
from pathlib import Path
import subprocess
import sys

folder = Path(sys.argv[1]).resolve()
folder.mkdir()
profile = folder / "profile"
profile.mkdir()
openssl = os.getenv("OPENSSL", "C:/Program Files/Git/usr/bin/openssl.exe")


def run(*args):
    subprocess.run([openssl, *args], cwd=folder, check=True)


(folder / "host.txt").write_text("127.0.0.1", encoding="ascii")
(folder / "extensions").write_text(
    "subjectAltName=IP:127.0.0.1\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n", encoding="ascii")
key = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes"]
run("req", "-new", "-x509", *key, "-days", "1", "-subj", "/CN=SENN isolated test",
    "-addext", "keyUsage=critical,keyCertSign,cRLSign",
    "-addext", "basicConstraints=critical,CA:TRUE", "-keyout", "root.key", "-out", "ca.pem")
run("req", "-new", *key, "-subj", "/CN=127.0.0.1", "-keyout", "key.pem", "-out", "request")
run("x509", "-req", "-in", "request", "-CA", "ca.pem", "-CAkey", "root.key", "-days", "1",
    "-extfile", "extensions", "-out", "fullchain.pem")
run("x509", "-in", "ca.pem", "-outform", "DER", "-out", "root.der")

binary = Path(sys.argv[2]).resolve()
with os.add_dll_directory(str(binary.parent)):
    nss = c.CDLL(str(binary.parent / "nss3.dll"))


def invoke(name, result, *args):
    fn = getattr(nss, name)
    fn.restype = result
    value = fn(*args)
    if (result == c.c_void_p and not value) or (result == c.c_int and value != 0):
        raise RuntimeError(name)
    return result(value) if result else None


der = (folder / "root.der").read_bytes()
invoke("NSS_InitReadWrite", c.c_int, ("sql:" + str(profile)).encode())
slot = invoke("PK11_GetInternalKeySlot", c.c_void_p)
if nss.PK11_NeedUserInit(slot):
    invoke("PK11_InitPin", c.c_int, slot, None, b"")
db = invoke("CERT_GetDefaultCertDB", c.c_void_p)
cert = invoke("CERT_DecodeCertFromPackage", c.c_void_p, der, len(der))
invoke("PK11_ImportCert", c.c_int, slot, cert, 0, b"SENN-test", 0)
trust = (c.c_uint * 3)()
invoke("CERT_DecodeTrustString", c.c_int, trust, b"C,,")
invoke("CERT_ChangeCertTrust", c.c_int, db, cert, trust)
invoke("CERT_DestroyCertificate", None, cert)
invoke("PK11_FreeSlot", None, slot)
invoke("NSS_Shutdown", c.c_int)
