"""HDX HAPI (OCHA's Humanitarian API) → data/hapi.json.

One API, several humanitarian sources already standardised by OCHA:
  - conflict events and fatalities: ACLED, monthly by district
  - people in need: Humanitarian Needs Overview (HNO), by sector
  - appeal requirements and funding: OCHA Financial Tracking Service (FTS)
  - internally displaced people: IOM Displacement Tracking Matrix, monthly rounds
  - rainfall: CHIRPS estimates by governorate, with the long-term average

HAPI asks every client for an ``app_identifier`` (base64 of "app-name:email").
It is read from the HDX_HAPI_APP_IDENTIFIER environment variable (a repository
secret in CI) and never stored in the repository.
"""

from __future__ import annotations

import logging
import os
from collections import defaultdict
from datetime import date, datetime

from .common import http_session, write_json

log = logging.getLogger("pipeline.hapi")

API = "https://hapi.humdata.org/api/v2"
ENV = "HDX_HAPI_APP_IDENTIFIER"
OUTPUT = "hapi.json"
PAGE = 10_000
CONFLICT_FROM = "2017-01"


# ─────────────────────────────────────────────────────────────────────────
#  Fetching
# ─────────────────────────────────────────────────────────────────────────

def _fetch(session, path: str, **params) -> list[dict]:
    """All rows of a HAPI endpoint for Syria (follows limit/offset paging)."""
    rows, offset = [], 0
    while True:
        r = session.get(f"{API}/{path}", timeout=120, params={
            "location_code": "SYR", "output_format": "json", "limit": PAGE, "offset": offset, **params})
        r.raise_for_status()
        page = r.json()["data"]
        rows += page
        if len(page) < PAGE:
            log.info("  %s: %d rows", path, len(rows))
            return rows
        offset += PAGE


def _month(ts: str) -> str:
    return ts[:7] + "-01"


# ─────────────────────────────────────────────────────────────────────────
#  Conflict (ACLED)
# ─────────────────────────────────────────────────────────────────────────

def conflict(rows: list[dict], today: date) -> dict:
    """National monthly totals and the last 12 complete months by governorate.

    ACLED's "civilian targeting" events are a subset of "political violence", so
    political violence is the total; demonstrations are counted separately.
    The current month is dropped while it is still in progress.
    """
    nat: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    for r in rows:
        if r["admin_level"] != 2:
            continue
        end = datetime.fromisoformat(r["reference_period_end"]).date()
        if end >= today:
            continue  # partial month
        m, t = _month(r["reference_period_start"]), r["event_type"]
        nat[m][f"{t}_events"] += r["events"] or 0
        nat[m][f"{t}_fatalities"] += r["fatalities"] or 0
    months = sorted(m for m in nat if m >= CONFLICT_FROM)
    last12 = set(months[-12:])
    gov: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    for r in rows:
        if r["event_type"] == "political_violence" and _month(r["reference_period_start"]) in last12:
            g = gov[r["admin1_name"]]
            g[0] += r["events"] or 0
            g[1] += r["fatalities"] or 0
    col = lambda k: [nat[m][k] for m in months]  # noqa: E731
    return {
        "source": "ACLED, via HDX HAPI",
        "months": months,
        "violence_events": col("political_violence_events"),
        "violence_fatalities": col("political_violence_fatalities"),
        "civilian_events": col("civilian_targeting_events"),
        "civilian_fatalities": col("civilian_targeting_fatalities"),
        "demonstrations": col("demonstration_events"),
        "by_governorate": {
            "from": months[-12], "to": months[-1],
            "rows": sorted(([k, *v] for k, v in gov.items()), key=lambda x: -x[2]),
        },
    }


# ─────────────────────────────────────────────────────────────────────────
#  Humanitarian needs (HNO)
# ─────────────────────────────────────────────────────────────────────────

def needs(rows: list[dict]) -> dict:
    """People in need: intersectoral total per plan year, and by sector where published."""
    total, sectors = {}, defaultdict(list)
    for r in rows:
        if r["admin_level"] != 0 or r["population_status"] != "INN" or r["category"]:
            continue
        y = int(r["reference_period_start"][:4])
        if r["sector_code"] == "Intersectoral":
            total[y] = r["population"]
        else:
            sectors[y].append([r["sector_name"], r["population"]])
    sector_year = max(sectors) if sectors else None
    return {
        "source": "OCHA Humanitarian Needs Overview, via HDX HAPI",
        "years": sorted(total),
        "people_in_need": [total[y] for y in sorted(total)],
        "sectors_year": sector_year,
        "sectors": sorted(sectors.get(sector_year, []), key=lambda x: -x[1]),
    }


# ─────────────────────────────────────────────────────────────────────────
#  Funding (FTS)
# ─────────────────────────────────────────────────────────────────────────

def funding(rows: list[dict]) -> dict:
    """Requirements and funding of the Syria appeals (response plans and flash appeals), by year.

    Rows without an appeal code are funding outside any appeal; regional plans
    for other crises (e.g. the 2010 Iraqi refugee plan) are left out.
    """
    by_year: dict[int, list[float]] = defaultdict(lambda: [0.0, 0.0])
    appeals = []
    for r in sorted(rows, key=lambda r: r["reference_period_start"]):
        code = (r.get("appeal_code") or "").strip()
        if not code or "SYR" not in code:
            continue
        y = int(r["reference_period_start"][:4])
        if y < 2012:
            continue  # pre-war drought appeals
        req, fund = r["requirements_usd"] or 0, r["funding_usd"] or 0
        by_year[y][0] += req
        by_year[y][1] += fund
        appeals.append([y, code, r["appeal_name"], round(req), round(fund)])
    years = sorted(by_year)
    return {
        "source": "OCHA Financial Tracking Service, via HDX HAPI",
        "years": years,
        "requirements_usd": [round(by_year[y][0]) for y in years],
        "funding_usd": [round(by_year[y][1]) for y in years],
        "appeals": appeals,
    }


# ─────────────────────────────────────────────────────────────────────────
#  IDPs (IOM DTM)
# ─────────────────────────────────────────────────────────────────────────

def idps(rows: list[dict]) -> dict:
    """National total per monthly baseline round, and the latest round by governorate.

    IOM's separate emergency tracking for the 2025 As-Sweida displacement
    (assessment type ETT) is left out to avoid double counting.
    """
    base = [r for r in rows if r["assessment_type"] == "BA"]
    nat = sorted((r["reference_period_start"][:10], r["population"]) for r in base if r["admin_level"] == 0)
    latest = nat[-1][0]
    gov = sorted(([r["admin1_name"], r["population"]] for r in base
                  if r["admin_level"] == 1 and r["reference_period_start"][:10] == latest), key=lambda x: -x[1])
    return {
        "source": "IOM Displacement Tracking Matrix, via HDX HAPI",
        "dates": [d for d, _ in nat],
        "national": [v for _, v in nat],
        "latest": latest,
        "by_governorate": gov,
    }


# ─────────────────────────────────────────────────────────────────────────
#  Rainfall (CHIRPS)
# ─────────────────────────────────────────────────────────────────────────

def rainfall(rows: list[dict], today: date) -> dict:
    """National monthly rainfall and seasonal totals against the long-term average.

    Built from 10-day (dekad) estimates by governorate, averaged with the
    number of grid cells as weights; "final" values replace "preliminary" ones.
    Seasons run October–September; the current one is shown to date, compared
    with the long-term average for the same dekads.
    """
    best: dict[tuple, dict] = {}
    for r in rows:
        if r["aggregation_period"] != "dekad" or r["admin_level"] != 1:
            continue
        k = (r["admin1_code"], r["reference_period_start"][:10])
        if k not in best or r["version"] == "final":
            best[k] = r
    dek: dict[str, list[float]] = defaultdict(lambda: [0.0, 0.0, 0.0])  # rain·w, lta·w, w
    for (_, start), r in best.items():
        w = r["number_pixels"] or 0
        d = dek[start]
        d[0] += r["rainfall"] * w
        d[1] += r["rainfall_long_term_average"] * w
        d[2] += w
    dekads = sorted(d for d in dek if dek[d][2])
    complete_months = {d[:7] for d in dekads if d[8:] == "21"}  # last dekad of the month present
    mon: dict[str, list[float]] = defaultdict(lambda: [0.0, 0.0])
    sea: dict[int, list[float]] = defaultdict(lambda: [0.0, 0.0, 0])
    for d in dekads:
        rain, lta = dek[d][0] / dek[d][2], dek[d][1] / dek[d][2]
        if d[:7] in complete_months:
            mon[d[:7] + "-01"][0] += rain
            mon[d[:7] + "-01"][1] += lta
        y, m = int(d[:4]), int(d[5:7])
        s = y if m >= 10 else y - 1
        sea[s][0] += rain
        sea[s][1] += lta
        sea[s][2] += 1
    months = sorted(mon)
    first_full = min(s for s in sea if f"{s}-10-01" in dek)  # seasons with their October
    seasons = [{
        "season": f"{s}/{str(s + 1)[2:]}",
        "rain_mm": round(v[0], 1), "lta_mm": round(v[1], 1),
        "pct_of_average": round(v[0] / v[1] * 100, 1) if v[1] else None,
        "complete": v[2] == 36,
    } for s, v in sorted(sea.items()) if s >= first_full]
    return {
        "source": "CHIRPS rainfall estimates (UCSB / WFP), via HDX HAPI",
        "months": months,
        "rain_mm": [round(mon[m][0], 1) for m in months],
        "lta_mm": [round(mon[m][1], 1) for m in months],
        "seasons": seasons,
        "latest_dekad": dekads[-1],
    }


# ─────────────────────────────────────────────────────────────────────────

def run() -> None:
    app_id = os.environ.get(ENV, "").strip()
    if not app_id:
        raise RuntimeError(f"{ENV} is not set: base64 of 'app-name:email' (see README)")
    s = http_session(retries=3)
    s.headers["X-HDX-HAPI-APP-IDENTIFIER"] = app_id
    today = date.today()
    payload = {
        "source": "HDX HAPI (OCHA)",
        "source_url": "https://hapi.humdata.org/docs",
        "conflict": conflict(_fetch(s, "coordination-context/conflict-events"), today),
        "needs": needs(_fetch(s, "affected-people/humanitarian-needs")),
        "funding": funding(_fetch(s, "coordination-context/funding")),
        "idps": idps(_fetch(s, "affected-people/idps")),
        "rainfall": rainfall(_fetch(s, "climate/rainfall", admin_level=1), today),
    }
    c, r = payload["conflict"], payload["rainfall"]
    log.info("  ✓ conflict %s → %s; IDPs as of %s; rainfall to %s",
             c["months"][0][:7], c["months"][-1][:7], payload["idps"]["latest"], r["latest_dekad"])
    write_json(OUTPUT, payload)
