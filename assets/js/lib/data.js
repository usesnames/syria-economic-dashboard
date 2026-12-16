// Static JSON loader. All data is pre-fetched by the weekly pipeline into
// data/*.json, so the dashboard never depends on third-party APIs at runtime.
const cache = new Map();

export function loadJSON(name) {
  if (!cache.has(name)) {
    const p = fetch(`data/${name}`, { cache: "no-cache" }).then((r) => {
      if (!r.ok) throw new Error(`Could not load data/${name} (HTTP ${r.status})`);
      return r.json();
    });
    p.catch(() => cache.delete(name)); // allow a retry after a failure
    cache.set(name, p);
  }
  return cache.get(name);
}

/** Months between an ISO date and today. */
export function monthsSince(iso) {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  const now = new Date();
  return (now.getUTCFullYear() - d.getUTCFullYear()) * 12 + now.getUTCMonth() - d.getUTCMonth();
}
