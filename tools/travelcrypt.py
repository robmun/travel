#!/usr/bin/env python3
"""Versleuteling voor Travelmap Robert.

De leesbare data (data.js) wordt NOOIT gecommit. Op GitHub staan alleen:
  data.enc    gzip(data.js), versleuteld met AES-256-GCM met de datasleutel (DK)
  keys.json   DK, versleuteld met een sleutel afgeleid van de wachtwoordzin (PBKDF2-SHA256)
Deellinks staan in een aparte repo (robmun/travel-shares) en bevatten altijd een eigen
versleutelde kopie van (een deel van) de data, nooit de DK. Zie CLAUDE.md.

Gebruik (huidige wachtwoordzin via omgevingsvariabele TRAVEL_PW):
  travelcrypt.py init                nieuwe DK + keys.json + data.enc maken uit data.js
  travelcrypt.py encrypt             data.js opnieuw versleutelen (zelfde DK)
  travelcrypt.py decrypt             data.enc -> data.js (om data bij te werken)
  travelcrypt.py passwd NIEUW        alleen de wachtwoordzin wijzigen (zelfde DK)
  travelcrypt.py rotate NIEUW        nieuwe DK + nieuwe wachtwoordzin; alles opnieuw versleuteld
"""
import base64, gzip, json, os, secrets, sys
from pathlib import Path
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives import hashes

ROOT = Path(__file__).resolve().parent.parent
ITER = 600_000

b64 = lambda b: base64.urlsafe_b64encode(b).decode().rstrip("=")
unb64 = lambda s: base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))

def kdf(pw, salt, it):
    return PBKDF2HMAC(hashes.SHA256(), 32, salt, it).derive(pw.encode())

def wrap(key, dk):
    iv = secrets.token_bytes(12)
    return {"iv": b64(iv), "wrapped": b64(AESGCM(key).encrypt(iv, dk, None))}

def unwrap(key, w):
    return AESGCM(key).decrypt(unb64(w["iv"]), unb64(w["wrapped"]), None)

def password():
    pw = os.environ.get("TRAVEL_PW")
    if not pw: sys.exit("Zet de wachtwoordzin in TRAVEL_PW")
    return pw

def write_keys(pw, dk):
    if len(pw) < 12: sys.exit("Kies een wachtwoordzin van minstens 12 tekens")
    salt = secrets.token_bytes(16)
    k = {"v": 1, "salt": b64(salt), "iter": ITER, **wrap(kdf(pw, salt, ITER), dk)}
    (ROOT / "keys.json").write_text(json.dumps(k, indent=1) + "\n")

def get_dk(pw):
    k = json.loads((ROOT / "keys.json").read_text())
    try: return unwrap(kdf(pw, unb64(k["salt"]), k["iter"]), k)
    except Exception: sys.exit("Wachtwoordzin klopt niet")

def read_data(dk):
    raw = (ROOT / "data.enc").read_bytes()
    return gzip.decompress(AESGCM(dk).decrypt(raw[:12], raw[12:], None))

def write_data(dk, plain):
    iv = secrets.token_bytes(12)
    (ROOT / "data.enc").write_bytes(iv + AESGCM(dk).encrypt(iv, gzip.compress(plain, 9, mtime=0), None))

def main(a):
    cmd = a[0] if a else ""
    if cmd == "init":
        dk = secrets.token_bytes(32); write_keys(password(), dk); write_data(dk, (ROOT / "data.js").read_bytes())
    elif cmd == "encrypt":
        write_data(get_dk(password()), (ROOT / "data.js").read_bytes())
    elif cmd == "decrypt":
        (ROOT / "data.js").write_bytes(read_data(get_dk(password())))
    elif cmd == "passwd":
        write_keys(a[1], get_dk(password()))
    elif cmd == "rotate":
        plain = read_data(get_dk(password()))
        dk = secrets.token_bytes(32)
        write_keys(a[1], dk); write_data(dk, plain)
        print("Nieuwe datasleutel en wachtwoordzin ingesteld. Opgeslagen sleutels op apparaten werken niet meer.")
    else:
        sys.exit(__doc__)

if __name__ == "__main__":
    main(sys.argv[1:])
