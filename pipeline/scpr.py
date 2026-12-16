"""SCPR monthly bulletins → data/scpr.json (CPI by governorate & commodity, wages).

Source: Syrian Center for Policy Research, https://scpr-syria.org/publications/bulletins/

Steps
  1. Scrape the bulletins page for English PDF links and download new ones
     (cached in .cache/scpr/, restored between CI runs by actions/cache).
  2. Parse every monthly bulletin ONCE (page text and tables are cached per
     page), extracting: issue date, CPI appendix table, month-on-month table,
     CPI chart labels and the wage table.
  3. Fill gaps: back-calculate the previous month from MoM %, then fall back
     to the national CPI read off the 13-month chart.
  4. Export a compact, deterministic JSON.
"""

from __future__ import annotations

import logging
import re
import time
from dataclasses import dataclass, field
from datetime import date
from functools import cached_property
from pathlib import Path
from urllib.parse import unquote, urljoin

import pdfplumber
from bs4 import BeautifulSoup

from .common import CACHE_DIR, http_session, write_json

log = logging.getLogger("pipeline.scpr")

BASE_URL = "https://scpr-syria.org/publications/bulletins/"
CPI_TAB_ID = "1726482685031-986b6d76-980c"
PDF_DIR = CACHE_DIR / "scpr"
OUTPUT = "scpr.json"
BASE_YEAR = 2021

# Governorates in the order every SCPR annex table lists them (2023 → today)
GOVERNORATES = ["Damascus", "Rural Damascus", "Homs", "Hama", "Tartous", "Lattakia", "Idleb",
                "Aleppo", "Ar-Raqqa", "Deir-ez-Zor", "Al-Hasakeh", "As-Sweida", "Dar'a", "Quneitra", "SYRIA"]
# Fallback for tables whose rows carry stray numbers: column index → governorate (2023–25 layout)
GOVERNORATE_COLS = dict(zip((1, 2, 5, 6, 7, 8, 9, 10, 11, 14, 17, 20, 23, 24, 25), GOVERNORATES))
# Label keyword → canonical commodity group. SCPR renamed groups over time
# ("All commodities" → "All goods" → "All items" → "Overall index", …).
COMMODITY_KEYWORDS = [
    (("all commodities", "all goods", "all items", "overall index"), "All commodities"),
    (("food",), "Food and non-alcoholic beverages"),
    (("tobacco",), "Tobacco"),
    (("cloth",), "Clothing and footwear"),
    (("housing",), "Housing, water, electricity, gas, and other fuels"),
    (("household", "furnishing"), "Household equipment and maintenance"),
    (("health",), "Health"),
    (("transport",), "Transportation"),
    (("communication",), "Communications"),
    (("culture", "recreation"), "Culture and entertainment"),
    (("education",), "Education"),
    (("various", "miscellaneous"), "Various goods and services"),
]
ALL_KEYS = COMMODITY_KEYWORDS[0][0]
MONTHS = {m: i for i, m in enumerate(
    "january february march april may june july august september october november december".split(), 1)}
MONTHS["septemer"] = 9  # typo found in one issue

# Label fragment → wage category. ``None`` = ambiguous, resolved by sector.
WAGE_ALIASES = {
    "professor": "Public: Professor",
    "university professor": "Public: Professor",
    "university doctor": "Public: Professor",
    "university educated": None,
    "university grad": None,
    "university degree": None,
    "faculty member": "Public: Professor",
    "doctorate": "Public: Professor",
    "4th band": "Public: 4th Band",
    "4th grade": "Public: 4th Band",
    "basic education": "Public: 4th Band",
    "preparatory": "Public: 4th Band",
    "company director": "Private: Company Director",
    "company manager": "Private: Company Director",
    "shop worker": "Private: Shop Worker",
    "commercial store": "Private: Shop Worker",
    "(university)": None,
}

# "Issue (12) – May 2023", "Issue 3 - March 2025", "Issue No. 10 – October 2026"
ISSUE_RE = re.compile(r"Issue\s*(?:No\.?\s*)?\(?\s*\d+\s*\)?\s*[–\-—]\s*([A-Za-z]+)\s+(\d{4})")

PREV_CPI_RE = re.compile(r"CPI (?:rose|increased|fell|declined|decreased) from ([\d,]+(?:\.\d+)?) in ([A-Za-z]+) (\d{4}) to")

Table = list[list[str | None]]
CpiTable = dict[str, dict[str, float]]  # commodity → governorate → value


# ─────────────────────────────────────────────────────────────────────────
#  1. Discovery & download
# ─────────────────────────────────────────────────────────────────────────

def _is_english_pdf(url: str) -> bool:
    name = url.lower().rsplit("/", 1)[-1]
    return name.endswith(".pdf") and ("-en" in name or "eng-" in name) and "-ar" not in name


def discover_pdf_urls(session) -> list[str]:
    """Return direct URLs of English CPI bulletin PDFs listed on the SCPR site."""
    resp = session.get(BASE_URL, timeout=30)
    resp.raise_for_status()
    soup = BeautifulSoup(resp.text, "html.parser")

    section = soup.find("div", {"id": CPI_TAB_ID})
    if section is None:  # site layout changed: find the CPI tab by its text
        for tab in soup.find_all("div", class_=re.compile(r"tab-pane|tab-content|wpb_tab_content|vc_tta-panel")):
            if any(k in tab.get_text(strip=True)[:200].lower() for k in ("consumer price", "cpi", "inflation")):
                section = tab
                break
    section = section or soup

    pdfs: list[str] = []
    pages: list[str] = []
    for a in section.find_all("a", href=True):
        href, text = a["href"], a.get_text(strip=True).lower()
        relevant = href.endswith(".pdf") or any(k in href.lower() for k in ("bulletin", "cpi", "consumer", "inflation")) \
            or any(k in text for k in ("price", "cpi", "inflation", "bulletin"))
        if not relevant:
            continue
        url = urljoin(BASE_URL, href)
        if url.endswith(".pdf"):
            if _is_english_pdf(url) and url not in pdfs:
                pdfs.append(url)
        elif url.rstrip("/") != BASE_URL.rstrip("/") and CPI_TAB_ID not in url and url not in pages:
            pages.append(url)

    for page in pages:  # bulletin landing pages link to the PDFs
        try:
            r = session.get(page, timeout=30)
            r.raise_for_status()
            for a in BeautifulSoup(r.text, "html.parser").find_all("a", href=True):
                url = urljoin(page, a["href"])
                if _is_english_pdf(url) and url not in pdfs:
                    pdfs.append(url)
            time.sleep(1)
        except Exception as e:  # noqa: BLE001 — one bad page must not stop the run
            log.warning("  ⚠ %s: %s", page, e)

    log.info("  %d English PDFs listed", len(pdfs))
    return pdfs


def download_new(session, urls: list[str]) -> int:
    PDF_DIR.mkdir(parents=True, exist_ok=True)
    new = 0
    for url in urls:
        name = unquote(url.rsplit("/", 1)[-1])
        path = PDF_DIR / (name if name.endswith(".pdf") else name + ".pdf")
        if path.exists():
            continue
        try:
            r = session.get(url, timeout=60)
            r.raise_for_status()
            if r.content[:8].find(b"%PDF") >= 0 or "pdf" in r.headers.get("Content-Type", ""):
                path.write_bytes(r.content)
                new += 1
                log.info("  ↓ %s", name)
            time.sleep(1.5)
        except Exception as e:  # noqa: BLE001
            log.warning("  ⚠ download failed %s: %s", url, e)
    return new


# ─────────────────────────────────────────────────────────────────────────
#  2. Parsing — one pass per PDF
# ─────────────────────────────────────────────────────────────────────────

def _norm_commodity(label: str) -> str:
    label = " ".join(label.split())
    low = label.lower()
    return next((name for keys, name in COMMODITY_KEYWORDS if any(k in low for k in keys)), label)


def _row_label(row) -> str:
    """First text cell of a row (the label is not always in column 0)."""
    return next((str(c).strip() for c in row if c and str(c).strip() and _parse_pct(c) is None), "")


def _parse_int(cell) -> int | None:
    try:
        return int(str(cell or "").replace(",", "").strip())
    except ValueError:
        return None


def _parse_pct(cell) -> float | None:
    clean = str(cell or "").replace("%", "").replace("\n", "").strip()
    if clean.endswith("-"):  # "1.5-" is how some tables print negatives
        clean = "-" + clean[:-1]
    try:
        return float(clean)
    except ValueError:
        return None


def _shift_month(d: date, n: int) -> date:
    m = d.year * 12 + (d.month - 1) + n
    return date(m // 12, m % 12 + 1, 1)


@dataclass
class Bulletin:
    path: Path
    _pdf: pdfplumber.PDF = field(init=False, repr=False)
    _text: dict[int, str] = field(default_factory=dict, init=False, repr=False)
    _tables: dict[int, list[Table]] = field(default_factory=dict, init=False, repr=False)

    def __enter__(self):
        self._pdf = pdfplumber.open(self.path)
        return self

    def __exit__(self, *exc):
        self._pdf.close()

    # cached page accessors (pdfplumber text/table extraction is the slow part)
    def text(self, i: int) -> str:
        if i not in self._text:
            try:
                self._text[i] = self._pdf.pages[i].extract_text() or ""
            except Exception:  # noqa: BLE001 — malformed page
                self._text[i] = ""
        return self._text[i]

    def tables(self, i: int) -> list[Table]:
        if i not in self._tables:
            self._tables[i] = self._pdf.pages[i].extract_tables()
        return self._tables[i]

    @property
    def n_pages(self) -> int:
        return len(self._pdf.pages)

    # ── issue date ──
    @cached_property
    def date(self) -> date | None:
        for i in range(min(5, self.n_pages)):
            m = ISSUE_RE.search(self.text(i))
            if m and m.group(1).lower() in MONTHS:
                return date(int(m.group(2)), MONTHS[m.group(1).lower()], 1)
        m = re.search(r"Issue-(\d+)[-_](\d{4})", self.path.name)
        return date(int(m.group(2)), int(m.group(1)), 1) if m else None

    # ── appendix tables (CPI levels and MoM %) ──
    def _appendix(self, page_keywords: tuple[str, ...], want_pct: bool, parse) -> CpiTable | None:
        for i in reversed(range(self.n_pages)):
            text = self.text(i).lower()
            if not any(k in text for k in page_keywords):
                continue
            for table in self.tables(i):
                if not table or len(table) < 2:
                    continue
                head = " ".join(str(c or "") for r in table[:3] for c in r).lower()
                if "damascus" not in head or "quneitra" not in head:
                    continue
                all_row = next((r for r in table if any(k in _row_label(r).lower() for k in ALL_KEYS)), None)
                has_pct = bool(all_row) and any("%" in str(c or "") for c in all_row)
                if has_pct != want_pct:
                    continue
                result: CpiTable = {}
                for row in table:
                    label = _row_label(row)
                    if not label:
                        continue
                    # Column offsets vary between layouts, the order never does:
                    # take the row's values left to right when there are exactly 15.
                    seq = [v for c in row[1:] if (v := parse(c)) is not None]
                    if len(seq) == len(GOVERNORATES):
                        vals = dict(zip(GOVERNORATES, seq))
                    else:
                        vals = {g: v for idx, g in GOVERNORATE_COLS.items()
                                if idx < len(row) and (v := parse(row[idx])) is not None}
                    if vals:
                        result.setdefault(_norm_commodity(label), vals)
                if "All commodities" in result and (want_pct or "SYRIA" in result["All commodities"]):
                    return result
        return None

    @cached_property
    def cpi(self) -> CpiTable | None:
        return self._appendix(ALL_KEYS, want_pct=False, parse=_parse_int)

    @cached_property
    def mom(self) -> CpiTable | None:
        return self._appendix(("monthly inflation", "appendix (2)"), want_pct=True, parse=_parse_pct)

    # ── national CPI read from the 13-month chart's data labels ──
    def chart_cpi(self, page_idx: int = 6) -> dict[date, int]:
        if page_idx >= self.n_pages or not self.date:
            return {}
        text = self.text(page_idx).lower()
        if "cpi" not in text or "figure" not in text:
            return {}
        try:
            words = self._pdf.pages[page_idx].extract_words(x_tolerance=1, y_tolerance=1)
        except Exception:  # noqa: BLE001
            return {}
        def value(w) -> int | None:
            t = w["text"].strip().replace(",", "")
            return int(t) if t.isdigit() and 600 <= int(t) <= 99_999 else None  # national CPI, 2021 = 100

        labels = sorted(
            (float(w["x0"]), v)
            for w in words
            if 85 <= float(w["x0"]) <= 300 and 420 <= float(w["top"]) <= 560 and (v := value(w)) is not None
        )
        if len(labels) != 13:
            return {}
        return {_shift_month(self.date, k - 12): v for k, (_, v) in enumerate(labels)}

    # ── national CPI of the previous month, as stated in the text ──
    @cached_property
    def text_prev_cpi(self) -> tuple[date, int] | None:
        """e.g. "Syria's CPI rose from 1098.0 in September 2026 to 1137.5 in October" """
        for i in range(self.n_pages):
            m = PREV_CPI_RE.search(" ".join(self.text(i).split()))
            if m and m.group(2).lower() in MONTHS:
                return date(int(m.group(3)), MONTHS[m.group(2).lower()], 1), round(float(m.group(1).replace(",", "")))
        return None

    # ── wage table ──
    @cached_property
    def wages(self) -> dict[str, dict[str, int]] | None:
        try:
            for i in range(self.n_pages):
                if "average monthly wage" not in self.text(i).lower():
                    continue
                for table in self.tables(i):
                    if (w := _parse_wage_table(table)) is not None:
                        return w
        except Exception as e:  # noqa: BLE001
            log.warning("  ⚠ wage extraction error in %s: %s", self.path.name, e)
        return None


# Every layout since 2023 lists the four areas in this order, whatever the headers say
# ("GoS areas" → "Caretaker government" → "SYP-Governed" → "Transitional government (Syrian pound)").
WAGE_AREAS = ("SYP-Governed", "TL-Governed", "AA", "Whole of Syria")


def _row_numbers(row) -> list[int]:
    """Numeric cells of a row, left to right ("2,821,808", "380 000" → ints)."""
    out = []
    for cell in row:
        txt = str(cell or "").replace(",", "").replace(" ", "").strip()
        if txt.isdigit():
            out.append(int(txt))
    return out


def _classify_wage(label: str, sector: str | None) -> str | None:
    low = label.lower().replace("-", " ")
    for key, val in WAGE_ALIASES.items():
        if key in low:
            if val is not None:
                return val
            return {"public": "Public: University Grad", "civil": "Civil: University Grad"}.get(sector or "")
    return None


def _parse_wage_table(table: Table) -> dict[str, dict[str, int]] | None:
    """Rows with exactly four numbers map positionally onto WAGE_AREAS."""
    if not table or len(table) < 5:
        return None
    if "public sector" not in " ".join(str(c or "") for r in table for c in r).lower().replace("-", " "):
        return None

    def row_label(r):
        return " ".join(str(c) for c in r if c and not _row_numbers([c])).strip()

    result: dict[str, dict[str, int]] = {}
    sector = None
    for i, row in enumerate(table):
        label = row_label(row)
        if i + 1 < len(table):  # "(…)" continuation lines belong to the row above
            nxt = row_label(table[i + 1])
            if nxt and (nxt.startswith("(") or nxt.endswith(")")) and not _row_numbers(table[i + 1]):
                label += " " + nxt
        low = label.lower().replace("-", " ")
        if "public sector" in low:
            sector = "public"
            continue
        if "private sector" in low:
            sector = "private"
            continue
        if "civil" in low and ("sector" in low or "society" in low):
            sector = "civil"
            continue
        nums = _row_numbers(row)
        if len(nums) == 2 * len(WAGE_AREAS) and nums[0::2] == nums[1::2]:  # merged cells read twice
            nums = nums[0::2]
        if len(nums) == len(WAGE_AREAS) and (cat := _classify_wage(label, sector)):
            result[cat] = dict(zip(WAGE_AREAS, nums))
    return result if len(result) >= 4 else None


# ─────────────────────────────────────────────────────────────────────────
#  3. Assemble
# ─────────────────────────────────────────────────────────────────────────

def build(pdf_dir: Path = PDF_DIR) -> dict:
    files = sorted(p for p in pdf_dir.glob("*.pdf") if p.name.lower().startswith("monthly"))
    log.info("  %d monthly bulletins on disk", len(files))

    cpi: dict[date, CpiTable] = {}
    estimated: dict[date, str] = {}  # month → how it was estimated
    backcalc: list[tuple[date, CpiTable, CpiTable, str]] = []
    charts: list[tuple[dict[date, int], str]] = []
    texts: list[tuple[date, int, str]] = []
    wages: dict[date, dict] = {}

    for path in files:
        with Bulletin(path) as b:
            if b.date is None:
                log.warning("  ⚠ %s: no issue date, skipped", path.name)
                continue
            if b.cpi is not None:
                cpi[b.date] = b.cpi
                if b.mom:
                    backcalc.append((b.date, b.cpi, b.mom, path.name))
            else:
                log.warning("  ⚠ %s: no CPI table", path.name)
            charts.append((b.chart_cpi(), path.name))
            if b.text_prev_cpi:
                texts.append((*b.text_prev_cpi, path.name))
            if b.wages is not None:
                wages[b.date] = b.wages

    # Gap fill 1: previous month = this month / (1 + MoM%)
    for d, levels, mom, name in sorted(backcalc, key=lambda x: x[0]):
        prev = _shift_month(d, -1)
        if prev in cpi:
            continue
        est = {c: {g: round(v / (1 + mom[c][g] / 100)) for g, v in govs.items() if g in mom[c]}
               for c, govs in levels.items() if c in mom}
        est = {c: v for c, v in est.items() if v}
        if "SYRIA" in est.get("All commodities", {}):
            cpi[prev], estimated[prev] = est, f"back-calculated from month-on-month % in {name}"
            log.info("  ✓ back-calculated %s", prev.strftime("%b %Y"))

    # Gap fill 2: national CPI from chart labels
    for values, name in charts:
        for d, v in values.items():
            if d not in cpi:
                cpi[d], estimated[d] = {"All commodities": {"SYRIA": v}}, f"national CPI read from chart labels in {name}"
                log.info("  ✓ chart-extracted %s = %d", d.strftime("%b %Y"), v)

    # Gap fill 3: national CPI quoted in the text of the following issue
    for d, v, name in texts:
        if d not in cpi:
            cpi[d], estimated[d] = {"All commodities": {"SYRIA": v}}, f"national CPI quoted in the text of {name}"
            log.info("  ✓ text-extracted %s = %d", d.strftime("%b %Y"), v)

    dates = sorted(cpi)
    govs = ["SYRIA"] + sorted({g for t in cpi.values() for g in t["All commodities"]} - {"SYRIA"})
    comms = ["All commodities"] + sorted({c for t in cpi.values() for c in t} - {"All commodities"})
    wage_dates = sorted(wages)
    wage_cats = sorted({c for w in wages.values() for c in w})
    areas = sorted({a for w in wages.values() for v in w.values() for a in v})

    log.info("  ✓ CPI %s → %s (%d months), wages %d months",
             dates[0].strftime("%b %Y"), dates[-1].strftime("%b %Y"), len(dates), len(wage_dates))

    return {
        "source": "Syrian Center for Policy Research (SCPR), Monthly Bulletins",
        "source_url": BASE_URL,
        "base_year": BASE_YEAR,
        "latest": dates[-1].isoformat(),
        "governorates": govs,
        "commodities": comms,
        "records": [
            {"date": d.isoformat(), **{c: {g: cpi[d].get(c, {}).get(g) for g in govs} for c in comms}}
            for d in dates
        ],
        "estimated": {d.isoformat(): how for d, how in sorted(estimated.items())},
        "wage_categories": wage_cats,
        "control_areas": areas,
        "wage_records": [
            {"date": d.isoformat(), **{c: wages[d].get(c, {}) for c in wage_cats}} for d in wage_dates
        ],
    }


def run(offline: bool = False) -> bool:
    if not offline:
        s = http_session()
        try:
            n = download_new(s, discover_pdf_urls(s))
            log.info("  %d new PDFs", n)
        except Exception as e:  # noqa: BLE001 — still rebuild from the cache
            log.warning("  ⚠ SCPR site unreachable (%s); rebuilding from cached PDFs", e)
    return write_json(OUTPUT, build())
