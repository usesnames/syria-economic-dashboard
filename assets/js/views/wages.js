// Wages — SCPR average monthly wages by occupation and area of control,
// set against consumer prices to show purchasing power.
import { loadJSON } from "../lib/data.js";
import { layout, monthAxis, line, bars, endLabels, tokens } from "../lib/charts.js";
import { viewHeader, select, kpi, card, renderCard, about } from "../lib/ui.js";
import { month, pct, change, int, short } from "../lib/format.js";

const SRC = { source: "SCPR monthly bulletins", sourceUrl: "https://scpr-syria.org/publications/bulletins/" };
const WHOLE = "Whole of Syria";
// Display names; colours are fixed per area so they never change with filters.
const AREAS = {
  "SYP-Governed": { label: "SYP areas", token: "s1" },
  "TL-Governed": { label: "North-west (TL areas)", token: "s2" },
  AA: { label: "North-east (AA areas)", token: "s3" },
  [WHOLE]: { label: "Whole of Syria", token: "neutral" },
};
const ORDER = ["SYP-Governed", "TL-Governed", "AA", WHOLE];
// SCPR switched to a new wage table in May 2026; the level jump there may partly reflect method.
const BREAK = "2026-05-01";
function breakMarker(t, dates) {
  if (!dates.includes(BREAK)) return {};
  return {
    shapes: [{ type: "line", xref: "x", yref: "paper", x0: BREAK, x1: BREAK, y0: 0, y1: 1, line: { color: t.axis, width: 1 } }],
    annotations: [{ x: BREAK, xref: "x", y: 1, yref: "paper", yanchor: "bottom", xanchor: "right", showarrow: false,
      text: "new SCPR table →", font: { size: 11, color: t.ink2 } }],
  };
}
const areaLabel = (a) => AREAS[a]?.label ?? a;
const state = { cat: null, area: WHOLE };
let D, CPI; // wage data, national CPI by date

const wageSeries = (cat, area) => D.wage_records.map((r) => ({ date: r.date, v: r[cat]?.[area] ?? null }));

export default {
  id: "wages",
  label: "Wages",

  async mount(root) {
    D = await loadJSON("scpr.json");
    if (!root.isConnected) return; // the user switched view while data loaded
    CPI = Object.fromEntries(D.records.map((r) => [r.date, r["All commodities"]?.SYRIA ?? null]));
    state.cat ??= D.wage_categories.includes("Public: University Grad") ? "Public: University Grad" : D.wage_categories[0];
    const areas = ORDER.filter((a) => D.control_areas.includes(a) || a === WHOLE);
    const latestWage = D.wage_records.at(-1)?.date;

    root.innerHTML = `
      ${viewHeader({
        title: "Wages and purchasing power",
        lede: "Average monthly wages in Syrian pounds for six reference occupations, by area of control, and how they compare with consumer prices.",
        ...SRC, latest: latestWage,
      })}
      <div class="filters">
        ${select("f-cat", "Occupation", D.wage_categories, state.cat)}
        ${select("f-area", "Area", areas.map((a) => ({ value: a, label: areaLabel(a) })), state.area)}
      </div>
      <div class="kpis" id="kpis"></div>
      <div class="grid">
        ${card("wage-areas", SRC)}
        ${card("wage-real", { ...SRC, size: "half" })}
        ${card("wage-occupations", { ...SRC, size: "half" })}
      </div>
      ${about([
        "Areas follow SCPR's classification by the currency in circulation: <b>SYP areas</b> use the Syrian pound; <b>TL areas</b> (north-west) mainly use the Turkish lira; <b>AA areas</b> are those under the Autonomous Administration in the north-east. All wages are expressed in Syrian pounds.",
        "Wages against prices: both series are set to 100 in the first month with data. Prices are the national CPI (all commodities); a regional CPI matching each area of control is not published, so the comparison is an approximation.",
        "Real change = nominal wage change deflated by the national CPI.",
        "Wages are in <b>old</b> Syrian pounds, as SCPR still reports them (the January 2026 redenomination made 100 old pounds = 1 new pound).",
        "From May 2026 SCPR publishes wages in a redesigned table; the jump in several occupations at that point may partly reflect a change of method.",
      ])}`;

    root.querySelector("#f-cat").addEventListener("change", (e) => { state.cat = e.target.value; this.update(); });
    root.querySelector("#f-area").addEventListener("change", (e) => { state.area = e.target.value; this.update(); });
    this.update();
  },

  update() {
    const t = tokens();
    const { cat, area } = state;
    const color = (a) => t[AREAS[a]?.token ?? "neutral"];
    const s = wageSeries(cat, area).filter((p) => p.v != null);
    if (!s.length) return;
    const last = s.at(-1), first = s[0];
    const yearAgo = s.find((p) => p.date.slice(0, 7) === `${+last.date.slice(0, 4) - 1}${last.date.slice(4, 7)}`);
    const real = (a, b) => (CPI[a.date] && CPI[b.date] ? ((b.v / CPI[b.date]) / (a.v / CPI[a.date]) - 1) * 100 : null);

    /* KPIs */
    const nom12 = yearAgo ? change(yearAgo.v, last.v) : null;
    const real12 = yearAgo ? real(yearAgo, last) : null;
    const realAll = real(first, last);
    document.getElementById("kpis").innerHTML = [
      kpi({ label: "Average monthly wage", value: int(last.v), unit: " old SYP", foot: `${areaLabel(area)}, ${month(last.date)}` }),
      kpi({ label: "Nominal change, 12 months", value: pct(nom12), foot: "before inflation" }),
      kpi({ label: "Real change, 12 months", value: pct(real12), delta: real12, deltaText: real12 > 0 ? "gained" : "lost",
        tone: "up-good", foot: "purchasing power" }),
      kpi({ label: `Real change since ${month(first.date)}`, value: pct(realAll), delta: realAll,
        deltaText: realAll > 0 ? "gained" : "lost", tone: "up-good", foot: "purchasing power" }),
    ].join("");

    /* 1 — wage by area */
    const x = D.wage_records.map((r) => r.date);
    const areas = ORDER.filter((a) => D.wage_records.some((r) => r[cat]?.[a] != null));
    const lines = areas.map((a) => ({ x, y: wageSeries(cat, a).map((p) => p.v), name: areaLabel(a), color: color(a), a }));
    renderCard("wage-areas", {
      title: `Average monthly wage — ${cat}`,
      subtitle: "Old Syrian pounds (SYP), nominal",
      legend: lines.map((l) => ({ name: l.name, color: l.color })),
      traces: lines.map((l) => line(l.x, l.y, {
        name: l.name, color: l.color, width: l.a === area ? 3 : 1.75,
        hover: `${l.name}: %{y:,.0f} SYP<extra></extra>`,
      })),
      layout: (() => {
        const brk = breakMarker(t, x);
        return layout({ height: 360, xaxis: monthAxis(), yaxis: { tickformat: "~s" }, margin: { r: 150, t: 20 },
          shapes: brk.shapes ?? [], annotations: [...endLabels(lines, 320), ...(brk.annotations ?? [])] });
      })(),
      table: { columns: ["Month", ...lines.map((l) => l.name)], rows: x.map((d, i) => [d.slice(0, 7), ...lines.map((l) => l.y[i])]) },
    });

    /* 3 — occupations compared, latest month */
    const latestRec = D.wage_records.at(-1);
    const occ = D.wage_categories
      .map((c) => ({ c, v: latestRec[c]?.[area] ?? null }))
      .filter((d) => d.v != null)
      .sort((a, b) => a.v - b.v);
    renderCard("wage-occupations", {
      title: "Wages by occupation",
      subtitle: `${areaLabel(area)} · ${month(latestRec.date)} · old SYP per month`,
      note: `Highlighted: ${cat}.`,
      traces: [bars(occ.map((d) => d.c), occ.map((d) => d.v), {
        horizontal: true, color: occ.map((d) => (d.c === cat ? color(area) : t.muted)),
        text: occ.map((d) => short(d.v)), hover: "%{y}: %{x:,.0f} SYP<extra></extra>",
      })],
      layout: layout({ height: 300, hovermode: "closest", bargap: 0.3,
        xaxis: { tickformat: "~s", showgrid: true, gridcolor: t.grid, showline: false, ticks: "" },
        yaxis: { showgrid: false, rangemode: "normal", tickfont: { color: t.ink } }, margin: { r: 48 } }),
      table: { columns: ["Occupation", "Monthly wage (SYP)"], rows: occ.slice().reverse().map((d) => [d.c, d.v]) },
    });
    /* 2 — wage vs prices, indexed to first common month = 100 */
    const pts = wageSeries(cat, area).filter((p) => p.v != null && CPI[p.date] != null);
    const base = pts[0];
    if (!base) return; // no month with both a wage and a CPI value
    const wIdx = pts.map((p) => (p.v / base.v) * 100);
    const pIdx = pts.map((p) => (CPI[p.date] / CPI[base.date]) * 100);
    const px = pts.map((p) => p.date);
    // Prices: dashed neutral, as the national CPI is drawn in the Prices view. The wage keeps its
    // area colour; "Whole of Syria" is itself neutral, so there it takes the ink colour instead.
    const pair = [
      { x: px, y: pIdx, name: "Prices", color: t.neutral, dash: "dot" },
      { x: px, y: wIdx, name: "Wage", color: area === WHOLE ? t.ink : color(area) },
    ];
    renderCard("wage-real", {
      title: "Wages against prices",
      subtitle: `${cat}, ${areaLabel(area)} · index, ${base ? month(base.date) : ""} = 100`,
      legend: pair.map((l) => ({ name: l.name, color: l.color, shape: l.dash ? "dash" : "line" })),
      note: "When the wage line is below the prices line, the wage buys less than it did at the start.",
      traces: pair.map((l) => line(l.x, l.y, { name: l.name, color: l.color, dash: l.dash, width: l.dash ? 1.75 : 2.5, hover: `${l.name}: %{y:.0f}<extra></extra>` })),
      layout: (() => {
        const brk = breakMarker(t, px);
        return layout({ height: 300, xaxis: { ...monthAxis(), nticks: 5 }, margin: { r: 70, t: 20 },
          shapes: brk.shapes ?? [], annotations: [...endLabels(pair, 260), ...(brk.annotations ?? [])] });
      })(),
      table: { columns: ["Month", "Wage index", "Price index"], rows: pts.map((p, i) => [p.date.slice(0, 7), +wIdx[i].toFixed(1), +pIdx[i].toFixed(1)]) },
    });
  },
};
