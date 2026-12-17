"""Cloudflare DNS-only records and an ACME v2 account. No device private keys."""
import logging
import re
import threading
import time

import dns.resolver
import josepy
import requests
from acme import challenges, client, errors, messages
from cryptography.hazmat.primitives.asymmetric import rsa

LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
MARK = "SENN remote v1"


class Cloudflare:
    def __init__(self, zone_id, token, suffix):
        if not re.fullmatch("[a-f0-9]{32}", zone_id) or not token:
            raise ValueError("check zone credentials")
        self.base = "https://api.cloudflare.com/client/v4/zones/" + zone_id + "/dns_records"
        self.headers = {"Authorization": "Bearer " + token}
        self.pattern = re.compile(r"[0-9a-f]{32}\." + re.escape(suffix))

    def call(self, method, path="", **kwargs):
        response = requests.request(method, self.base + path, headers=self.headers,
                                    timeout=8, allow_redirects=False, **kwargs)
        response.raise_for_status()
        data = response.json()
        if data.get("success") is not True:
            raise RuntimeError("provider rejected request")
        return data["result"]

    def set(self, host, kind, value):
        if not self.pattern.fullmatch(host) or kind not in ("A", "TXT"):
            raise ValueError("record out of scope")
        name = host if kind == "A" else "_acme-challenge." + host
        rows = self.call("GET", params={"name": name, "per_page": 5})
        path = ""
        if rows:
            row = rows[0]
            if (len(rows) != 1 or row["name"] != name or row["type"] != kind
                    or row.get("comment") != MARK or not re.fullmatch("[0-9a-f]{32}", row["id"])):
                raise RuntimeError("unmanaged record")
            path = "/" + row["id"]
            if value is None:
                self.call("DELETE", path)
                return
            if row["content"].strip('"') == value and not row.get("proxied"):
                return
        if value is not None:
            record = dict(type=kind, name=name, content=value, ttl=60, comment=MARK)
            if kind == "A":
                record["proxied"] = False
            else:
                record["content"] = '"' + value + '"'
            self.call("PUT" if path else "POST", path, json=record)


class Issuer:
    def __init__(self, directory, email, storage, provider, resolver):
        self.directory, self.email = directory, email
        self.storage, self.dns, self.resolver = storage, provider, resolver
        self.account_lock = threading.Lock()

    def connect(self):
        with self.account_lock:
            path = self.storage / "account.json"
            if not path.exists():
                key = josepy.JWKRSA(key=rsa.generate_private_key(public_exponent=65537, key_size=3072))
                temp = path.with_suffix(".tmp")
                temp.write_text(key.json_dumps())
                temp.replace(path)
            key = josepy.JWKRSA.json_loads(path.read_text())
            net = client.ClientNetwork(key, timeout=10)
            api = client.ClientV2(client.ClientV2.get_directory(self.directory, net), net)
            try:
                api.new_account(messages.NewRegistration.from_data(
                    email=self.email, terms_of_service_agreed=True))
            except errors.ConflictError as conflict:
                net.account = messages.RegistrationResource(uri=conflict.location)
            return api

    def wait_txt(self, name, value):
        deadline = time.monotonic() + 100
        while time.monotonic() < deadline:
            try:
                answers = self.resolver.resolve(name + ".", "TXT", lifetime=4)
                if any(b"".join(rr.strings) == value.encode() for rr in answers):
                    return
            except dns.exception.DNSException:
                pass  # Propagation, including negative caches, can take several queries.
            time.sleep(3)
        raise TimeoutError("TXT propagation")

    def issue(self, host, pem):
        api = self.connect()
        order = api.new_order(pem)
        if len(order.authorizations) != 1:
            raise ValueError("unexpected authorization count")
        auth = order.authorizations[0].body
        if auth.identifier.value != host or auth.wildcard:
            raise ValueError("unexpected authorization")
        try:
            if auth.status != messages.STATUS_VALID:
                challenge = next(c for c in auth.challenges if isinstance(c.chall, challenges.DNS01))
                response, value = challenge.response_and_validation(api.net.key)
                self.dns.set(host, "TXT", value)
                self.wait_txt("_acme-challenge." + host, value)
                api.answer_challenge(challenge, response)
            return api.poll_and_finalize(order).fullchain_pem
        finally:
            try:
                self.dns.set(host, "TXT", None)
            except Exception as exc:
                logging.error("TXT cleanup pending: %s", type(exc).__name__)
