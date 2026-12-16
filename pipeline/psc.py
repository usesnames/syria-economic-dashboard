"""PSC Statistical Abstract → data/psc.json (official national statistics).

Source: Syrian Arab Republic, Planning and Statistics Commission (PSC, formerly
the Central Bureau of Statistics), *Statistical Abstract 2025*, published as
one Excel file per table: https://psc.gov.sy/site/arabic/index.php?node=55148&cat=14938

The abstract is annual, so this source is *manual*: download the chapter
folders into data/raw/psc-statistical-abstract-<year>/ and run

    python -m pipeline psc

Extracted:
  - real GDP (constant 2000 prices) and GDP by sector (current prices)
  - official consumer price index (2010 = 100), monthly, and annual inflation
  - labour force: unemployment rate by sex
  - from the PSC study "Inflation in Syria 2010–2025" (PDF, data/raw/psc-studies/):
    the 2025 annual CPI and quarterly CPI / exchange rate for 2023–2025
"""

from __future__ import annotations

import logging
import re
import warnings
from pathlib import Path

from .common import DATA_DIR, write_json

log = logging.getLogger("pipeline.psc")

EDITION = 2025
RAW = DATA_DIR / "raw" / f"psc-statistical-abstract-{EDITION}"
SOURCE_URL = "https://psc.gov.sy/site/arabic/index.php?node=55148&cat=14938"
OUTPUT = "psc.json"

# Top-level ISIC sections in the GDP-by-sector tables, with short display names
SECTORS = {
    "A": "Agriculture",
    "B;C;D;E": "Mining, manufacturing & utilities",
    "F": "Construction",
    "G;I": "Trade, hotels & restaurants",
    "H;J": "Transport & communications",
    "K;L": "Finance & real estate",
    "O": "Government services",
    "P": "Education",
    "Q": "Health & social work",
    "R;S;T;U": "Other services",
}


def _read(path: Path, sheet=0) -> list[list]:
    import pandas as pd  # heavy import: only when this source runs

    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        df = pd.read_excel(path, sheet_name=sheet, header=None)
    return [[None if (isinstance(c, float) and c != c) else c for c in row] for row in df.values.tolist()]


def _find(pattern: str) -> Path:
    hits = sorted(RAW.rglob(pattern))
    if not hits:
        raise FileNotFoundError(f"{pattern} not found under {RAW}")
    return hits[0]


def _num(c) -> float | None:
    if isinstance(c, (int, float)):
        return float(c)
    try:
        return float(str(c).replace(",", "").strip())
    except ValueError:
        return None


def _year_columns(rows: list[list]) -> dict[int, int]:
    """Locate the header row listing years (e.g. '2024*', 2023.0 …) → {col: year}."""
    for row in rows[:15]:
        cols = {}
        for j, c in enumerate(row):
            m = re.fullmatch(r"\s*((?:19|20)\d\d)(?:\.0)?\s*\*?\s*", str(c or ""))
            if m:
                cols[j] = int(m.group(1))
        if len(cols) >= 4:
            return cols
    raise ValueError("no year header row")


def _text(row) -> str:
    return " ".join(str(c) for c in row if c is not None)


# ── national accounts ─────────────────────────────────────────────────────

def real_gdp() -> dict:
    rows = _read(_find("*TAB1-15.XLS"))
    years = _year_columns(rows)
    row = next(r for r in rows if re.search(r"G\.D\.P\.\s*at\s*Market", _text(r), re.I))
    values = {y: _num(row[j]) for j, y in years.items() if _num(row[j]) is not None}
    return {
        "label": "GDP at market prices, constant 2000 prices",
        "unit": "million SYP (2000 prices)",
        "provisional": [max(values)],
        "series": [[y, round(v)] for y, v in sorted(values.items())],
    }


def gdp_by_sector(pattern: str, unit: str) -> dict:
    rows = _read(_find(pattern))
    years = _year_columns(rows)
    out, total = {}, None
    for r in rows:
        code = str(r[0] or "").replace(" ", "").upper()
        if code in SECTORS:
            out[SECTORS[code]] = {y: _num(r[j]) for j, y in years.items() if _num(r[j]) is not None}
        if code == "TOTAL":
            total = {y: _num(r[j]) for j, y in years.items() if _num(r[j]) is not None}
    if total is None:
        raise ValueError(f"{pattern}: no TOTAL row found")
    for y, t in total.items():  # the sections must add up to the published total
        s = sum(v.get(y, 0) for v in out.values())
        if abs(s - t) > 0.01 * t:
            raise ValueError(f"{pattern}: sectors sum to {s:.0f}, total is {t:.0f} in {y}")
    yrs = sorted(total)
    return {"unit": unit, "years": yrs,
            "sectors": {k: [round(v.get(y)) if v.get(y) is not None else None for y in yrs] for k, v in out.items()},
            "total": [round(total[y]) for y in yrs]}


# ── prices ────────────────────────────────────────────────────────────────

def cpi_monthly() -> list[list]:
    """All-items CPI (2010 = 100) by month, 2018 → latest, from the monthly sheets."""
    import pandas as pd

    path = _find("*أرقام قياسية*حسب الأشهر*.xlsx")
    sheets = {}
    for name in pd.ExcelFile(path).sheet_names:
        m = re.fullmatch(r"\s*(20\d\d)\s*(\(\d\))?\s*", name)
        if m:  # when a year has a revised "(2)" sheet, prefer it
            y = int(m.group(1))
            if y not in sheets or m.group(2):
                sheets[y] = name
    out = []
    for y, name in sorted(sheets.items()):
        row = next(r for r in _read(path, name) if any("جميع السلع" in str(c) for c in r if c))
        nums = [_num(c) for c in row[row.index(next(c for c in row if c and "جميع السلع" in str(c))) + 1:]]
        nums = [v for v in nums if v is not None]
        months = nums[1:13]  # [weight, Jan … Dec, …]
        if len(months) != 12 or not all(v > 0 for v in months):
            raise ValueError(f"CPI sheet {name}: unexpected row {row}")
        out += [[f"{y}-{m:02d}-01", round(v, 1)] for m, v in enumerate(months, 1)]
    return out


def cpi_annual() -> dict:
    rows = _read(_find("*التضخم أساس 2010*.xlsx"))
    head = next(r for r in rows if sum(1 for c in r if re.fullmatch(r"20\d\d(\.0)?", str(c or ""))) >= 4)
    row = next(r for r in rows if any("جميع السلع" in str(c) for c in r if c))
    index, infl = {}, {}
    for j, h in enumerate(head):
        h = str(h or "").strip()
        if (m := re.fullmatch(r"(20\d\d)(\.0)?", h)) and _num(row[j]) is not None:
            index[int(m.group(1))] = round(_num(row[j]), 1)
        elif m := re.fullmatch(r"(20\d\d)/(20\d\d)", h):
            infl[int(m.group(1))] = round(_num(row[j]), 1)
    # keep only year-on-year rates that the index confirms (one column is mislabelled)
    infl = {y: v for y, v in infl.items() if y - 1 in index and y in index
            and abs((index[y] / index[y - 1] - 1) * 100 - v) < 0.5}
    return {"index": sorted(index.items()), "inflation": sorted(infl.items())}


# ── labour ────────────────────────────────────────────────────────────────

def unemployment() -> dict:
    """Unemployment rate by sex = unemployed / (employed + unemployed).

    Rates are recomputed from the published counts: the table's own % column is
    inconsistent for some years (e.g. 2010, female)."""
    rows = _read(_find("*TAB1-3.XLS"))
    counts: dict[int, dict[str, list[float]]] = {}
    year = None
    for r in rows:
        if m := re.match(r"\s*((?:19|20)\d\d)", str(r[0] or "")):
            year = int(m.group(1))
        kind = "e" if any("Employee" in str(c) for c in r if c) else "u" if any("Unemployed" in str(c) for c in r if c) else None
        if year and kind:
            nums = [_num(c) for c in r[1:] if _num(c) is not None and not re.fullmatch(r"(19|20)\d\d\s*\*?", str(c).strip())]
            counts.setdefault(year, {})[kind] = nums[0:6:2]  # male, female, total counts
    years = sorted(y for y, c in counts.items() if "e" in c and "u" in c)
    rate = lambda y, i: round(100 * counts[y]["u"][i] / (counts[y]["e"][i] + counts[y]["u"][i]), 1)  # noqa: E731
    return {"years": years, "male": [rate(y, 0) for y in years], "female": [rate(y, 1) for y in years],
            "total": [rate(y, 2) for y in years], "unemployed": [int(counts[y]["u"][2]) for y in years],
            "note": "From 2019 the survey covers only the areas accessible to statistics staff."}


# ── inflation study 2010–2025 (PDF): extends the official CPI past the abstract ──
STUDY = DATA_DIR / "raw" / "psc-studies" / "inflation-2010-2025.pdf"
STUDY_URL = "https://psc.gov.sy/EG8/Studies/inflation-2010-2025.pdf"
# Arabic labels come out of the PDF in visual (reversed) order
GENERAL_INDEX = "ماعلا يسايقلا مقرلا"
QUARTERLY_FX = "يعبر فرصلا رعس"


def inflation_study() -> dict:
    """Annual CPI to 2025 and quarterly CPI + exchange rate, 2023–2025."""
    import pdfplumber

    annual, quarterly = {}, {}
    with pdfplumber.open(STUDY) as pdf:
        for page in pdf.pages:
            for tb in page.extract_tables():
                rows = [[str(c or "").strip() for c in r] for r in tb]
                for k, r in enumerate(rows[:-1]):
                    yrs = [c for c in r if re.fullmatch(r"20\d\d", c)]
                    if len(yrs) >= 5:  # a row of years followed by the index row
                        vals = [_num(c) for c in rows[k + 1]]
                        for c, v in zip(r, vals):
                            if re.fullmatch(r"20\d\d", c) and v:
                                annual[int(c)] = round(v, 1)
                    qs = [c for c in r if re.fullmatch(r"Q[1-4]-20\d\d", c)]
                    if len(qs) >= 8:
                        found = set()
                        for rr in rows[k + 1:]:
                            label = " ".join(rr)
                            key = "cpi" if GENERAL_INDEX in label else "fx" if QUARTERLY_FX in label else None
                            if key and key not in found:  # one quarterly table per period: merge them
                                found.add(key)
                                quarterly.setdefault(key, {}).update(
                                    {q: _num(v.replace(",", "")) for q, v in zip(r, rr)
                                     if re.fullmatch(r"Q[1-4]-20\d\d", q) and _num(v.replace(",", ""))})
    if 2025 not in annual or "cpi" not in quarterly:
        raise ValueError("inflation study: expected tables not found")
    order = sorted(quarterly["cpi"], key=lambda q: (q[3:], q[:2]))
    return {
        "source_url": STUDY_URL,
        "annual_index": sorted(annual.items()),
        "quarters": order,
        "quarterly_cpi": [round(quarterly["cpi"][q], 1) for q in order],
        "quarterly_fx_old_syp": [round(quarterly.get("fx", {}).get(q) or 0, 1) or None for q in order],
    }


def run() -> bool:
    if not RAW.exists():
        raise FileNotFoundError(f"Download the Statistical Abstract into {RAW} (see {SOURCE_URL})")
    data = {
        "source": f"Planning and Statistics Commission (PSC), Statistical Abstract {EDITION}",
        "source_url": SOURCE_URL,
        "edition": EDITION,
        "gdp_real": real_gdp(),
        "gdp_sectors_current": gdp_by_sector("*TAB13-15.XLS", "million SYP, current prices"),
        "gdp_sectors_real": gdp_by_sector("*TAB4-15.XLS", "million SYP, constant 2000 prices"),
        "cpi_monthly": cpi_monthly(),
        "cpi_annual": cpi_annual(),
        "unemployment": unemployment(),
    }
    if STUDY.exists():
        study = inflation_study()
        data["inflation_study"] = study
        # extend the annual series with years the abstract does not have yet
        idx = dict(data["cpi_annual"]["index"]) | {y: v for y, v in study["annual_index"] if y not in dict(data["cpi_annual"]["index"])}
        data["cpi_annual"] = {
            "index": sorted(idx.items()),
            "inflation": [[y, round((idx[y] / idx[y - 1] - 1) * 100, 1)] for y in sorted(idx) if y - 1 in idx],
        }
    g = data["gdp_real"]["series"]
    log.info("  real GDP %s; CPI monthly %s → %s; unemployment %s",
             [y for y, _ in g], data["cpi_monthly"][0][0], data["cpi_monthly"][-1][0], data["unemployment"]["years"])
    return write_json(OUTPUT, data)
