// Number & date formatting — one place, one locale.
const LOCALE = "en-US";

const monthShort = new Intl.DateTimeFormat(LOCALE, { month: "short", year: "numeric", timeZone: "UTC" });
const monthLong = new Intl.DateTimeFormat(LOCALE, { month: "long", year: "numeric", timeZone: "UTC" });
const compact = new Intl.NumberFormat(LOCALE, { notation: "compact", maximumFractionDigits: 1 });
const integer = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 });

const toDate = (iso) => new Date(`${iso.slice(0, 10)}T00:00:00Z`);

export const month = (iso) => monthShort.format(toDate(iso));
export const monthFull = (iso) => monthLong.format(toDate(iso));
export const int = (v) => (v == null ? "—" : integer.format(v));
export const short = (v) => (v == null ? "—" : compact.format(v));
export const fixed = (v, d = 1) => (v == null ? "—" : v.toFixed(d));

/** Signed percentage: +4.2% / −1.0% (true minus sign). */
export function pct(v, d = 1) {
  if (v == null || !Number.isFinite(v)) return "—";
  const s = Math.abs(v).toFixed(d);
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${s}%`;
}

/** US$ with a scale suffix: $21.4B, $950M. */
export function usd(v) {
  if (v == null) return "—";
  const a = Math.abs(v);
  if (a >= 1e9) return `$${(v / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `$${(v / 1e6).toFixed(0)}M`;
  return `$${integer.format(v)}`;
}

/** Percentage change between two values. */
export const change = (from, to) => (from && to != null ? (to / from - 1) * 100 : null);

export const escapeHTML = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
