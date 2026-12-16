// People — population, health, labour and conflict (World Bank WDI + PSC labour force survey).
import { loadJSON } from "../lib/data.js";
import { layout, yearAxis, line, bars, zeroLine, endLabels, tokens, withGaps } from "../lib/charts.js";
import { viewHeader, kpi, card, renderCard, about } from "../lib/ui.js";
import { fixed, short } from "../lib/format.js";

const WB = { source: "World Bank WDI", sourceUrl: "https://data.worldbank.org/country/syrian-arab-republic" };
const PSC = { source: "PSC labour force survey", sourceUrl: "https://psc.gov.sy/site/arabic/index.php?node=55148&cat=14938" };
let W, P;

const series = (code) => W.indicators[code]?.series ?? [];
const last = (code) => series(code).at(-1) ?? [null, null];

// id → [indicator, title, subtitle, transform, hover format, chart kind]
const SMALL = [
  ["pop", "SP.POP.TOTL", "Population", "Millions, mid-year estimate", (v) => v / 1e6, ".2f", "line"],
  ["popgrowth", "SP.POP.GROW", "Population growth", "% per year", (v) => v, "+.1f", "bars"],
  ["netmig", "SM.POP.NETM", "Net migration", "Thousands of people (arrivals minus departures)", (v) => v / 1e3, "+,.0f", "bars"],
  ["life", "SP.DYN.LE00.IN", "Life expectancy at birth", "Years", (v) => v, ".1f", "line"],
  ["u5", "SH.DYN.MORT", "Under-5 mortality", "Deaths per 1,000 live births", (v) => v, ".1f", "line"],
  ["measles", "SH.IMM.MEAS", "Measles immunisation", "% of children aged 12–23 months", (v) => v, ".0f", "line"],
  ["hunger", "SN.ITK.DEFC.ZS", "Undernourishment", "% of population", (v) => v, ".1f", "line"],
  ["battle", "VC.BTL.DETH", "Battle-related deaths", "People (UCDP)", (v) => v, ",.0f", "bars"],
];

export default {
  id: "people",
  label: "People",

  async mount(root) {
    [W, P] = await Promise.all([loadJSON("worldbank.json"), loadJSON("psc.json")]);
    if (!root.isConnected) return; // the user switched view while data loaded
    root.innerHTML = `
      ${viewHeader({
        title: "Population, health and work",
        lede: "Demographic and health indicators compiled by the World Bank from UN agencies, and unemployment from the official labour force survey.",
        ...WB, latest: String(last("SP.POP.TOTL")[0]), cadenceMonths: 24,
      })}
      <div class="kpis" id="kpis"></div>
      <div class="grid">
        ${card("unemployment", PSC)}
        ${SMALL.map(([id]) => card(id, { ...WB, size: "half" })).join("")}
      </div>
      ${about([
        "Population, migration and life expectancy are modelled estimates from the UN World Population Prospects; for Syria they carry wide uncertainty.",
        "Unemployment: share of the labour force (aged 15+) without work. " + P.unemployment.note + " Rates are computed from the published counts.",
        "Battle-related deaths come from the Uppsala Conflict Data Program and count deaths in state-based armed conflict only.",
      ])}`;
    this.update();
  },

  update() {
    const t = tokens();
    const U = P.unemployment;
    const uLast = U.years.length - 1;
    document.getElementById("kpis").innerHTML = [
      kpi({ label: "Population", value: short(last("SP.POP.TOTL")[1]), foot: `${last("SP.POP.TOTL")[0]}, UN estimate` }),
      kpi({ label: "Unemployment rate", value: `${fixed(U.total[uLast])}%`, foot: `${U.years[uLast]}; women ${fixed(U.female[uLast])}%` }),
      kpi({ label: "Life expectancy", value: fixed(last("SP.DYN.LE00.IN")[1]), unit: " years", foot: String(last("SP.DYN.LE00.IN")[0]) }),
      kpi({ label: "Under-5 mortality", value: fixed(last("SH.DYN.MORT")[1]), unit: " per 1,000", foot: String(last("SH.DYN.MORT")[0]) }),
    ].join("");

    /* unemployment by sex — sex colours are the same as in the refugee pyramid */
    const gapped = (ys) => {
      const pairs = withGaps(U.years.map((y, i) => [y, ys[i]]));
      return { x: pairs.map((p) => p[0]), y: pairs.map((p) => p[1]) };
    };
    const ul = [
      { ...gapped(U.female), name: "Women", color: t.s2 },
      { ...gapped(U.total), name: "All", color: t.neutral },
      { ...gapped(U.male), name: "Men", color: t.s1 },
    ];
    renderCard("unemployment", {
      title: "Unemployment rate",
      subtitle: "% of the labour force aged 15+",
      legend: ul.map((l) => ({ name: l.name, color: l.color })),
      note: "Survey years only: 2004, 2010 and 2019 onwards. Gaps are years without a survey.",
      traces: ul.map((l) => line(l.x, l.y, { name: l.name, color: l.color, markers: true, width: l.name === "All" ? 2.5 : 1.75, hover: `${l.name}: %{y:.1f}%<extra></extra>` })),
      layout: layout({ height: 320, xaxis: yearAxis(), yaxis: { ticksuffix: "%" }, margin: { r: 70 }, annotations: endLabels(ul, 280) }),
      table: { columns: ["Year", "All (%)", "Men (%)", "Women (%)", "Unemployed (people)"],
        rows: U.years.map((y, i) => [y, U.total[i], U.male[i], U.female[i], U.unemployed[i]]) },
    });

    for (const [id, code, title, subtitle, f, fmt, kind] of SMALL) {
      const s = series(code);
      const x = s.map((p) => p[0]), y = s.map((p) => f(p[1]));
      const crosses = y.some((v) => v < 0);
      renderCard(id, {
        title, subtitle,
        traces: [kind === "line"
          ? line(x, y, { color: t.s1, hover: `%{x}: %{y:${fmt}}<extra></extra>` })
          : bars(x, y, { color: t.s1, hover: `%{x}: %{y:${fmt}}<extra></extra>` })],
        layout: layout({ height: 230, hovermode: kind === "line" ? "x unified" : "closest", xaxis: yearAxis(),
          yaxis: { rangemode: crosses ? "normal" : kind === "line" && id !== "measles" ? "normal" : "tozero" },
          shapes: crosses ? [zeroLine()] : [] }),
        table: { columns: ["Year", `${title} (${subtitle})`], rows: s.map((p) => [p[0], +f(p[1]).toFixed(2)]) },
      });
    }
  },
};
