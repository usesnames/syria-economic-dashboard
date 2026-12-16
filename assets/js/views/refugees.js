// Refugees & returns — UNHCR Refugee Data Finder + Operational Data Portal.
import { loadJSON } from "../lib/data.js";
import { layout, yearAxis, monthAxis, line, bars, tokens, fade } from "../lib/charts.js";
import { viewHeader, kpi, card, renderCard, about } from "../lib/ui.js";
import { short, month, monthFull } from "../lib/format.js";

const SRC = { source: "UNHCR", sourceUrl: "https://www.unhcr.org/refugee-statistics/" };
const ODP = { source: "UNHCR Syria data portal", sourceUrl: "https://data.unhcr.org/en/country/syr" };
const DTM = { source: "IOM DTM via HDX HAPI", sourceUrl: "https://dtm.iom.int/syrian-arab-republic" };
let D, I; // UNHCR; IOM displacement tracking (optional)

/** Insert nulls for months missing from a monthly series, so gaps show as gaps. */
function fillMonths(pairs) {
  if (!pairs.length) return [];
  const out = [];
  const byKey = Object.fromEntries(pairs);
  let [y, m] = pairs[0][0].split("-").map(Number);
  const [ly, lm] = pairs.at(-1)[0].split("-").map(Number);
  while (y < ly || (y === ly && m <= lm)) {
    const k = `${y}-${String(m).padStart(2, "0")}-01`;
    out.push([k, byKey[k] ?? null]);
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}

export default {
  id: "refugees",
  label: "Refugees",

  async mount(root) {
    [D, I] = await Promise.all([loadJSON("unhcr.json"), loadJSON("hapi.json").then((h) => h.idps).catch(() => null)]);
    if (!root.isConnected) return; // the user switched view while data loaded
    root.innerHTML = `
      ${viewHeader({
        title: "Refugees, displacement and returns",
        lede: "Syrians living as refugees abroad or displaced inside the country, and the returns recorded since the change of government in December 2024.",
        ...SRC, latest: String(D.latest_year), cadenceMonths: 24,
        extra: D.returns_since_2024 ? `<span>Returns data as of ${monthFull(D.returns_since_2024.as_of)}</span>` : "",
      })}
      <div class="kpis" id="kpis"></div>
      <div class="grid">
        ${card("ref-annual", { ...SRC, size: "half" })}
        ${card("idp-annual", { ...SRC, size: "half" })}
        ${card("returns-annual", SRC)}
        ${card("hosts", { ...SRC, size: "half" })}
        ${card("pyramid", { ...SRC, size: "half" })}
        ${D.returns_since_2024 ? card("returns-cum", { ...ODP, size: "half" }) + card("returns-gov", { ...ODP, size: "half" }) : ""}
        ${I ? card("idp-iom", { ...DTM, size: "half" }) + card("idp-gov", { ...DTM, size: "half" }) : ""}
      </div>
      ${about([
        "Refugees include people in refugee-like situations; asylum-seekers are counted separately and added in the host-country chart.",
        D.provisional_year ? `${D.provisional_year} figures are mid-year and provisional (shown faded).` : "",
        "Internally displaced people: UNHCR's annual figure and IOM's monthly tracking (Displacement Tracking Matrix) use different methods, so their totals differ. IOM's separate tracking of the 2025 As-Sweida displacement is not included.",
        "Annual statistics cover every host country, including Europe. The portal's returns monitoring since December 2024 is updated irregularly; the cumulative series was revised downward in September 2025.",
      ].filter(Boolean))}`;
    this.update();
  },

  update() {
    const t = tokens();
    const A = D.annual;
    const prov = D.provisional_year ? [D.provisional_year] : [];
    const li = A.years.indexOf(D.latest_year);
    const R = D.returns_since_2024;

    document.getElementById("kpis").innerHTML = [
      kpi({ label: "Refugees from Syria", value: short(A.refugees[li]), foot: `end-${D.latest_year}, all host countries` }),
      kpi({ label: "Internally displaced", value: short(A.idps[li]), foot: `end-${D.latest_year}` }),
      R ? kpi({ label: "Refugee returns since Dec 2024", value: short(R.refugee_returnees), foot: `as of ${month(R.as_of)}` })
        : kpi({ label: "Refugee returns", value: short(A.returned_refugees[li]), foot: String(D.latest_year) }),
      R ? kpi({ label: "IDP returns since Dec 2024", value: short(R.idp_returnees), foot: `as of ${month(R.idp_as_of)}` })
        : kpi({ label: "IDP returns", value: short(A.returned_idps[li]), foot: String(D.latest_year) }),
    ].join("");

    const annual = (id, key, title, subtitle) => renderCard(id, {
      title, subtitle, note: prov.length ? `Faded: ${prov[0]}, mid-year (provisional).` : "",
      traces: [bars(A.years, A[key].map((v) => v / 1e6), { color: t.s1, opacity: fade(A.years, prov), hover: "%{x}: %{y:.2f} million<extra></extra>" })],
      layout: layout({ height: 260, hovermode: "closest", xaxis: yearAxis(), yaxis: { ticksuffix: "M" } }),
      table: { columns: ["Year", title], rows: A.years.map((y, i) => [y, A[key][i]]) },
    });
    annual("ref-annual", "refugees", "Refugees from Syria", "Millions, end of year");
    annual("idp-annual", "idps", "Internally displaced people", "Millions, end of year");

    /* returns per year — refugees and IDPs side by side (same unit) */
    const from = A.years.indexOf(2015);
    const yrs = A.years.slice(from);
    renderCard("returns-annual", {
      title: "Returns per year",
      subtitle: "People returning to their place of origin",
      legend: [{ name: "Refugees returning from abroad", color: t.s1, shape: "square" }, { name: "Internally displaced returning home", color: t.s3, shape: "square" }],
      note: prov.length ? `Faded: ${prov[0]}, partial year.` : "",
      traces: [
        bars(yrs, A.returned_refugees.slice(from).map((v) => v / 1e6), { name: "Refugees", color: t.s1, opacity: fade(yrs, prov), hover: "Refugees: %{y:.2f}M<extra></extra>" }),
        bars(yrs, A.returned_idps.slice(from).map((v) => v / 1e6), { name: "IDPs", color: t.s3, opacity: fade(yrs, prov), hover: "IDPs: %{y:.2f}M<extra></extra>" }),
      ],
      layout: layout({ height: 300, barmode: "group", bargap: 0.25, bargroupgap: 0.08, xaxis: { ...yearAxis(), dtick: 1 }, yaxis: { ticksuffix: "M" } }),
      table: { columns: ["Year", "Refugee returns", "IDP returns", "Resettled to third countries"],
        rows: yrs.map((y, i) => [y, A.returned_refugees[from + i], A.returned_idps[from + i], A.resettlement[from + i]]) },
    });

    /* host countries */
    const H = D.hosts.countries.slice().reverse();
    renderCard("hosts", {
      title: "Where refugees from Syria live",
      subtitle: `End-${D.hosts.year} · refugees and asylum-seekers`,
      traces: [bars(H.map((h) => h.country), H.map((h) => h.refugees), {
        horizontal: true, color: H.map((h) => (h.iso3 ? t.s1 : t.neutral)), text: H.map((h) => short(h.refugees)),
        hover: "%{y}: %{x:,.0f}<extra></extra>",
      })],
      layout: layout({ height: 40 + H.length * 26, hovermode: "closest", bargap: 0.3,
        xaxis: { tickformat: "~s", showgrid: true, gridcolor: t.grid, showline: false, ticks: "" },
        yaxis: { showgrid: false, rangemode: "normal", tickfont: { color: t.ink } }, margin: { r: 48 } }),
      table: { columns: ["Host country", "Refugees and asylum-seekers"], rows: D.hosts.countries.map((h) => [h.country, h.refugees]) },
    });

    /* age-sex pyramid (men left, women right; sex colours shared with the unemployment chart) */
    const G = D.demographics;
    renderCard("pyramid", {
      title: "Refugees by age and sex",
      subtitle: `End-${G.year} · where age is known`,
      legend: [{ name: "Men and boys", color: t.s1, shape: "square" }, { name: "Women and girls", color: t.s2, shape: "square" }],
      traces: [
        bars(G.age_bands, G.male.map((v) => -v), { name: "Men", color: t.s1, horizontal: true, hover: "%{y} men: %{customdata:,.0f}<extra></extra>" }),
        bars(G.age_bands, G.female, { name: "Women", color: t.s2, horizontal: true, hover: "%{y} women: %{x:,.0f}<extra></extra>" }),
      ].map((tr, i) => (i === 0 ? { ...tr, customdata: G.male } : tr)),
      layout: layout({ height: 300, barmode: "relative", hovermode: "closest", bargap: 0.15,
        xaxis: { tickformat: "~s", showgrid: true, gridcolor: t.grid, showline: false, ticks: "",
          tickvals: [-1.5e6, -1e6, -0.5e6, 0, 0.5e6, 1e6, 1.5e6], ticktext: ["1.5M", "1M", "0.5M", "0", "0.5M", "1M", "1.5M"] },
        yaxis: { showgrid: false, rangemode: "normal", tickfont: { color: t.ink } } }),
      table: { columns: ["Age", "Men and boys", "Women and girls"], rows: G.age_bands.map((a, i) => [a, G.male[i], G.female[i]]) },
    });

    if (I) this.iom(t);
    if (!R) return;
    const cum = fillMonths(R.cumulative);
    renderCard("returns-cum", {
      title: "Refugee returns since December 2024",
      subtitle: "Cumulative, people",
      note: "Gaps: months without a published update.",
      traces: [line(cum.map((p) => p[0]), cum.map((p) => p[1]), { color: t.s1, markers: true, hover: "%{y:,.0f}<extra></extra>" })],
      layout: layout({ height: 280, xaxis: monthAxis(), yaxis: { tickformat: "~s" } }),
      table: { columns: ["Month", "Cumulative refugee returns"], rows: R.cumulative.map((p) => [p[0].slice(0, 7), p[1]]) },
    });
    const gov = R.by_governorate.slice().reverse();
    renderCard("returns-gov", {
      title: "Refugee returns by governorate",
      subtitle: `Since December 2024, as of ${month(R.as_of)}`,
      traces: [bars(gov.map((g) => g[0]), gov.map((g) => g[1]), { horizontal: true, color: t.s1, hover: "%{y}: %{x:,.0f}<extra></extra>" })],
      layout: layout({ height: 40 + gov.length * 22, hovermode: "closest", bargap: 0.3,
        xaxis: { tickformat: "~s", showgrid: true, gridcolor: t.grid, showline: false, ticks: "" },
        yaxis: { showgrid: false, rangemode: "normal", tickfont: { color: t.ink } } }),
      table: { columns: ["Governorate", "Refugee returns"], rows: R.by_governorate.map((g) => [g[0], g[1]]) },
    });
  },

  /** IOM monthly displacement tracking: national trend and latest round by governorate. */
  iom(t) {
    renderCard("idp-iom", {
      title: "Internally displaced people, monthly",
      subtitle: "Millions · IOM tracking rounds",
      traces: [line(I.dates, I.national.map((v) => v / 1e6), { color: t.s3, markers: true, hover: "%{y:.2f} million<extra></extra>" })],
      layout: layout({ height: 280, xaxis: monthAxis(), yaxis: { ticksuffix: "M", rangemode: "tozero" } }),
      table: { columns: ["Round date", "Internally displaced people"], rows: I.dates.map((d, i) => [d, I.national[i]]) },
    });
    const g = I.by_governorate.slice().reverse();
    renderCard("idp-gov", {
      title: "Internally displaced people, by governorate",
      subtitle: `Where they live now · ${monthFull(I.latest)}`,
      traces: [bars(g.map((r) => r[0]), g.map((r) => r[1]), { horizontal: true, color: t.s3, text: g.map((r) => short(r[1])),
        hover: "%{y}: %{x:,.0f}<extra></extra>" })],
      layout: layout({ height: 40 + g.length * 20, hovermode: "closest", bargap: 0.3,
        xaxis: { tickformat: "~s", showgrid: true, gridcolor: t.grid, showline: false, ticks: "" },
        yaxis: { showgrid: false, rangemode: "normal", tickfont: { color: t.ink } }, margin: { r: 44 } }),
      table: { columns: ["Governorate", "Internally displaced people"], rows: I.by_governorate },
    });
  },
};
