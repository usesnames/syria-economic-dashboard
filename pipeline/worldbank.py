"""World Bank WDI → data/worldbank.json.

Snapshotting the API weekly (instead of calling it from the browser) makes the
dashboard faster, keeps it working when the API is slow or down, and lets us
record the exact WDI release each figure comes from.
"""

from __future__ import annotations

import json
import logging

from .common import DATA_DIR, http_session, write_json

log = logging.getLogger("pipeline.worldbank")

API = "https://api.worldbank.org/v2"
DATA360 = "https://data360api.worldbank.org/data360"
COUNTRY = "SYR"
FIRST_YEAR = 2000
OUTPUT = "worldbank.json"

# code → short label used in the UI (the official name/definition are fetched too)
INDICATORS = {
    # economy
    "NY.GDP.MKTP.KD": "GDP, constant 2015 US$",
    "NY.GDP.MKTP.CD": "GDP, current US$",
    "NY.GDP.MKTP.KD.ZG": "GDP growth",
    "NY.GDP.PCAP.KD": "GDP per capita, constant 2015 US$",
    "NY.GNP.PCAP.CD": "GNI per capita, Atlas method",
    "NE.EXP.GNFS.ZS": "Exports, % of GDP",
    "NE.IMP.GNFS.ZS": "Imports, % of GDP",
    "DT.DOD.DECT.CD": "External debt stocks",
    "DT.ODA.ALLD.CD": "Net official development assistance received",
    # people
    "SP.POP.TOTL": "Population",
    "SP.POP.GROW": "Population growth",
    "SM.POP.NETM": "Net migration",
    "SP.DYN.LE00.IN": "Life expectancy at birth",
    "SH.DYN.MORT": "Under-5 mortality rate",
    "SH.IMM.MEAS": "Measles immunization",
    "SN.ITK.DEFC.ZS": "Prevalence of undernourishment",
    "VC.BTL.DETH": "Battle-related deaths",
}


def fetch_values(session, code: str) -> list[list]:
    """Annual values from Data360 (fast, reliable); WDI v2 API as fallback."""
    try:
        r = session.get(f"{DATA360}/data", timeout=40, params={
            "DATABASE_ID": "WB_WDI", "INDICATOR": "WB_WDI_" + code.replace(".", "_"), "REF_AREA": COUNTRY})
        r.raise_for_status()
        obs = {int(d["TIME_PERIOD"]): float(d["OBS_VALUE"]) for d in r.json().get("value", [])
               if all(d.get(k, "_T") == "_T" for k in ("SEX", "AGE", "URBANISATION"))
               and d.get("OBS_VALUE") not in (None, "")}
        if not obs:
            raise ValueError("no observations")
    except Exception as e:  # noqa: BLE001
        log.info("  … %s: Data360 failed (%s), trying WDI API", code, e)
        r = session.get(f"{API}/country/{COUNTRY}/indicator/{code}", timeout=60,
                        params={"format": "json", "per_page": 200, "date": f"{FIRST_YEAR}:2100"})
        r.raise_for_status()
        obs = {int(d["date"]): d["value"] for d in r.json()[1] or [] if d["value"] is not None}
        if not obs:
            raise ValueError("no observations from either API")
    return [[y, round(v, 4)] for y, v in sorted(obs.items()) if y >= FIRST_YEAR]


def fetch_meta(session, code: str, prev: dict) -> dict:
    """Official name and definition (WDI API); keeps the previous ones if it is down."""
    try:
        r = session.get(f"{API}/indicator/{code}", params={"format": "json"}, timeout=20)
        r.raise_for_status()
        info = r.json()[1][0]
        return {"name": info["name"], "definition": (info.get("sourceNote") or "").strip(),
                "source": (info.get("sourceOrganization") or "").strip()}
    except Exception:  # noqa: BLE001
        return {k: prev[k] for k in ("name", "definition", "source") if k in prev} or {"name": INDICATORS[code]}


def run() -> bool:
    s = http_session(retries=2)
    prev = _previous()
    out = {}
    for code, label in INDICATORS.items():
        try:
            series = fetch_values(s, code)
        except Exception as e:  # noqa: BLE001
            log.warning("  ⚠ %s: %s — keeping previous snapshot", code, e)
            if code in prev:
                out[code] = prev[code]
            continue
        out[code] = {"label": label, **fetch_meta(s, code, prev.get(code, {})), "series": series}
        log.info("  %-20s %s", code, f"{series[0][0]}–{series[-1][0]}" if series else "no data")
    if not out:
        raise RuntimeError("World Bank data unavailable")
    return write_json(OUTPUT, {
        "source": "World Bank, World Development Indicators",
        "source_url": f"https://data.worldbank.org/country/{COUNTRY}",
        "country": COUNTRY,
        "indicators": out,
    })


def _previous() -> dict:
    p = DATA_DIR / OUTPUT
    return json.loads(p.read_text())["indicators"] if p.exists() else {}
