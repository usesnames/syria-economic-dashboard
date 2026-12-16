// Reusable UI pieces: view header, filters, KPI tiles, chart cards
// (with table view + CSV download), notices.
import { plot } from "./charts.js";
import { escapeHTML as esc, month } from "./format.js";
import { monthsSince } from "./data.js";

/* ---------- view header ---------- */
export function viewHeader({ title, lede, source, sourceUrl, latest, cadenceMonths = 2, extra = "" }) {
  let status = "";
  if (latest) {
    const age = monthsSince(latest);
    const ok = age <= cadenceMonths;
    status = `<span class="status ${ok ? "status--ok" : "status--stale"}">${ok ? "Current" : "Not updated recently"} · data through ${esc(latest.length > 4 ? month(latest) : latest)}</span>`;
  }
  return `
    <header class="view-head">
      <h2>${esc(title)}</h2>
      <p class="lede">${lede}</p>
      <div class="meta">
        <span>Source: <a href="${esc(sourceUrl)}" target="_blank" rel="noopener">${esc(source)}</a></span>
        ${status}${extra}
      </div>
    </header>`;
}

/* ---------- filters ---------- */
export function select(id, label, options, value) {
  const opts = options
    .map((o) => (typeof o === "string" ? { value: o, label: o } : o))
    .map((o) => `<option value="${esc(o.value)}"${o.value === value ? " selected" : ""}>${esc(o.label)}</option>`)
    .join("");
  return `<div class="field"><label for="${id}">${esc(label)}</label><select id="${id}">${opts}</select></div>`;
}

export function segmented(id, label, options, value) {
  const btns = options
    .map((o) => `<button type="button" data-value="${esc(o.value)}" aria-pressed="${o.value === value}">${esc(o.label)}</button>`)
    .join("");
  return `<div class="field"><span class="sr-only" id="${id}-l">${esc(label)}</span>
    <div class="segmented" id="${id}" role="group" aria-labelledby="${id}-l">${btns}</div></div>`;
}

/** Wire a segmented control: calls onChange(value). */
export function bindSegmented(root, id, onChange) {
  const g = root.querySelector(`#${id}`);
  g?.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-value]");
    if (!b) return;
    g.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    onChange(b.dataset.value);
  });
}

/* ---------- KPI tiles ---------- */
/**
 * tone: "up-bad" (rise is bad, e.g. prices), "up-good" (rise is good, e.g. wages), or null.
 */
export function kpi({ label, value, unit = "", foot = "", delta = null, deltaText = "", tone = null }) {
  let d = "";
  if (delta != null && Number.isFinite(delta)) {
    const up = delta > 0;
    const good = tone === "up-good" ? up : tone === "up-bad" ? !up : null;
    const cls = good == null || delta === 0 ? "" : good ? "delta--good" : "delta--bad";
    const arrow = delta === 0 ? "" : up ? "▲ " : "▼ ";
    d = `<span class="delta ${cls}">${arrow}${esc(deltaText)}</span> `;
  }
  return `<div class="kpi">
      <div class="kpi__label">${esc(label)}</div>
      <div class="kpi__value">${esc(value)}${unit ? `<small>${esc(unit)}</small>` : ""}</div>
      <div class="kpi__foot">${d}${esc(foot)}</div>
    </div>`;
}

/* ---------- chart cards ---------- */
const tables = new Map(); // card id → { columns, rows, filename }

export function card(id, { size = "full", source = "", sourceUrl = "" } = {}) {
  const cls = size === "half" ? " card--half" : size === "third" ? " card--third" : "";
  const src = source ? (sourceUrl ? `Source: <a href="${esc(sourceUrl)}" target="_blank" rel="noopener">${esc(source)}</a>` : `Source: ${esc(source)}`) : "";
  return `<article class="card${cls}" id="card-${id}" aria-labelledby="card-${id}-t">
      <header>
        <h3 class="card__title" id="card-${id}-t"></h3>
        <p class="card__sub"></p>
        <div class="legend"></div>
      </header>
      <div class="card__body">
        <div class="plot" role="img"></div>
        <div class="table-wrap" hidden></div>
      </div>
      <p class="card__note"></p>
      <footer class="card__foot">
        <span>${src}</span>
        <span class="card__actions">
          <button type="button" class="btn-ghost" data-act="table" data-card="${id}" aria-pressed="false">Table</button>
          <button type="button" class="btn-ghost" data-act="csv" data-card="${id}">CSV</button>
        </span>
      </footer>
    </article>`;
}

/**
 * Fill a card.
 * legend: [{ name, color, shape: "line"|"square"|"dash" }] — shown for ≥2 series.
 * table:  { columns: [label…], rows: [[…]…], format?: [fn…] }
 */
export function renderCard(id, { title, subtitle = "", legend = [], note = "", traces, layout, table, alt }) {
  const el = document.getElementById(`card-${id}`);
  if (!el) return;
  el.querySelector(".card__title").textContent = title;
  el.querySelector(".card__sub").textContent = subtitle;
  el.querySelector(".card__note").innerHTML = note;
  el.querySelector(".legend").innerHTML = legend.length > 1
    ? legend.map((l) => `<span><i class="${l.shape === "square" ? "sq" : l.shape === "dash" ? "dash" : ""}" style="--c:${l.color}"></i>${esc(l.name)}</span>`).join("")
    : "";
  const plotEl = el.querySelector(".plot");
  plotEl.setAttribute("aria-label", alt || `${title}. ${subtitle}. Use the Table button for the underlying values.`);
  tables.set(id, { ...table, filename: `syria-${id}.csv` });
  el._last = { traces, layout };
  const wrap = el.querySelector(".table-wrap");
  if (wrap.hidden) plot(plotEl, traces, layout);
  else wrap.innerHTML = tableHTML(tables.get(id)); // chart re-renders when the table is closed
}

function tableHTML({ columns, rows, format = [] }) {
  const f = (v, i) => (v == null ? "—" : format[i] ? format[i](v) : typeof v === "number" ? v.toLocaleString("en-US") : esc(v));
  return `<table class="data-table"><thead><tr>${columns.map((c) => `<th scope="col">${esc(c)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${r.map((v, i) => `<td>${f(v, i)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

function toCSV({ columns, rows }) {
  const q = (v) => (v == null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return [columns, ...rows].map((r) => r.map(q).join(",")).join("\n");
}

/** Global handler for the Table / CSV buttons (event delegation). */
export function handleCardAction(e) {
  const b = e.target.closest("[data-act][data-card]");
  if (!b) return;
  const id = b.dataset.card;
  const t = tables.get(id);
  const el = document.getElementById(`card-${id}`);
  if (!t || !el) return;
  if (b.dataset.act === "csv") {
    const url = URL.createObjectURL(new Blob([toCSV(t)], { type: "text/csv;charset=utf-8" }));
    Object.assign(document.createElement("a"), { href: url, download: t.filename }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } else {
    const wrap = el.querySelector(".table-wrap");
    const plotEl = el.querySelector(".plot");
    const show = wrap.hidden;
    wrap.hidden = !show;
    plotEl.hidden = show;
    b.setAttribute("aria-pressed", String(show));
    if (show) wrap.innerHTML = tableHTML(t);
    else if (el._last) plot(plotEl, el._last.traces, el._last.layout);
  }
}

/* ---------- misc ---------- */
export const about = (items) =>
  `<details class="about"><summary>About this data</summary><ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul></details>`;

export const skeleton = () => `
  <div class="skeleton" style="height:64px;margin-bottom:20px"></div>
  <div class="kpis">${'<div class="skeleton" style="height:96px"></div>'.repeat(4)}</div>
  <div class="skeleton" style="height:380px"></div>`;

export const errorBox = (err) => `<div class="error" role="alert"><h2>Data could not be loaded</h2>
  <p>${esc(err.message || err)}</p><p>If you are running locally, serve the folder over HTTP: <code>python -m http.server</code>.</p></div>`;
