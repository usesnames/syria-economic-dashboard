"""UNHCR → data/unhcr.json.

Two official UNHCR sources:
  - Refugee Data Finder API (api.unhcr.org/population/v1): annual statistics for
    refugees from Syria in *every* host country, returns, resettlement, IDPs and
    demographics. Replaces the old Operational Data Portal widgets, whose
    resettlement and returns series stopped in late 2024.
  - Operational Data Portal, Syria country page (data.unhcr.org): returns
    recorded since the change of government in December 2024, by governorate.
"""

from __future__ import annotations

import logging
from datetime import date

from .common import http_session, write_json

log = logging.getLogger("pipeline.unhcr")

RDF = "https://api.unhcr.org/population/v1"
ODP = "https://data.unhcr.org/population"
FIRST_YEAR = 2010
OUTPUT = "unhcr.json"
TOP_HOSTS = 10
# ODP Syria country page widgets (geo 112 = Syria)
RETURNEES = {"widget_id": 691483, "geo_id": 112, "population_group": 5690}   # refugee returnees since Dec 2024
IDP_RETURNEES = {"widget_id": 691486, "geo_id": 112, "population_group": 5504}
BY_GOVERNORATE = {"widget_id": 691482, "geo_id": 112, "population_group": 5690,
                  "forcesublocation": 0, "fromDate": "1900-01-01"}


def _int(v) -> int:
    """The API sends 0 as 0, "0" or "-"."""
    try:
        return int(v)
    except (TypeError, ValueError):
        return 0


def _items(s, path: str, **params) -> list[dict]:
    r = s.get(f"{RDF}/{path}/", params={"coo": "SYR", "limit": 500, **params}, timeout=60)
    r.raise_for_status()
    return r.json()["items"]


def _odp(s, path: str, params: dict):
    r = s.get(f"{ODP}/{path}", params=params, timeout=60)
    r.raise_for_status()
    return r.json()["data"]


def run() -> bool:
    s = http_session()
    this_year = date.today().year

    pop = {r["year"]: r for r in _items(s, "population", yearFrom=FIRST_YEAR, yearTo=this_year)}
    sol = {r["year"]: r for r in _items(s, "solutions", yearFrom=FIRST_YEAR, yearTo=this_year)}
    years = sorted(pop)
    # The current year is a mid-year (partial) figure; flag it rather than hide it.
    complete = [y for y in years if y < this_year]
    latest = complete[-1]

    hosts = _items(s, "population", coa_all="true", year=latest)
    hosts = sorted(({"country": h["coa_name"], "iso3": h["coa_iso"],
                     "refugees": _int(h["refugees"]) + _int(h["asylum_seekers"])} for h in hosts),
                   key=lambda h: -h["refugees"])
    top, rest = hosts[:TOP_HOSTS], hosts[TOP_HOSTS:]
    top.append({"country": f"Other ({len(rest)} countries)", "iso3": None, "refugees": sum(h["refugees"] for h in rest)})

    demo = _items(s, "demographics", year=latest)[0]
    bands = ["0_4", "5_11", "12_17", "18_59", "60"]

    data = {
        "source": "UNHCR Refugee Data Finder; UNHCR Operational Data Portal (Syria)",
        "source_url": "https://www.unhcr.org/refugee-statistics/",
        "latest_year": latest,
        "provisional_year": this_year if this_year in years else None,
        "annual": {
            "years": years,
            "refugees": [_int(pop[y]["refugees"]) for y in years],
            "asylum_seekers": [_int(pop[y]["asylum_seekers"]) for y in years],
            "idps": [_int(pop[y]["idps"]) for y in years],
            "returned_refugees": [_int(sol.get(y, {}).get("returned_refugees")) for y in years],
            "returned_idps": [_int(sol.get(y, {}).get("returned_idps")) for y in years],
            "resettlement": [_int(sol.get(y, {}).get("resettlement")) for y in years],
        },
        "hosts": {"year": latest, "countries": top,
                  "total": sum(h["refugees"] for h in hosts)},
        "demographics": {
            "year": latest,
            "age_bands": ["0–4", "5–11", "12–17", "18–59", "60+"],
            "female": [_int(demo[f"f_{b}"]) for b in bands],
            "male": [_int(demo[f"m_{b}"]) for b in bands],
            "unknown_age": _int(demo.get("f_other")) + _int(demo.get("m_other")),
        },
    }

    # Returns since December 2024 (ODP). Optional: keep going if the portal is down.
    try:
        ret = _odp(s, "", RETURNEES)[0]
        idp = _odp(s, "", IDP_RETURNEES)[0]
        ts = _odp(s, "get/timeseries", {**RETURNEES, "frequency": "month", "fromDate": "2024-12-01"})
        gov = _odp(s, "get/sublocation", BY_GOVERNORATE)
        data["returns_since_2024"] = {
            "since": "2024-12-08",
            "as_of": ret["date"],
            "refugee_returnees": _int(ret["individuals"]),
            "idp_returnees": _int(idp["individuals"]),
            "idp_as_of": idp["date"],
            "cumulative": [[f"{t['year']}-{int(t['month']):02d}-01", _int(t["individuals"])]
                           for t in sorted(ts["timeseries"] if isinstance(ts, dict) else ts,
                                           key=lambda t: (t["year"], int(t["month"])))],
            "by_governorate": sorted(([g["geomaster_name"], _int(g["individuals"])] for g in gov),
                                     key=lambda g: -g[1]),
        }
    except Exception as e:  # noqa: BLE001
        log.warning("  ⚠ ODP returns unavailable: %s", e)

    log.info("  annual %d–%d (latest complete %d), %d host countries",
             years[0], years[-1], latest, len(hosts))
    return write_json(OUTPUT, data)
