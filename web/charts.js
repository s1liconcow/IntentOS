// Two charts, drawn at the size they're shown: columns, and one or two lines.
import { el, svg } from "./ui.js";

const nice = (max) => { const p = 10 ** Math.floor(Math.log10(max)); return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= max); };
const dayName = (d) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** `series` is [{ name, key }]. `unit` turns a number into text. */
export function chart({ title, value, note, rows, series, unit, type }) {
  const plot = svg("svg", { role: "img", "aria-label": `${title}, ${rows.length} days, latest ${value}` }), tip = el("div", { className: "tip", hidden: true });
  const box = el("figure", { className: "chart" }, el("figcaption", {}, el("span", {}, title), el("strong", {}, value), el("small", {}, note)),
    series.length > 1 && el("div", { className: "legend" }, ...series.map((s, i) => el("span", {}, el("i", { className: `s${i + 1}` }), s.name))), el("div", { className: "plot" }, plot, tip));
  const paint = () => {
    const W = plot.clientWidth, H = plot.clientHeight;
    if (!W) return;
    const L = 46, R = 8, T = 8, B = 22, top = nice(Math.max(...rows.flatMap((r) => series.map((s) => r[s.key]))) * 1.02);
    const x = (i) => L + ((i + 0.5) * (W - L - R)) / rows.length, y = (v) => T + (H - T - B) * (1 - v / top), step = (W - L - R) / rows.length;
    const kids = [0, 0.5, 1].flatMap((t) => [svg("line", { x1: L, x2: W - R, y1: y(top * t), y2: y(top * t), class: "grid" }), svg("text", { x: L - 6, y: y(top * t) + 4, "text-anchor": "end" }, unit(top * t, true))]);
    if (type === "columns") {
      const w = Math.max(1, Math.min(24, step - 2)), r = Math.min(4, w / 2);
      rows.forEach((row, i) => {
        const h = Math.max(0, y(0) - y(row[series[0].key])), a = x(i) - w / 2, q = Math.min(r, h);
        kids.push(svg("path", { class: "f1", d: `M${a} ${y(0)}v${-(h - q)}q0 ${-q} ${q} ${-q}h${w - 2 * q}q${q} 0 ${q} ${q}v${h - q}z` }));
      });
    } else series.forEach((s, n) => kids.push(svg("path", { class: `l${n + 1}`, d: rows.map((row, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(row[s.key]).toFixed(1)}`).join("") })));
    const every = Math.max(1, Math.ceil(rows.length / Math.max(2, Math.floor(W / 72))));
    rows.forEach((row, i) => { if ((rows.length - 1 - i) % every === 0 && x(i) > L + 10) kids.push(svg("text", { x: x(i) > W - 24 ? W - 2 : x(i), y: H - 6, "text-anchor": x(i) > W - 24 ? "end" : "middle" }, dayName(row.date))); });
    const hair = svg("line", { class: "hair", y1: T, y2: y(0), visibility: "hidden" });
    plot.replaceChildren(...kids, hair);
    const at = (e) => {
      const i = Math.max(0, Math.min(rows.length - 1, Math.floor((e.clientX - plot.getBoundingClientRect().left - L) / step)));
      hair.setAttribute("x1", x(i));
      hair.setAttribute("x2", x(i));
      hair.setAttribute("visibility", "visible");
      tip.hidden = false;
      tip.replaceChildren(el("b", {}, dayName(rows[i].date)), ...series.map((s) => el("span", {}, `${unit(rows[i][s.key])}${series.length > 1 ? ` ${s.name.toLowerCase()}` : ""}`)));
      tip.style.left = `${Math.max(0, Math.min(x(i) - tip.offsetWidth / 2, W - tip.offsetWidth))}px`;
    };
    plot.onpointermove = plot.onpointerdown = at;
    plot.onpointerleave = () => { hair.setAttribute("visibility", "hidden"); tip.hidden = true; };
  };
  const seen = new ResizeObserver(paint);
  seen.observe(plot);
  return box;
}
