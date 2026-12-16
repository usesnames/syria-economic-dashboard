// Prices — SCPR consumer price index by governorate and commodity group.
import { loadJSON } from "../lib/data.js";
import { layout, monthAxis, yearAxis, line, bars, zeroLine, endLabels, tokens } from "../lib/charts.js";
import { viewHeader, select, kpi, card, renderCard, about } from "../lib/ui.js";
import { month, monthFull, pct, change, fixed } from "../lib/format.js";

const SRC = { source: "SCPR monthly bulletins", sourceUrl: "https://scpr-syria.org/publications/bulletins/" };
const PSC = { source: "Planning and Statistics Commission", sourceUrl: "https://psc.gov.sy/EG8/Studies/inflation-2010-2025.pdf" };
const BOTH = { source: "SCPR; PSC", sourceUrl: SRC.sourceUrl };
const NATIONAL = "SYRIA";
const ALL = "All commodities";
const state = { region: NATIONAL, commodity: ALL };
let D, P; // SCPR data, PSC (official) data

const regionLabel = (g) => (g === NATIONAL ? "Syria (national)" : g);

/** [{date, v}] for one region × commodity, nulls dropped. */
function series(region, commodity) {
  return D.records.map((r) => ({ date: r.date, v: r[commodity]?.[region] ?? null }));
}

/** Year-on-year % change at the last month where both ends exist. */
function latestYoY(region, commodity) {
  const s = series(region, commodity);
  for (let i = s.length - 1; i >= 12; i--) {
    if (s[i].v != null && s[i - 12].v != null) return { date: s[i].date, v: change(s[i - 12].v, s[i].v) };
  }
  return null;
}

export default {
  id: "prices",
  label: "Prices",

  async mount(root) {
    [D, P] = await Promise.all([loadJSON("scpr.json"), loadJSON("psc.json")]);
    if (!root.isConnected) return; // the user switched view while data loaded
    root.innerHTML = `
      ${viewHeader({
        title: "Consumer prices",
        lede: "How fast prices are rising across Syria's 14 governorates, by commodity group. Index values are relative to the 2021 average (2021 = 100), so 300 means prices have tripled since then.",
        ...SRC, latest: D.latest,
      })}
      <div class="filters">
        ${select("f-region", "Governorate", D.governorates.map((g) => ({ value: g, label: regionLabel(g) })), state.region)}
        ${select("f-commodity", "Commodity group", D.commodities, state.commodity)}
      </div>
      <div class="kpis" id="kpis"></div>
      <div class="grid">
        ${card("cpi-index", SRC)}
        ${card("cpi-mom", SRC)}
        ${card("cpi-by-gov", { ...SRC, size: "half" })}
        ${card("cpi-by-commodity", { ...SRC, size: "half" })}
        ${card("cpi-sources", { ...BOTH, size: "half" })}
        ${card("cpi-official", { ...PSC, size: "half" })}
      </div>
      ${about([
        "SCPR compiles the CPI from its own monthly price survey; it is the only regularly published sub-national CPI for Syria. The official Central Bureau of Statistics CPI is published irregularly.",
        "Monthly change is the % change on the previous month; annual inflation compares a month with the same month a year earlier.",
        Object.keys(D.estimated || {}).length
          ? `Estimated months (marked with an open circle): ${Object.entries(D.estimated).map(([d, how]) => `${monthFull(d)} — ${how}`).join("; ")}.`
          : "",
        "Official prices: the Planning and Statistics Commission (formerly the Central Bureau of Statistics) publishes a national CPI (2010 = 100) in its Statistical Abstract and its study “Inflation in Syria 2010–2025”. The two measures diverge in 2025: the official index fell as the pound strengthened, while SCPR recorded rising prices.",
        "The dashboard's data pipeline extracts the tables from SCPR's PDF bulletins every week.",
      ].filter(Boolean))}`;

    root.querySelector("#f-region").addEventListener("change", (e) => { state.region = e.target.value; this.update(); });
    root.querySelector("#f-commodity").addEventListener("change", (e) => { state.commodity = e.target.value; this.update(); });
    this.update();
  },

  update() {
    const t = tokens();
    const { region, commodity } = state;
    const s = series(region, commodity);
    const valid = s.filter((p) => p.v != null);
    if (!valid.length) return;
    const last = valid.at(-1), first = valid[0];
    const prevIdx = s.findIndex((p) => p.date === last.date) - 1;
    const prev = s[prevIdx]?.v;
    const yoy = latestYoY(region, commodity);
    const what = commodity === ALL ? regionLabel(region) : `${commodity}, ${regionLabel(region)}`;

    /* KPIs */
    document.getElementById("kpis").innerHTML = [
      kpi({ label: "Price index (2021 = 100)", value: String(last.v), foot: month(last.date) }),
      kpi({ label: "Monthly inflation", value: pct(change(prev, last.v)), foot: `in ${month(last.date)}`,
        delta: change(prev, last.v), deltaText: change(prev, last.v) > 0 ? "prices up" : "prices down", tone: "up-bad" }),
      kpi({ label: "Annual inflation", value: yoy ? pct(yoy.v) : "—", foot: yoy ? `${month(yoy.date)} vs a year earlier` : "not enough data" }),
      kpi({ label: `Change since ${month(first.date)}`, value: pct(change(first.v, last.v), 0),
        foot: `prices ×${fixed(last.v / first.v, 2)}` }),
    ].join("");

    /* 1 — index over time: selected region vs national */
    const x = s.map((p) => p.date);
    const showNat = region !== NATIONAL;
    const nat = series(NATIONAL, commodity).map((p) => p.v);
    const est = Object.keys(D.estimated || {});
    const estPts = s.filter((p) => est.includes(p.date) && p.v != null);
    const lines = [
      ...(showNat ? [{ x, y: nat, name: "Syria", color: t.neutral }] : []),
      { x, y: s.map((p) => p.v), name: showNat ? region : "Syria", color: t.s1 },
    ];
    renderCard("cpi-index", {
      title: `Consumer price index — ${what}`,
      subtitle: "Index, 2021 average = 100",
      legend: lines.map((l) => ({ name: l.name, color: l.color })),
      note: estPts.length ? "○ Estimated month (see “About this data”)." : "",
      traces: [
        ...lines.map((l) => line(l.x, l.y, { name: l.name, color: l.color, width: l.color === t.s1 ? 2.5 : 1.75, hover: `${l.name}: %{y}<extra></extra>` })),
        { type: "scatter", mode: "markers", x: estPts.map((p) => p.date), y: estPts.map((p) => p.v), hoverinfo: "skip",
          marker: { size: 8, color: t.surface, line: { color: t.s1, width: 2 } } },
      ],
      layout: layout({ height: 360, xaxis: monthAxis(), margin: { r: 110 }, annotations: endLabels(lines, 320) }),
      table: {
        columns: ["Month", showNat ? `${region}` : "Syria", ...(showNat ? ["Syria"] : [])],
        rows: s.map((p, i) => [p.date.slice(0, 7), p.v, ...(showNat ? [nat[i]] : [])]),
      },
    });

    /* 2 — monthly inflation, diverging */
    const mom = s.slice(1).map((p, i) => ({ date: p.date, v: p.v != null && s[i].v != null ? change(s[i].v, p.v) : null }));
    renderCard("cpi-mom", {
      title: `Monthly inflation — ${what}`,
      subtitle: "% change on previous month",
      legend: [{ name: "Prices rose", color: t.up, shape: "square" }, { name: "Prices fell", color: t.down, shape: "square" }],
      traces: [bars(mom.map((p) => p.date), mom.map((p) => p.v), {
        color: mom.map((p) => (p.v >= 0 ? t.up : t.down)), hover: "%{y:+.1f}%<extra></extra>",
      })],
      layout: layout({ height: 280, xaxis: monthAxis(), yaxis: { ticksuffix: "%", rangemode: "normal" }, shapes: [zeroLine()] }),
      table: { columns: ["Month", "Monthly change (%)"], rows: mom.map((p) => [p.date.slice(0, 7), p.v == null ? null : +p.v.toFixed(2)]) },
    });

    /* 3 — annual inflation by governorate (ranked, selection highlighted) */
    const byGov = D.governorates
      .map((g) => ({ g, y: latestYoY(g, commodity) }))
      .filter((d) => d.y)
      .sort((a, b) => a.y.v - b.y.v);
    const refDate = byGov.at(-1)?.y.date;
    renderCard("cpi-by-gov", {
      title: "Annual inflation by governorate",
      subtitle: `${commodity} · ${refDate ? month(refDate) : ""} vs a year earlier`,
      note: `Highlighted: ${regionLabel(region)}${region !== NATIONAL ? "; grey bar: national average" : ""}.`,
      traces: [bars(byGov.map((d) => regionLabel(d.g)), byGov.map((d) => d.y.v), {
        horizontal: true,
        color: byGov.map((d) => (d.g === region ? t.s1 : d.g === NATIONAL ? t.neutral : t.muted)),
        text: byGov.map((d) => (d.g === region || d.g === NATIONAL ? pct(d.y.v) : "")),
        hover: "%{y}: %{x:+.1f}%<extra></extra>",
      })],
      layout: layout({ height: 40 + byGov.length * 24, hovermode: "closest", bargap: 0.3,
        xaxis: { ticksuffix: "%", showgrid: true, gridcolor: t.grid, showline: false, ticks: "", rangemode: "tozero" },
        yaxis: { showgrid: false, rangemode: "normal", tickfont: { color: t.ink } }, margin: { r: 48 } }),
      table: { columns: ["Governorate", "Annual inflation (%)"], rows: byGov.slice().reverse().map((d) => [regionLabel(d.g), +d.y.v.toFixed(1)]) },
    });

    /* 4 — annual inflation by commodity group */
    const byCom = D.commodities
      .map((c) => ({ c, y: latestYoY(region, c) }))
      .filter((d) => d.y)
      .sort((a, b) => a.y.v - b.y.v);
    renderCard("cpi-by-commodity", {
      title: "Annual inflation by commodity group",
      subtitle: `${regionLabel(region)} · ${byCom.at(-1) ? month(byCom.at(-1).y.date) : ""} vs a year earlier`,
      note: `Highlighted: ${commodity}${commodity !== ALL ? "; grey bar: all commodities" : ""}.`,
      traces: [bars(byCom.map((d) => d.c), byCom.map((d) => d.y.v), {
        horizontal: true,
        color: byCom.map((d) => (d.c === commodity ? t.s1 : d.c === ALL ? t.neutral : t.muted)),
        text: byCom.map((d) => (d.c === commodity || d.c === ALL ? pct(d.y.v) : "")),
        hover: "%{y}: %{x:+.1f}%<extra></extra>",
      })],
      layout: layout({ height: 40 + Math.max(byGov.length, byCom.length) * 24, hovermode: "closest", bargap: 0.3,
        xaxis: { ticksuffix: "%", showgrid: true, gridcolor: t.grid, showline: false, ticks: "", rangemode: "tozero" },
        yaxis: { showgrid: false, rangemode: "normal", tickfont: { color: t.ink } }, margin: { r: 48 } }),
      table: { columns: ["Commodity group", "Annual inflation (%)"], rows: byCom.slice().reverse().map((d) => [d.c, +d.y.v.toFixed(1)]) },
    });

    this.officialCards(t);
  },

  /** National CPI: SCPR vs the official (PSC) index, and official inflation since 2012. */
  officialCards(t) {
    const S = P.inflation_study;
    if (S) {
      // SCPR: average the national monthly index over complete quarters
      const byQ = {};
      for (const r of D.records) {
        const v = r[ALL]?.[NATIONAL];
        if (v != null) (byQ[`Q${Math.ceil(+r.date.slice(5, 7) / 3)}-${r.date.slice(0, 4)}`] ??= []).push(v);
      }
      const scpr = Object.entries(byQ).filter(([, v]) => v.length === 3).map(([k, v]) => [k, v.reduce((a, b) => a + b) / 3]);
      const base = scpr[0][0];
      const psc = S.quarters.slice(S.quarters.indexOf(base)).map((k) => [k, S.quarterly_cpi[S.quarters.indexOf(k)]]);
      const qDate = (k) => `${k.slice(3)}-${String((+k[1] - 1) * 3 + 2).padStart(2, "0")}-15`;
      const indexed = (pts) => pts.map(([k, v]) => [k, (v / pts[0][1]) * 100]);
      const lines = [
        ["Official (PSC)", t.s2, indexed(psc)],
        ["SCPR", t.s1, indexed(scpr)],
      ].map(([name, color, pts]) => ({ name, color, pts, x: pts.map(([k]) => qDate(k)), y: pts.map(([, v]) => v) }));
      const quarters = [...new Set([...psc, ...scpr].map(([k]) => k))].sort((a, b) => qDate(a).localeCompare(qDate(b)));
      const val = (pts, k) => pts.find(([q]) => q === k)?.[1];
      renderCard("cpi-sources", {
        title: "Two measures of consumer prices",
        subtitle: `Syria, quarterly average · index, ${base.replace("-", " ")} = 100`,
        legend: lines.map((l) => ({ name: l.name, color: l.color })),
        note: "Both are national consumer price indices, compiled from different price surveys.",
        traces: lines.map((l) => line(l.x, l.y, { name: l.name, color: l.color, markers: true, hover: `${l.name}: %{y:.0f}<extra></extra>` })),
        layout: layout({ height: 300, xaxis: { ...monthAxis(), tickformat: "%Y", dtick: "M12" }, margin: { r: 100 }, annotations: endLabels(lines, 260) }),
        table: { columns: ["Quarter", "Official (PSC), index", "SCPR, index"],
          rows: quarters.map((k) => [k, val(lines[0].pts, k)?.toFixed(1) ?? null, val(lines[1].pts, k)?.toFixed(1) ?? null]) },
      });
    }

    const infl = P.cpi_annual.inflation;
    renderCard("cpi-official", {
      title: "Official annual inflation",
      subtitle: "% change in the yearly average consumer price index",
      legend: [{ name: "Prices rose", color: t.up, shape: "square" }, { name: "Prices fell", color: t.down, shape: "square" }],
      traces: [bars(infl.map((p) => p[0]), infl.map((p) => p[1]), {
        color: infl.map((p) => (p[1] >= 0 ? t.up : t.down)), hover: "%{x}: %{y:+.1f}%<extra></extra>",
      })],
      layout: layout({ height: 300, hovermode: "closest", xaxis: { ...yearAxis(), dtick: 2 }, yaxis: { ticksuffix: "%", rangemode: "normal" }, shapes: [zeroLine()] }),
      table: { columns: ["Year", "Annual inflation (%)", "CPI (2010 = 100)"],
        rows: infl.map(([y, v]) => [y, v, P.cpi_annual.index.find((p) => p[0] === y)?.[1] ?? null]) },
    });
  },
};
