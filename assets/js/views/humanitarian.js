// Conflict & aid — HDX HAPI: ACLED conflict events, HNO people in need,
// FTS appeal funding and CHIRPS rainfall.
import { loadJSON } from "../lib/data.js";
import { layout, monthAxis, yearAxis, line, bars, endLabels, tokens, fade } from "../lib/charts.js";
import { viewHeader, segmented, bindSegmented, kpi, card, renderCard, about } from "../lib/ui.js";
import { month, short, usd, int, change, pct, fixed } from "../lib/format.js";

const HAPI = { source: "HDX HAPI", sourceUrl: "https://data.humdata.org/hapi" };
const ACLED = { source: "ACLED via HDX HAPI", sourceUrl: "https://acleddata.com/" };
const FTS = { source: "OCHA FTS via HDX HAPI", sourceUrl: "https://fts.unocha.org/countries/218/summary/2026" };
const HNO = { source: "OCHA HNO via HDX HAPI", sourceUrl: "https://humanitarianaction.info/" };
const RAIN = { source: "CHIRPS via HDX HAPI", sourceUrl: "https://www.chc.ucsb.edu/data/chirps" };
const state = { range: "24" };
let D;

const sum = (a) => a.reduce((s, v) => s + (v ?? 0), 0);

export default {
  id: "humanitarian",
  label: "Conflict & aid",

  async mount(root) {
    D = await loadJSON("hapi.json");
    if (!root.isConnected) return; // the user switched view while data loaded
    root.innerHTML = `
      ${viewHeader({
        title: "Conflict, needs and aid",
        lede: "Violence recorded across Syria, how many people need humanitarian help, how much of the aid appeals is funded, and rainfall, which drives harvests and food prices.",
        ...HAPI, latest: D.conflict.months.at(-1), cadenceMonths: 2,
      })}
      <div class="filters">
        ${segmented("f-range", "Period for monthly conflict charts", [{ value: "24", label: "Last 24 months" }, { value: "all", label: "Since 2017" }], state.range)}
      </div>
      <div class="kpis" id="kpis"></div>
      <div class="grid">
        ${card("conflict-fatal", ACLED)}
        ${card("conflict-events", { ...ACLED, size: "half" })}
        ${card("conflict-gov", { ...ACLED, size: "half" })}
        ${card("funding", FTS)}
        ${card("needs", { ...HNO, size: "half" })}
        ${card("rain-seasons", { ...RAIN, size: "half" })}
        ${card("rain-monthly", RAIN)}
      </div>
      ${about([
        "Conflict data come from ACLED (Armed Conflict Location &amp; Event Data), compiled from news and local sources and aggregated by OCHA. <b>Political violence</b> covers battles, explosions and remote violence, and violence against civilians; <b>events targeting civilians</b> are a subset of it. Counts depend on reporting and are revised.",
        "People in need: intersectoral total from the Humanitarian Needs Overview. The breakdown by sector is the latest one published through HAPI; sectors overlap, so they do not add up to the total.",
        "Funding: requirements and funding of the Syria humanitarian response plans and flash appeals (e.g. the 2023 earthquake appeal), from OCHA's Financial Tracking Service. Funding outside appeals and the regional refugee plan (3RP) are not included. The current year is still being funded.",
        "Rainfall: satellite-based CHIRPS estimates, averaged across governorates. Seasons run from October to September; the long-term average is the provider's reference period.",
        "Internally displaced people tracked monthly by IOM are shown in the Refugees view.",
      ])}`;
    bindSegmented(root, "f-range", (v) => { state.range = v; this.update(); });
    this.update();
  },

  update() {
    const t = tokens();
    const C = D.conflict, F = D.funding, N = D.needs, R = D.rainfall;

    /* KPIs */
    const f12 = sum(C.violence_fatalities.slice(-12)), fPrev = sum(C.violence_fatalities.slice(-24, -12));
    const d12 = change(fPrev, f12);
    const fi = F.years.length - 1;
    const share = (F.funding_usd[fi] / F.requirements_usd[fi]) * 100;
    const valid = R.seasons.filter((s) => s.pct_of_average != null);
    const season = R.seasons.at(-1), lastFull = valid.filter((s) => s.complete).at(-1);
    const dry = valid.filter((s) => s.complete).reduce((a, b) => (b.pct_of_average < a.pct_of_average ? b : a), valid[0]);
    document.getElementById("kpis").innerHTML = [
      kpi({ label: "Deaths in political violence, 12 months", value: int(f12),
        foot: `${month(C.months.at(-12))}–${month(C.months.at(-1))}`, delta: d12, tone: "up-bad",
        deltaText: `${pct(d12, 0)} vs previous 12 months` }),
      kpi({ label: "People in need of aid", value: short(N.people_in_need.at(-1)),
        foot: `${N.years.at(-1)} plan; ${short(N.people_in_need[0])} in ${N.years[0]}` }),
      kpi({ label: "Aid appeal funded", value: `${share.toFixed(0)}%`,
        foot: `${F.years[fi]} so far: ${usd(F.funding_usd[fi])} of ${usd(F.requirements_usd[fi])}` }),
      kpi({ label: "Rainfall this season", value: `${fixed(season.pct_of_average, 0)}%`, unit: " of average",
        foot: `${season.season} to ${month(R.latest_dekad)}; ${lastFull ? `${lastFull.season}: ${fixed(lastFull.pct_of_average, 0)}%` : ""}` }),
    ].join("");

    /* 1 — fatalities per month */
    const n = state.range === "all" ? C.months.length : 24;
    const x = C.months.slice(-n);
    const fl = [
      { x, y: C.violence_fatalities.slice(-n), name: "All political violence", color: t.s1 },
      { x, y: C.civilian_fatalities.slice(-n), name: "Events targeting civilians", color: t.s2 },
    ];
    renderCard("conflict-fatal", {
      title: "Deaths in political violence",
      subtitle: "Reported fatalities per month",
      legend: fl.map((l) => ({ name: l.name, color: l.color })),
      note: "Events targeting civilians are a subset of all political violence.",
      traces: fl.map((l) => line(l.x, l.y, { name: l.name, color: l.color, width: l.color === t.s1 ? 2.5 : 1.75,
        hover: `${l.name}: %{y:,.0f}<extra></extra>` })),
      layout: layout({ height: 320, xaxis: monthAxis(), yaxis: { rangemode: "tozero", tickformat: "~s" }, margin: { r: 170 },
        annotations: endLabels(fl, 280) }),
      table: { columns: ["Month", "Fatalities, all political violence", "Fatalities, events targeting civilians"],
        rows: C.months.map((m, i) => [m.slice(0, 7), C.violence_fatalities[i], C.civilian_fatalities[i]]) },
    });

    /* 2 — events per month */
    const el = [
      { x, y: C.violence_events.slice(-n), name: "Political violence", color: t.s1 },
      { x, y: C.demonstrations.slice(-n), name: "Demonstrations", color: t.s3 },
    ];
    renderCard("conflict-events", {
      title: "Recorded events",
      subtitle: "Events per month",
      legend: el.map((l) => ({ name: l.name, color: l.color })),
      traces: el.map((l) => line(l.x, l.y, { name: l.name, color: l.color, hover: `${l.name}: %{y:,.0f}<extra></extra>` })),
      layout: layout({ height: 280, xaxis: { ...monthAxis(), nticks: 5 }, yaxis: { rangemode: "tozero", tickformat: "~s" } }),
      table: { columns: ["Month", "Political violence events", "Demonstrations"],
        rows: C.months.map((m, i) => [m.slice(0, 7), C.violence_events[i], C.demonstrations[i]]) },
    });

    /* 3 — by governorate, last 12 months */
    const G = C.by_governorate, g = G.rows.slice().reverse();
    renderCard("conflict-gov", {
      title: "Deaths by governorate",
      subtitle: `Political violence, ${month(G.from)}–${month(G.to)}`,
      traces: [bars(g.map((r) => r[0]), g.map((r) => r[2]), { horizontal: true, color: t.s1, text: g.map((r) => int(r[2])),
        hover: "%{y}: %{x:,.0f} deaths<extra></extra>" })],
      layout: layout({ height: 40 + g.length * 20, hovermode: "closest", bargap: 0.3,
        xaxis: { tickformat: "~s", showgrid: true, gridcolor: t.grid, showline: false, ticks: "" },
        yaxis: { showgrid: false, rangemode: "normal", tickfont: { color: t.ink } }, margin: { r: 40 } }),
      table: { columns: ["Governorate", "Events", "Fatalities"], rows: G.rows },
    });

    /* 4 — appeal funding */
    const cur = [F.years.at(-1)];
    const pctF = F.years.map((_, i) => (F.funding_usd[i] / F.requirements_usd[i]) * 100);
    renderCard("funding", {
      title: "Humanitarian appeals for Syria: required and received",
      subtitle: "Billion US$ per year",
      legend: [{ name: "Required", color: t.neutral, shape: "square" }, { name: "Received", color: t.s1, shape: "square" }],
      note: `${cur[0]} (faded): funding received so far.`,
      traces: [
        { ...bars(F.years, F.requirements_usd.map((v) => v / 1e9), { name: "Required", color: t.neutral, opacity: fade(F.years, cur),
          hover: "Required: $%{y:.2f}B<extra></extra>" }) },
        { ...bars(F.years, F.funding_usd.map((v) => v / 1e9), { name: "Received", color: t.s1, opacity: fade(F.years, cur),
          hover: "Received: $%{y:.2f}B (%{customdata:.0f}% funded)<extra></extra>" }), customdata: pctF },
      ],
      layout: layout({ height: 300, barmode: "group", bargap: 0.25, bargroupgap: 0.08, xaxis: { ...yearAxis(), dtick: 2 },
        yaxis: { tickprefix: "$", ticksuffix: "B" } }),
      table: { columns: ["Year", "Required (US$)", "Received (US$)", "Funded (%)"],
        rows: F.years.map((y, i) => [y, F.requirements_usd[i], F.funding_usd[i], +pctF[i].toFixed(1)]) },
    });

    /* 5 — people in need by sector */
    const s = N.sectors.slice().reverse();
    renderCard("needs", {
      title: "People in need, by sector",
      subtitle: `${N.sectors_year} needs overview · millions`,
      traces: [bars(s.map((r) => r[0]), s.map((r) => r[1] / 1e6), { horizontal: true, color: t.s1, text: s.map((r) => short(r[1])),
        hover: "%{y}: %{x:.1f} million<extra></extra>" })],
      layout: layout({ height: 40 + s.length * 22, hovermode: "closest", bargap: 0.3,
        xaxis: { ticksuffix: "M", showgrid: true, gridcolor: t.grid, showline: false, ticks: "" },
        yaxis: { showgrid: false, rangemode: "normal", tickfont: { color: t.ink } }, margin: { r: 44 } }),
      table: { columns: ["Sector", `People in need (${N.sectors_year})`], rows: N.sectors },
    });

    /* 6 — rainy seasons vs average */
    const S = R.seasons;
    renderCard("rain-seasons", {
      title: "Rainfall by season",
      subtitle: "% of the long-term average, October–September",
      note: `Faded: ${S.at(-1).season}, season to date.${dry ? ` Driest recent season: ${dry.season}.` : ""}`,
      traces: [bars(S.map((v) => v.season), S.map((v) => v.pct_of_average), { color: t.s1,
        opacity: S.map((v) => (v.complete ? 1 : 0.4)), text: S.map((v) => `${fixed(v.pct_of_average, 0)}%`),
        hover: "%{x}: %{y:.0f}% of average<extra></extra>" })],
      layout: layout({ height: 280, hovermode: "closest", xaxis: { type: "category" }, yaxis: { ticksuffix: "%", rangemode: "tozero" },
        shapes: [{ type: "line", xref: "paper", x0: 0, x1: 1, y0: 100, y1: 100, line: { color: t.ink3, width: 1, dash: "dot" } }],
        annotations: [{ xref: "paper", x: 0, y: 100, yanchor: "bottom", xanchor: "left", showarrow: false,
          text: "average", font: { size: 11, color: t.ink2 } }] }),
      table: { columns: ["Season", "Rainfall (mm)", "Long-term average (mm)", "% of average", "Complete season"],
        rows: S.map((v) => [v.season, v.rain_mm, v.lta_mm, v.pct_of_average, v.complete ? "yes" : "to date"]) },
    });

    /* 7 — monthly rainfall vs average */
    renderCard("rain-monthly", {
      title: "Monthly rainfall",
      subtitle: "Millimetres, national average across governorates",
      legend: [{ name: "Rainfall", color: t.s1, shape: "square" }, { name: "Long-term average", color: t.neutral, shape: "dash" }],
      traces: [
        bars(R.months, R.rain_mm, { name: "Rainfall", color: t.s1, hover: "Rainfall: %{y:.0f} mm<extra></extra>" }),
        line(R.months, R.lta_mm, { name: "Long-term average", color: t.neutral, dash: "dot", width: 1.75, hover: "Average: %{y:.0f} mm<extra></extra>" }),
      ],
      layout: layout({ height: 280, xaxis: monthAxis(), yaxis: { ticksuffix: " mm" } }),
      table: { columns: ["Month", "Rainfall (mm)", "Long-term average (mm)"], rows: R.months.map((m, i) => [m.slice(0, 7), R.rain_mm[i], R.lta_mm[i]]) },
    });
  },
};
