#!/usr/bin/env python3
"""Weer per reisdag ophalen bij Open-Meteo (historisch archief) en in data.js zetten.

Draai dit alleen lokaal/in de werkomgeving, nooit in de browser: zo gaan je reislocaties
één keer naar Open-Meteo en daarna nooit meer. Werkwijze:
  TRAVEL_PW=... python3 tools/travelcrypt.py decrypt
  python3 tools/weather.py            (vult of ververst `const WEATHER = {...};` in data.js)
  TRAVEL_PW=... python3 tools/travelcrypt.py encrypt
Opties: --dry  alleen tellen, niets ophalen.
WEATHER["<begin>|<eind>"] = [[dag, weercode, max°C, min°C, neerslag mm, plaats], ...]
"""
import json, re, sys, time, urllib.request, urllib.parse
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
JS = ROOT / "data.js"
API = "https://archive-api.open-meteo.com/v1/archive"

def load():
    text = JS.read_text(encoding="utf-8")
    get = lambda name: json.loads(re.search(r"^const %s = (.*?);\s*$" % name, text, re.M | re.S).group(1))
    return text, get("DATA"), get("TRIPS")

def day_locations(DATA, t):
    """Per dag de plaats met de meeste foto's (alleen hoofdlanden van de reis)."""
    s, e, n, cc, idx = t
    main = [c for c, k in cc if k >= max(10, n * .1)][:3] or [cc[0][0]]
    d0, d1 = date.fromisoformat(s), date.fromisoformat(e)
    per = {}
    for i in idx:
        p = DATA["pts"][i]
        if p[9] not in main: continue
        for d in {p[7], p[8]}:
            if d and s <= d <= e:
                name = DATA["places"][p[12]] or ""
                per.setdefault(d, {}).setdefault(name, [0, 0, 0])
                a = per[d][name]; a[0] += p[0] * p[2]; a[1] += p[1] * p[2]; a[2] += p[2]
    out, last = [], None
    d = d0
    while d <= d1:
        k = d.isoformat()
        if k in per:
            name, (la, lo, w) = max(per[k].items(), key=lambda x: x[1][2])
            last = (round(la / w, 2), round(lo / w, 2), name.replace("bij ", ""))
        if last: out.append((k, *last))
        d += timedelta(days=1)
    # dagen vóór de eerste foto krijgen de eerste plek
    if out and out[0][0] != s:
        first = out[0]; d = d0; pre = []
        while d.isoformat() < first[0]: pre.append((d.isoformat(), *first[1:])); d += timedelta(days=1)
        out = pre + out
    return out

def fetch(locs, s, e):
    uniq = sorted({(la, lo) for _, la, lo, _ in locs})
    q = {"latitude": ",".join(str(a) for a, _ in uniq), "longitude": ",".join(str(b) for _, b in uniq),
         "start_date": s, "end_date": e, "timezone": "auto",
         "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum"}
    with urllib.request.urlopen(API + "?" + urllib.parse.urlencode(q), timeout=60) as r:
        res = json.load(r)
    if isinstance(res, dict): res = [res]
    if isinstance(res, list) and res and res[0].get("error"): raise RuntimeError(res[0].get("reason"))
    by = {}
    for (la, lo), r in zip(uniq, res):
        dl = r["daily"]
        for i, day in enumerate(dl["time"]):
            by[(la, lo, day)] = (dl["weather_code"][i], dl["temperature_2m_max"][i], dl["temperature_2m_min"][i], dl["precipitation_sum"][i])
    return by

def main():
    dry = "--dry" in sys.argv
    text, DATA, TRIPS = load()
    m = re.search(r"^const WEATHER = (.*?);\s*$", text, re.M | re.S)
    W = json.loads(m.group(1)) if m else {}
    today = date.today().isoformat()
    todo = [t for t in TRIPS if t[2] >= 20 and t[1] < today and f"{t[0]}|{t[1]}" not in W]
    print(f"{len(todo)} reizen zonder weer (van {len(TRIPS)})")
    if dry: return
    for t in todo:
        locs = day_locations(DATA, t)
        if not locs: continue
        try: by = fetch(locs, t[0], t[1])
        except Exception as ex: print("gestopt:", ex); break
        rows = []
        for day, la, lo, name in locs:
            v = by.get((la, lo, day))
            if v and v[1] is not None: rows.append([day, v[0], round(v[1], 1), round(v[2], 1), round(v[3] or 0, 1), name])
        W[f"{t[0]}|{t[1]}"] = rows
        print(t[0], t[1], len(rows), "dagen")
        time.sleep(0.4)
    line = "const WEATHER = " + json.dumps(W, ensure_ascii=False, separators=(",", ":")) + ";"
    text = text[:m.start()] + line + text[m.end():] if m else text.rstrip("\n") + "\n" + line + "\n"
    JS.write_text(text, encoding="utf-8")
    print(f"weer voor {len(W)} reizen opgeslagen")

if __name__ == "__main__":
    main()
