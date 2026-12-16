// Markets — WFP retail prices of reference items and exchange rates (WFP + PSC).
import { loadJSON } from "../lib/data.js";
import { layout, monthAxis, line, endLabels, tokens } from "../lib/charts.js";
import { viewHeader, kpi, card, renderCard, about } from "../lib/ui.js";
import { month, pct, change, fixed } from "../lib/format.js";

const WFP = { source: "WFP via HDX", sourceUrl: "https://data.humdata.org/dataset/wfp-food-prices-for-syrian-arab-republic" };
const FX = { source: "PSC inflation study; WFP", sourceUrl: "https://psc.gov.sy/EG8/Studies/inflation-2010-2025.pdf" };
const BREAD = "Bread, bakery (1.1 kg bundle)";
const WAGE = "Daily wage, unskilled labour";
let D, P;

/** Quarter "Q3-2024" → mid-quarter date */
const qDate = (q) => `${q.slice(3)}-${String((+q[1] - 1) * 3 + 2).padStart(2, "0")}-15`;

export default {
  id: "markets",
  label: "Markets",

  async mount(root) {
    [D, P] = await Promise.all([loadJSON("wfp.json"), loadJSON("psc.json")]);
    if (!root.isConnected) return; // the user switched view while data loaded
    const items = Object.keys(D.items).filter((k) => k !== WAGE);
    root.innerHTML = `
      ${viewHeader({
        title: "Market prices and the exchange rate",
        lede: "What everyday items cost in Syrian markets (national median across the markets WFP monitors) and what the Syrian pound is worth against the US dollar. All amounts are in <b>new Syrian pounds</b> (since January 2026, 1 new pound = 100 old pounds).",
        ...WFP, latest: D.latest, cadenceMonths: 3,
      })}
      <div class="kpis" id="kpis"></div>
      <div class="grid">
        ${card("fx", FX)}
        ${card("bread-wage", { ...WFP, size: "half" })}
        ${card("wage-day", { ...WFP, size: "half" })}
        ${items.map((k, i) => card(`item-${i}`, { ...WFP, size: "half" })).join("")}
      </div>
      ${about([
        "Prices are the median across all markets reporting in a month; months covered by fewer than 20 markets are left out.",
        "Exchange rate: quarterly average reported by the Planning and Statistics Commission (converted to new pounds), and the monthly rate WFP uses to convert its price data to US$, which moves in steps.",
        "Bread: the bakery price was set by the government under the subsidy system; its rise in 2025 reflects the reform of bread subsidies.",
      ])}`;
    this.items = items;
    this.update();
  },

  update() {
    const t = tokens();
    const x = D.months;
    const li = x.indexOf(D.latest);
    const ago = x.indexOf(`${+D.latest.slice(0, 4) - 1}${D.latest.slice(4)}`);
    const at = (k, i) => D.items[k][i];
    const breadPerWage = x.map((_, i) => (at(WAGE, i) && at(BREAD, i) ? at(WAGE, i) / at(BREAD, i) : null));
    const S = P.inflation_study;
    const fxPsc = S ? S.quarters.map((q, i) => [qDate(q), S.quarterly_fx_old_syp[i] / 100, q]).filter((p) => p[1]) : [];
    const fxLast = fxPsc.at(-1);

    document.getElementById("kpis").innerHTML = [
      kpi({ label: "Bread, bakery bundle", value: fixed(at(BREAD, li), 0), unit: " SYP", foot: `${month(D.latest)}; ${pct(change(at(BREAD, ago), at(BREAD, li)), 0)} in a year` }),
      kpi({ label: "Daily wage, unskilled labour", value: fixed(at(WAGE, li), 0), unit: " SYP", foot: `${month(D.latest)}; ${pct(change(at(WAGE, ago), at(WAGE, li)), 0)} in a year` }),
      kpi({ label: "A day's wage buys", value: fixed(breadPerWage[li], 0), unit: " bread bundles", foot: ago >= 0 && breadPerWage[ago] ? `${fixed(breadPerWage[ago], 0)} a year earlier` : "" }),
      kpi({ label: "US dollar", value: fxLast ? fixed(fxLast[1], 0) : "—", unit: " SYP", foot: fxLast ? `quarterly average, ${fxLast[2].replace("-", " ")} (PSC)` : "" }),
    ].join("");

    /* exchange rate, two sources, same unit */
    const wfpFx = { x, y: D.exchange_rate, name: "WFP conversion rate", color: t.s3 };
    const pscFx = { x: fxPsc.map((p) => p[0]), y: fxPsc.map((p) => p[1]), name: "PSC quarterly average", color: t.s2 };
    renderCard("fx", {
      title: "Syrian pounds per US dollar",
      subtitle: "New Syrian pounds (old pounds ÷ 100)",
      legend: [pscFx, wfpFx].map((l) => ({ name: l.name, color: l.color })),
      traces: [
        line(pscFx.x, pscFx.y, { name: pscFx.name, color: t.s2, markers: true, hover: "PSC: %{y:,.1f}<extra></extra>" }),
        { ...line(wfpFx.x, wfpFx.y, { name: wfpFx.name, color: t.s3, hover: "WFP: %{y:,.1f}<extra></extra>" }), line: { color: t.s3, width: 2, shape: "hv" } },
      ],
      layout: layout({ height: 340, xaxis: monthAxis(), margin: { r: 150 }, annotations: endLabels([pscFx, wfpFx], 300) }),
      table: { columns: ["Period", "SYP per US$ (new pounds)", "Source"],
        rows: [...fxPsc.map((p) => [p[2], +p[1].toFixed(2), "PSC"]), ...x.map((d, i) => [d.slice(0, 7), D.exchange_rate[i], "WFP"])] },
    });

    renderCard("bread-wage", {
      title: "Bread a day's wage can buy",
      subtitle: "Daily unskilled wage ÷ price of a 1.1 kg bakery bundle",
      traces: [line(x, breadPerWage, { color: t.s1, hover: "%{y:.0f} bundles<extra></extra>" })],
      layout: layout({ height: 260, xaxis: monthAxis() }),
      table: { columns: ["Month", "Bundles per daily wage"], rows: x.map((d, i) => [d.slice(0, 7), breadPerWage[i] == null ? null : +breadPerWage[i].toFixed(1)]) },
    });

    const small = (id, key) => renderCard(id, {
      title: key.replace(/\s*\(.*\)$/, ""),
      subtitle: `${(key.match(/\((.*)\)$/) || [, "per day"])[1]} · new SYP, national median`,
      traces: [line(x, D.items[key], { color: t.s1, hover: "%{y:,.1f} SYP<extra></extra>" })],
      layout: layout({ height: 240, xaxis: monthAxis() }),
      table: { columns: ["Month", `${key} (SYP)`], rows: x.map((d, i) => [d.slice(0, 7), D.items[key][i]]) },
    });
    small("wage-day", WAGE);
    this.items.forEach((k, i) => small(`item-${i}`, k));
  },
};
