// Sample history for the charts: made up, but the same every time. Each project's last 30 days add up to what
// its budget says is used, so the charts and the meters tell one story. Nothing here is measured.
const seed = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const START = Date.UTC(2026, 9, 1) / 86_400_000;
const code = (s) => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, 7);

function shape(id, resource, d) {
  const date = new Date(d * 86_400_000), week = date.getUTCDay(), off = week === 0 || week === 6;
  const holiday = date.getUTCMonth() === 11 && date.getUTCDate() >= 24 && date.getUTCDate() <= 27;
  const k = code(id + resource), grown = 1 + (d - START) / (90 + (k % 80));
  return Math.max(0.05, grown) * (holiday ? 0.22 : off ? 0.34 : 1) * (0.72 + seed(d + k) * 0.6);
}
/** The last `n` days for each of `projects`, oldest first: [{ date, <project id>: cost }]. Each project's cost so far is its last 30 days.
 *  `resource` is one of the things that draw on a budget, or "all". */
export function history(projects, resource, n) {
  const now = new Date(), today = Math.round(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000);
  const rows = Array.from({ length: n }, (_, i) => ({ date: new Date((today - n + 1 + i) * 86_400_000) }));
  for (const p of projects) {
    for (const r of rows) r[p.id] = 0;
    for (const kind of resource === "all" ? Object.keys(p.meters) : [resource]) {
      // What's stored costs about the same every day. Everything else follows the working week.
      const on = (d) => (kind === "storage" ? 1 + (d - today) * 0.002 : shape(p.id, kind, d)), month = Array.from({ length: 30 }, (_, i) => on(today - i)).reduce((a, b) => a + b, 0);
      rows.forEach((r, i) => { r[p.id] += (p.meters[kind].cost * on(today - n + 1 + i)) / month; });
    }
  }
  return rows;
}
