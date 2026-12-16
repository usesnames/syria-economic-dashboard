/* global Plotly */
// Plotly theming and chart primitives. Every chart goes through here so that
// marks, axes, hover and colours stay consistent across the dashboard.
//
// Rules applied (see README › Design): one y-axis per chart; thin marks;
// recessive grid; categorical colours follow the entity, never its rank;
// direct labels at line ends; every chart has a table view (card.js).

const CONFIG = { responsive: true, displayModeBar: false, scrollZoom: false };

/** Read colour tokens from CSS so light/dark lives only in main.css. */
export function tokens() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n) => cs.getPropertyValue(`--${n}`).trim();
  return {
    font: v("font"), surface: v("surface"), ink: v("ink"), ink2: v("ink-2"), ink3: v("ink-3"),
    grid: v("grid"), axis: v("axis"), border: v("border"),
    s1: v("s1"), s2: v("s2"), s3: v("s3"), neutral: v("neutral"), muted: v("muted"),
    up: v("div-up"), down: v("div-down"),
  };
}

const isObj = (x) => x && typeof x === "object" && !Array.isArray(x);
function merge(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b || {})) out[k] = isObj(v) && isObj(a[k]) ? merge(a[k], v) : v;
  return out;
}

/** Base layout; pass overrides (deep-merged). */
export function layout(over = {}) {
  const t = tokens();
  const axis = {
    showgrid: false, zeroline: false, showline: true, linecolor: t.axis, linewidth: 1,
    ticks: "outside", ticklen: 4, tickcolor: t.axis, tickfont: { color: t.ink2, size: 11.5 },
    automargin: true, fixedrange: true, title: { font: { color: t.ink2, size: 12 } },
  };
  return merge({
    height: 340,
    font: { family: t.font, size: 12, color: t.ink2 },
    paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
    margin: { l: 8, r: 12, t: 8, b: 8, pad: 0 },
    showlegend: false,
    hovermode: "x unified",
    hoverlabel: { bgcolor: t.surface, bordercolor: t.border, font: { family: t.font, color: t.ink, size: 12.5 } },
    xaxis: { ...axis },
    yaxis: { ...axis, showline: false, ticks: "", showgrid: true, gridcolor: t.grid, gridwidth: 1, rangemode: "tozero" },
    bargap: 0.25, barcornerradius: 3,
  }, over);
}

/** Time axis for monthly data. */
export const monthAxis = () => ({ type: "date", tickformat: "%b %Y", hoverformat: "%B %Y", nticks: 8 });
/** Axis for annual data. */
export const yearAxis = () => ({ type: "linear", tickformat: "d", hoverformat: "d", nticks: 8 });

/** Insert a null between non-consecutive years, so a line is not drawn across years with no data. */
export const withGaps = (pairs) => pairs.flatMap((p, i) => (i && p[0] - pairs[i - 1][0] > 1 ? [[p[0] - 1, null], p] : [p]));

/** [[year, value], …] → { x, y } */
export const xy = (pairs) => ({ x: pairs.map((p) => p[0]), y: pairs.map((p) => p[1]) });

/** Opacity per point: provisional / partial points drawn faded. */
export const fade = (x, faded = []) => x.map((v) => (faded.includes(v) ? 0.4 : 1));

export function line(x, y, { name, color, width = 2, hover, dash, markers } = {}) {
  return {
    type: "scatter", mode: markers ? "lines+markers" : "lines", x, y, name,
    line: { color, width, dash, shape: "linear" },
    marker: { size: 6, color, line: { color: tokens().surface, width: 1.5 } },
    hovertemplate: hover ?? `${name}: %{y}<extra></extra>`, connectgaps: false,
  };
}

export function bars(x, y, { name, color, hover, horizontal = false, text, textposition, opacity } = {}) {
  return {
    type: "bar", x: horizontal ? y : x, y: horizontal ? x : y, name,
    orientation: horizontal ? "h" : "v",
    marker: { color, opacity },
    text, textposition: textposition ?? (text ? "outside" : "none"),
    textfont: { color: tokens().ink2, size: 11.5 }, cliponaxis: false, constraintext: "none",
    hovertemplate: hover ?? "%{y}<extra></extra>",
  };
}

/** Horizontal zero line, for charts whose values cross zero. */
export const zeroLine = () => ({ type: "line", xref: "paper", x0: 0, x1: 1, y0: 0, y1: 0, line: { color: tokens().axis, width: 1 } });

/**
 * Direct labels at the right end of line series (name in ink, swatch in the
 * series colour), nudged apart so they don't collide.
 * series: [{ x, y, name, color }]; needs layout.margin.r ≈ 120.
 */
export function endLabels(series, plotHeight = 300) {
  const pts = series
    .map((s) => {
      let i = s.y.length - 1;
      while (i >= 0 && s.y[i] == null) i--;
      return i < 0 ? null : { ...s, xv: s.x[i], yv: s.y[i] };
    })
    .filter(Boolean);
  if (!pts.length) return [];
  const all = series.flatMap((s) => s.y.filter((v) => v != null));
  const lo = Math.min(0, ...all), hi = Math.max(...all);
  const px = (v) => ((v - lo) / (hi - lo || 1)) * plotHeight;
  pts.sort((a, b) => px(a.yv) - px(b.yv));
  const pos = pts.map((p) => px(p.yv));
  for (let i = 1; i < pos.length; i++) if (pos[i] - pos[i - 1] < 15) pos[i] = pos[i - 1] + 15;
  const ink = tokens().ink;
  return pts.map((p, i) => ({
    // x in paper units, at the plot's right edge: labels sit in the right margin and do not
    // stretch the x autorange (Plotly widens it to fit annotation text placed in data units).
    name: "end-label", xref: "paper", x: 1, y: p.yv, xanchor: "left", yanchor: "middle", showarrow: false, xshift: 8,
    yshift: pos[i] - px(p.yv),
    text: `<span style="color:${p.color}">●</span> <span style="color:${ink}">${p.name}</span>`,
    font: { size: 12 },
  }));
}

/**
 * Adapt a layout to the space the chart actually has. When the right margin reserved for end labels
 * would take over a quarter of the width (phones), drop the labels (the legend names the series)
 * and reclaim the margin; on narrow charts, thin out the x ticks so they never rotate.
 */
function fit(lay, width) {
  if (!width) return lay;
  let out = lay;
  const r = lay.margin?.r ?? 0;
  if (r > width * 0.25 && lay.annotations?.some((a) => a.name === "end-label")) {
    out = { ...out, annotations: lay.annotations.filter((a) => a.name !== "end-label"), margin: { ...lay.margin, r: 12 } };
  }
  if (width < 600 && out.xaxis) {
    out = { ...out, xaxis: { ...out.xaxis, nticks: Math.min(out.xaxis.nticks ?? 8, Math.max(3, Math.floor(width / 95))) } };
  }
  return out;
}

export function plot(el, traces, lay) {
  if (!window.Plotly) throw new Error("Charting library failed to load");
  return Plotly.react(el, traces, fit(lay, el.clientWidth), CONFIG);
}

export function purge(root) {
  root.querySelectorAll(".js-plotly-plot").forEach((el) => Plotly.purge(el));
}
