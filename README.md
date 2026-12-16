# Syria in Numbers

An open data dashboard on Syria's economy and people: consumer prices, wages, market prices and the exchange rate, national accounts, population and health, and displacement and returns.

**[Live dashboard →](https://usesnames.github.io/syria-economic-dashboard/)**

---

## What it shows

| View | Main source | What is in it |
|------|-------------|---------------|
| **Prices** | [SCPR](https://scpr-syria.org/publications/bulletins/) monthly bulletins; [PSC](https://psc.gov.sy) | Consumer price index (2021 = 100) for 14 governorates and 12 commodity groups, monthly and annual inflation; compared with the official CPI |
| **Wages** | SCPR | Average monthly wages for six reference occupations by area of control, and their purchasing power |
| **Markets** | [WFP via HDX](https://data.humdata.org/dataset/wfp-food-prices-for-syrian-arab-republic); PSC | National median retail prices of staples and fuel, unskilled daily wage, US-dollar exchange rate |
| **Economy** | [World Bank WDI](https://data.worldbank.org/country/syrian-arab-republic); PSC | Real GDP and growth (official series to 2024), GDP by sector, trade, GDP per person, external debt, aid |
| **People** | World Bank WDI; PSC labour force survey | Unemployment by sex, population, migration, life expectancy, child mortality, immunisation, undernourishment, battle deaths |
| **Refugees** | [UNHCR Refugee Data Finder](https://www.unhcr.org/refugee-statistics/) and [Syria data portal](https://data.unhcr.org/en/country/syr); IOM DTM | Refugees and IDPs, returns per year, host countries, age and sex, returns since December 2024 by governorate, IDPs by governorate (monthly) |
| **Conflict & aid** | [HDX HAPI](https://data.humdata.org/hapi) (OCHA): ACLED, FTS, HNO, CHIRPS | Monthly conflict deaths and events, deaths by governorate, people in need, aid appeal funding, rainfall against the long-term average |

**Sources:**
- **SCPR** is the Syrian Center for Policy Research.
- **PSC** is the Syrian Planning and Statistics Commission. Its data comes from the Statistical Abstract 2025 and the study *Inflation in Syria 2010–2025*.

## How it works

```
index.html               page shell (no build step)
assets/
  css/main.css           design tokens (light and dark) and components
  js/main.js             hash router, theme, card actions
  js/lib/                charts.js (Plotly helpers), ui.js (cards, KPIs, tables), format.js, data.js
  js/views/              one module per view: prices, wages, markets, economy, people, refugees
data/*.json              data snapshots read by the page (committed)
pipeline/                Python package that builds data/*.json
  scpr.py  worldbank.py  unhcr.py  wfp.py  hapi.py    weekly, automatic
  psc.py                                     manual (local spreadsheets, see below)
notebooks/               the original SCPR scraping prototype
.github/workflows/       weekly update job
```

- **No runtime API calls.** The page only reads the JSON files in `data/`. Third-party APIs are queried by the pipeline, so the dashboard loads fast and keeps working when a source is down.
- **Each source writes one file**, for example `scpr.json` or `worldbank.json`. A file is rewritten only when its content changes, so diffs show real data updates only.
- **The weekly job** runs every Monday at 06:00 UTC. It is defined in `.github/workflows/update-data.yml` and runs `python -m pipeline`. If any data changed, it commits the files to `main`, and GitHub Pages redeploys. When one source fails, that source keeps its previous snapshot, the other sources are still committed, and the job is marked as failed.

### The SCPR scraper

SCPR publishes its CPI and wage tables only in PDF bulletins. For each bulletin, `pipeline/scpr.py`:

1. finds new English PDFs on the bulletins page and downloads them to `.cache/scpr/`, which is git-ignored and cached in CI;
2. reads the appendix CPI table (15 values per row, in a fixed governorate order) and the wage table (four values per row, in a fixed area order). Commodity and occupation labels are matched by keyword, because their wording changes between issues.
3. fills months with no usable table in one of three ways:
   - back-calculating them from the next month's month-on-month rates;
   - reading the chart data labels;
   - taking the previous month's CPI quoted in the next issue's text.

   Estimated months are flagged in `scpr.json` and marked on the charts.

### HDX HAPI (needs an app identifier)

[HDX HAPI](https://hapi.humdata.org/docs) asks every client for an `app_identifier`: the base64 encoding of `app-name:email`. It is not a password and is not verified. The pipeline reads it from the `HDX_HAPI_APP_IDENTIFIER` environment variable; in CI it is a repository secret of the same name. It is never stored in the repository.

```bash
export HDX_HAPI_APP_IDENTIFIER=$(printf 'syria-in-numbers:you@example.org' | base64)
python -m pipeline hapi
```

### PSC (manual source)

The PSC data comes from spreadsheets and PDFs that are downloaded by hand from [psc.gov.sy](https://psc.gov.sy/site/arabic/index.php?node=55148&cat=14938). They are kept in `data/raw/`, which is git-ignored. Re-run this source when the commission publishes a new Statistical Abstract:

```bash
python -m pipeline psc
```

## Running locally

```bash
# Serve the dashboard (any static server works)
python -m http.server 8000           # → http://localhost:8000

# Update the data
pip install -r requirements.txt
python -m pipeline                   # all automatic sources (hapi needs HDX_HAPI_APP_IDENTIFIER)
python -m pipeline scpr wfp          # selected sources
python -m pipeline scpr --offline    # rebuild from cached downloads only
python -m pipeline psc               # manual PSC source (needs data/raw/)
```

## Design principles

The charts follow a small set of rules so that the whole dashboard reads as one system:

- **Colour follows the entity, never its rank.**
  - The same source or group has the same colour in every view.
  - SCPR, World Bank and men are blue. PSC and women are orange. WFP and north-east areas are green.
  - National aggregates ("Syria", "Whole of Syria") are neutral grey.
  - Price rises and falls use a red/blue diverging pair.
- **No dual axes.** Two measures with different units become two charts, or are indexed to a common base.
- **Direct labels** at line ends on wide screens. The legend names the series on phones.
- **Provisional and estimated values look different**: faded bars, or open markers on lines.
- **Every chart has a Table view and a CSV download.** The palette is checked for colour-vision deficiency, and status colours always come with an arrow and a word.
- Light and dark themes take their colours from the same CSS tokens.

## Caveats

- **Redenomination:** on 1 January 2026, 100 old Syrian pounds became 1 new pound.
  - SCPR still reports wages in **old** pounds.
  - WFP prices and the exchange rate are shown in **new** pounds.
- **SCPR's wage table changed in May 2026.** Part of the jump at that point may reflect the new method.
- **The World Bank's national accounts for Syria stop in 2022.** The official PSC series runs to 2024 (2024 is preliminary) and covers only 2000, 2010 and 2020–2024.
- **Conflict figures** (ACLED) depend on what is reported and are revised; events targeting civilians are a subset of all political violence.
- **Internally displaced people:** UNHCR's annual total and IOM's monthly tracking use different methods, so the two do not match.
- **Areas of control** follow SCPR's classification by the currency in use: SYP areas, TL (Turkish lira) areas in the north-west, and AA (Autonomous Administration) areas in the north-east.

## License

MIT. The data belongs to the respective providers; see their terms of use.

## Development

Built with Claude (Anthropic). The first version was a single HTML file. It was later restructured into the modular frontend and the `pipeline/` package, with the official PSC, WFP and UNHCR Refugee Data Finder sources added.
