// Economy — national accounts (official PSC + World Bank WDI), trade, debt, aid.
import { loadJSON } from "../lib/data.js";
import { layout, yearAxis, line, bars, zeroLine, endLabels, tokens, xy, fade, withGaps } from "../lib/charts.js";
import { viewHeader, kpi, card, renderCard, about } from "../lib/ui.js";
import { pct, usd } from "../lib/format.js";

const WB = { source: "World Bank WDI", sourceUrl: "https://data.worldbank.org/country/syrian-arab-republic" };
const PSC = { source: "Planning and Statistics Commission", sourceUrl: "https://psc.gov.sy/site/arabic/index.php?node=55148&cat=14938" };
const BOTH = { source: "PSC; World Bank WDI", sourceUrl: WB.sourceUrl };
let W, P;

const series = (code) => W.indicators[code]?.series ?? [];
const last = (pairs) => pairs.at(-1) ?? [null, null];

export default {
  id: "economy",
  label: "Economy",

  async mount(root) {
    [W, P] = await Promise.all([loadJSON("worldbank.json"), loadJSON("psc.json")]);
    if (!root.isConnected) return; // the user switched view while data loaded
    const latestPsc = last(P.gdp_real.series)[0];
    root.innerHTML = `
      ${viewHeader({
        title: "The economy",
        lede: "Output, growth and the structure of the economy. Official national accounts from the Planning and Statistics Commission run to " + latestPsc + "; the World Bank's international series stop in 2022.",
        ...BOTH, latest: String(latestPsc), cadenceMonths: 24,
      })}
      <div class="kpis" id="kpis"></div>
      <div class="grid">
        ${card("gdp-index", BOTH)}
        ${card("gdp-growth", { ...BOTH, size: "half" })}
        ${card("gdp-sectors", { ...PSC, size: "half" })}
        ${card("trade", { ...WB, size: "half" })}
        ${card("gdp-pc", { ...WB, size: "half" })}
        ${card("debt", { ...WB, size: "half" })}
        ${card("oda", { ...WB, size: "half" })}
      </div>
      ${about([
        "Real GDP is GDP adjusted for inflation. The official series is at constant 2000 prices; the World Bank's at constant 2015 US$. Both are shown as an index with 2010 = 100 so they can be compared on one scale.",
        `The PSC's ${latestPsc} figures are preliminary. The World Bank's Syria national accounts are derived from the same official data and currently end in 2022.`,
        "GDP by sector uses current prices; shares are of total GDP at market prices.",
        "External debt and aid are from the World Bank's International Debt Statistics and OECD DAC, reported in current US$.",
      ])}`;
    this.update();
  },

  update() {
    const t = tokens();
    const wbKD = series("NY.GDP.MKTP.KD");
    const psc = P.gdp_real.series;
    const prov = P.gdp_real.provisional ?? [];
    const base = (pairs) => pairs.find((p) => p[0] === 2010)?.[1];
    const idx = (pairs) => pairs.map(([y, v]) => [y, (v / base(pairs)) * 100]);
    const pscIdx = idx(psc), wbIdx = idx(wbKD);
    const [lastYear, lastIdx] = last(pscIdx);
    const growth = psc.slice(1).filter((p, i) => p[0] - psc[i][0] === 1).map((p) => [p[0], (p[1] / psc.find((q) => q[0] === p[0] - 1)[1] - 1) * 100]);
    const g = last(growth);

    document.getElementById("kpis").innerHTML = [
      kpi({ label: "Real GDP compared with 2010", value: pct(lastIdx - 100, 0), foot: `${lastYear}, official (preliminary)` }),
      kpi({ label: "Real GDP growth", value: pct(g[1]), foot: `${g[0]}, official (preliminary)` }),
      kpi({ label: "GDP, current US$", value: usd(last(series("NY.GDP.MKTP.CD"))[1]), foot: `${last(series("NY.GDP.MKTP.CD"))[0]}, World Bank` }),
      kpi({ label: "External debt", value: usd(last(series("DT.DOD.DECT.CD"))[1]), foot: `${last(series("DT.DOD.DECT.CD"))[0]}, World Bank` }),
    ].join("");

    /* 1 — real GDP index, both sources */
    const lines = [
      { ...xy(wbIdx), name: "World Bank", color: t.s1 },
      { ...xy(withGaps(pscIdx)), name: "PSC (official)", color: t.s2 },
    ];
    renderCard("gdp-index", {
      title: "Real GDP",
      subtitle: "Index, 2010 = 100 · inflation-adjusted",
      legend: lines.map((l) => ({ name: l.name, color: l.color })),
      note: `The official series is published for 2000, 2010 and ${psc.find((p) => p[0] > 2010)?.[0]}–${lastYear} only. Open circle: preliminary.`,
      traces: [
        line(lines[0].x, lines[0].y, { name: "World Bank", color: t.s1, hover: "World Bank: %{y:.0f}<extra></extra>" }),
        { ...line(lines[1].x, lines[1].y, { name: "PSC (official)", color: t.s2, markers: true, hover: "PSC: %{y:.0f}<extra></extra>" }),
          marker: { size: 7, color: lines[1].x.map((y) => (prov.includes(y) ? t.surface : t.s2)), line: { color: t.s2, width: 2 } } },
      ],
      layout: layout({ height: 340, xaxis: yearAxis(), margin: { r: 120 }, annotations: endLabels(lines, 300) }),
      table: { columns: ["Year", "World Bank (2010 = 100)", "PSC (2010 = 100)"],
        rows: [...new Set([...wbIdx, ...pscIdx].map((p) => p[0]))].sort().map((y) => [y,
          wbIdx.find((p) => p[0] === y)?.[1]?.toFixed(1) ?? null, pscIdx.find((p) => p[0] === y)?.[1]?.toFixed(1) ?? null]) },
    });

    /* 2 — growth: World Bank to 2022, official after */
    const wbG = series("NY.GDP.MKTP.KD.ZG").filter((p) => p[0] >= 2010);
    const pscG = growth.filter((p) => p[0] > last(wbG)[0]);
    renderCard("gdp-growth", {
      title: "Real GDP growth",
      subtitle: "% change on previous year",
      legend: [{ name: "World Bank", color: t.s1, shape: "square" }, { name: "PSC (official)", color: t.s2, shape: "square" }],
      note: prov.length ? `Faded: ${prov.join(", ")} preliminary.` : "",
      traces: [
        bars(wbG.map((p) => p[0]), wbG.map((p) => p[1]), { name: "World Bank", color: t.s1, hover: "%{x}: %{y:+.1f}%<extra>World Bank</extra>" }),
        bars(pscG.map((p) => p[0]), pscG.map((p) => p[1]), { name: "PSC", color: t.s2, opacity: fade(pscG.map((p) => p[0]), prov),
          text: pscG.map((p, i) => (i === pscG.length - 1 ? pct(p[1]) : "")), hover: "%{x}: %{y:+.1f}%<extra>PSC</extra>" }),
      ],
      layout: layout({ height: 300, hovermode: "closest", xaxis: yearAxis(), yaxis: { ticksuffix: "%", rangemode: "normal" }, shapes: [zeroLine()] }),
      table: { columns: ["Year", "Growth (%)", "Source"],
        rows: [...wbG.map((p) => [p[0], +p[1].toFixed(2), "World Bank"]), ...pscG.map((p) => [p[0], +p[1].toFixed(2), "PSC"])] },
    });

    /* 3 — GDP by sector, latest year, share */
    const S = P.gdp_sectors_current;
    const yi = S.years.indexOf(Math.max(...S.years));
    const shares = Object.entries(S.sectors)
      .map(([k, v]) => ({ k, v: (v[yi] / S.total[yi]) * 100 }))
      .sort((a, b) => a.v - b.v);
    renderCard("gdp-sectors", {
      title: "GDP by sector",
      subtitle: `${S.years[yi]} · % of GDP at current prices`,
      traces: [bars(shares.map((d) => d.k), shares.map((d) => d.v), {
        horizontal: true, color: t.s2, text: shares.map((d) => `${d.v.toFixed(1)}%`), hover: "%{y}: %{x:.1f}%<extra></extra>",
      })],
      layout: layout({ height: 300, hovermode: "closest", bargap: 0.3,
        xaxis: { ticksuffix: "%", showgrid: true, gridcolor: t.grid, showline: false, ticks: "" },
        yaxis: { showgrid: false, rangemode: "normal", tickfont: { color: t.ink } }, margin: { r: 48 } }),
      table: { columns: ["Sector", `Share of GDP ${S.years[yi]} (%)`, "Million SYP"],
        rows: shares.slice().reverse().map((d) => [d.k, +d.v.toFixed(2), S.sectors[d.k][yi]]) },
    });

    /* 4 — trade, % of GDP (same unit: one axis) */
    const tl = [
      { ...xy(series("NE.IMP.GNFS.ZS")), name: "Imports", color: t.s2 },
      { ...xy(series("NE.EXP.GNFS.ZS")), name: "Exports", color: t.s1 },
    ];
    renderCard("trade", {
      title: "Trade in goods and services",
      subtitle: "% of GDP",
      legend: tl.map((l) => ({ name: l.name, color: l.color })),
      traces: tl.map((l) => line(l.x, l.y, { name: l.name, color: l.color, hover: `${l.name}: %{y:.1f}%<extra></extra>` })),
      layout: layout({ height: 280, xaxis: yearAxis(), yaxis: { ticksuffix: "%" }, margin: { r: 80 }, annotations: endLabels(tl, 240) }),
      table: { columns: ["Year", "Exports (% GDP)", "Imports (% GDP)"],
        rows: tl[1].x.map((y, i) => [y, tl[1].y[i], tl[0].y[tl[0].x.indexOf(y)] ?? null]) },
    });

    /* 5–7 — single-series small multiples */
    const simple = (id, code, title, subtitle, fmt, scale = 1, suffix = "") => {
      const s = series(code);
      renderCard(id, {
        title, subtitle,
        traces: [bars(s.map((p) => p[0]), s.map((p) => p[1] / scale), { color: t.s1, hover: `%{x}: %{y:,.1f}${suffix}<extra></extra>` })],
        layout: layout({ height: 240, hovermode: "closest", xaxis: yearAxis(), yaxis: { ticksuffix: suffix } }),
        table: { columns: ["Year", subtitle], rows: s.map((p) => [p[0], fmt(p[1])]) },
      });
    };
    simple("gdp-pc", "NY.GDP.PCAP.KD", "GDP per person", "Constant 2015 US$", (v) => Math.round(v));
    simple("debt", "DT.DOD.DECT.CD", "External debt", "Billion US$, current", (v) => +(v / 1e9).toFixed(2), 1e9, "B");
    simple("oda", "DT.ODA.ALLD.CD", "Development and humanitarian aid received", "Net ODA, billion US$, current", (v) => +(v / 1e9).toFixed(2), 1e9, "B");
  },
};
