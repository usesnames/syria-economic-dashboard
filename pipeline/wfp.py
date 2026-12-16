"""WFP market prices (via HDX) → data/wfp.json.

Source: World Food Programme, VAM market monitoring, published on the
Humanitarian Data Exchange: https://data.humdata.org/dataset/wfp-food-prices-for-syrian-arab-republic

The full CSV (~35 MB, every market and commodity since 2011) cannot be read
from the browser (HDX blocks cross-origin requests), so the weekly job reduces
it to national monthly medians of a few reference items, plus the exchange
rate WFP uses to convert prices to US$ (a reference rate that moves in steps,
not a daily market rate).

All prices are in *new* Syrian pounds (redenomination of 1 Jan 2026,
100 old SYP = 1 new SYP); WFP has restated its history on that scale.
"""

from __future__ import annotations

import csv
import io
import logging
import statistics
from collections import defaultdict

from .common import CACHE_DIR, http_session, write_json

log = logging.getLogger("pipeline.wfp")

CSV_URL = ("https://data.humdata.org/dataset/aa40b3a8-2bc4-4826-9d82-82189bc5f392/resource/"
           "0819dc1a-4e91-44ac-956b-f93af8fd3fe5/download/wfp_food_prices_syr.csv")
PAGE_URL = "https://data.humdata.org/dataset/wfp-food-prices-for-syrian-arab-republic"
FIRST_MONTH = "2019-01"
MIN_MARKETS = 20  # months covered by fewer markets are partial: dropped
OUTPUT = "wfp.json"

# (commodity, unit) in the CSV → display name
ITEMS = {
    ("Bread (bakery)", "1.1 KG"): "Bread, bakery (1.1 kg bundle)",
    ("Rice", "KG"): "Rice (1 kg)",
    ("Sugar", "KG"): "Sugar (1 kg)",
    ("Oil", "L"): "Vegetable oil (1 L)",
    ("Eggs", "30 pcs"): "Eggs (30)",
    ("Fuel (diesel)", "L"): "Diesel (1 L)",
    ("Fuel (gas)", "25 KG"): "Cooking gas (25 kg cylinder)",
    ("Wage (non-qualified labour)", "Day"): "Daily wage, unskilled labour",
}


def _download(session) -> str:
    cache = CACHE_DIR / "wfp" / "wfp_food_prices_syr.csv"
    try:
        r = session.get(CSV_URL, timeout=300)
        r.raise_for_status()
        cache.parent.mkdir(parents=True, exist_ok=True)
        cache.write_bytes(r.content)
        return r.content.decode("utf-8")
    except Exception as e:  # noqa: BLE001
        if cache.exists():
            log.warning("  ⚠ download failed (%s); using cached CSV", e)
            return cache.read_text(encoding="utf-8")
        raise


def build(text: str) -> dict:
    prices: dict[str, dict[str, list[float]]] = defaultdict(lambda: defaultdict(list))
    fx: dict[str, list[float]] = defaultdict(list)
    markets: dict[str, set] = defaultdict(set)
    for row in csv.DictReader(io.StringIO(text)):
        month = row["date"][:7]
        if row["date"].startswith("#") or month < FIRST_MONTH or row["currency"] != "SYP":
            continue
        try:
            p, usd = float(row["price"]), float(row["usdprice"] or 0)
        except ValueError:
            continue
        if p <= 0:
            continue
        markets[month].add(row["market_id"])
        if usd > 0:
            fx[month].append(p / usd)
        name = ITEMS.get((row["commodity"], row["unit"]))
        if name and row["pricetype"] == "Retail":
            prices[name][month].append(p)

    months = sorted(m for m in markets if len(markets[m]) >= MIN_MARKETS)

    def med(values: list[float]):
        return round(statistics.median(values), 2) if len(values) >= 5 else None

    items = {name: [med(prices[name].get(m, [])) for m in months] for name in ITEMS.values()}
    # "latest" = last month in which most items were priced (recent months may carry fuel only)
    full = [m for i, m in enumerate(months) if sum(v[i] is not None for v in items.values()) > len(items) / 2]
    return {
        "source": "WFP market monitoring (VAM), via the Humanitarian Data Exchange",
        "source_url": PAGE_URL,
        "currency": "new SYP (1 new = 100 old Syrian pounds)",
        "latest": f"{full[-1]}-01",
        "months": [f"{m}-01" for m in months],
        "markets": [len(markets[m]) for m in months],
        "exchange_rate": [med(fx[m]) for m in months],
        "items": items,
    }


def run() -> bool:
    data = build(_download(http_session()))
    log.info("  %s → %s, %d months", data["months"][0], data["latest"], len(data["months"]))
    return write_json(OUTPUT, data)
