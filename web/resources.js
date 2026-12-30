// The resource economy: what each team and project may use of five things, what it has used, and who can change that.
// The budgets are kept and enforced by the nodes. The day-by-day history is made up.
import { $, RESOURCES, amount, draw, el, face, nameOf, whois } from "./ui.js";
import { DESK, P, ended, events, health, run, sayActor } from "./platform.js";
import { receiptOf, sheet } from "./parts.js";
import { endAccess } from "./thin.js";
import { openWindow } from "./os.js";
import { history } from "./usage.js";
import { chart } from "./charts.js";
import { origin } from "./origin.js";
import { AGENTS, COMPANY, TEAMS } from "./seed.js";
import { openRules } from "./graph.js";

const state = { resource: "tokens", by: "project", pick: null, days: 30, moving: null };
const full = (m) => (m.cap ? m.used / m.cap : 0);

export const openResources = () => openWindow("pulse", { title: "Resources", glyph: "chart", accent: "#7fb2c9", wide: 2 }, (w) => {
  const live = el("section", {}), tabs = el("div", { className: "tabs", aria: { role: "tablist" } }), budgets = el("section", { className: "economy" }), agents = el("section", {});
  const again = () => w.update();
  return { body: el("div", { className: "body pulse" }, tabs, budgets, live, agents), update() {
    receiptOf(w);
    const { resource, by, pick, days, moving } = state, res = RESOURCES[resource];
    draw(tabs, [resource, P.projects.map((p) => p.meters)], () => Object.entries(RESOURCES).map(([id, r]) => {
      const worst = Math.max(0, ...P.projects.map((p) => full(p.meters[id])));
      return el("button", { type: "button", className: "tab", data: { key: id }, aria: { role: "tab", selected: String(id === resource) }, onclick: () => { Object.assign(state, { resource: id, moving: null }); again(); } }, r.name, worst >= 0.9 && el("span", { className: "dot bad", title: "A budget here is over 90% used" }));
    }));
    draw(budgets, [state, P.projects, P.person, P.ready], () => {
      if (!P.projects.length) return el("p", { className: "empty" }, P.ready ? `${nameOf(P.person)} can't see any budgets.` : health());
      // A project that only earns has no dollar budget.
      const list = P.projects.filter((p) => p.meters[resource].cap || p.meters[resource].used), sum = (ps, k) => ps.reduce((n, p) => n + p.meters[resource][k], 0);
      const groups = by === "team" ? Object.entries(TEAMS).map(([id, name]) => ({ id, name, projects: list.filter((p) => p.cost_center === id) })).filter((g) => g.projects.length) : list.map((p) => ({ id: p.id, name: p.name, sub: TEAMS[p.cost_center], projects: [p], one: p }));
      const rows = groups.map((g) => ({ ...g, meter: { cap: sum(g.projects, "cap"), used: sum(g.projects, "used") } })).sort((a, b) => b.meter.used - a.meter.used);
      const chosen = rows.find((r) => r.id === pick), whole = { cap: sum(list, "cap"), used: sum(list, "used") }, most = Math.max(...rows.map((r) => Math.max(r.meter.cap, r.meter.used)), 1);
      const data = history(list, resource, days), mine = new Set(chosen?.projects.map((p) => p.id)), pile = data.map((d) => { let a = 0, b = 0; for (const p of list) mine.has(p.id) ? (a += d[p.id]) : (b += d[p.id]); return { date: d.date, mine: a / res.unit, rest: b / res.unit }; });
      const say = (v, axis) => (axis ? (resource === "dollars" ? "$" : "") + (v >= 1000 ? `${+(v / 1000).toFixed(1)}K` : `${+v.toFixed(v < 10 ? 1 : 0)}`) + (resource === "tokens" ? "M" : "") : amount(resource, Math.round(v * res.unit)));
      const total = pile.reduce((n, d) => n + d.mine + d.rest, 0), last = pile.at(-1);
      return [
        el("div", { className: "row" }, el("div", {}, el("h3", {}, `${amount(resource, whole.used)} used of ${amount(resource, whole.cap)}`), el("p", { className: "soft" }, resource === "dollars" ? "Dollars leave a budget when something is approved." : "Work is charged before it starts, and stops when a budget runs out.", " ", el("button", { type: "button", className: "code", onclick: () => openRules(`budget.${resource}`) }, `budget.${resource}`))),
          el("div", { className: "pick", aria: { role: "group", label: "Broken down by" } }, ...[["project", "By project"], ["team", "By team"]].map(([id, name]) => el("button", { type: "button", data: { key: `by-${id}` }, aria: { pressed: String(id === by) }, onclick: () => { Object.assign(state, { by: id, pick: null, moving: null }); again(); } }, name)))),
        el("ul", { className: "budgets" }, ...rows.map((r) => {
          const at = full(r.meter), may = r.one?.may["desk.set_cap"];
          return el("li", { className: at >= 1 ? "out" : at >= 0.9 ? "near" : "", data: { project: r.id } },
            el("button", { type: "button", className: "name", data: { key: `row-${r.id}` }, aria: { pressed: String(r.id === pick) }, onclick: () => { state.pick = r.id === pick ? null : r.id; again(); } }, r.name, r.sub && el("small", {}, r.sub)),
            r.one && origin(r.id, "service_setup", { what: r.name }),
            el("span", { className: "meter big", title: `${amount(resource, r.meter.used)} of ${amount(resource, r.meter.cap)}` }, el("i", { style: { width: `${(Math.min(r.meter.used, r.meter.cap) / most) * 100}%` } }), el("u", { style: { left: `${(r.meter.cap / most) * 100}%` } })),
            el("span", { className: "num" }, el("b", {}, r.meter.cap ? `${Math.round(at * 100)}%` : "No budget"), el("small", {}, `${amount(resource, Math.max(0, r.meter.cap - r.meter.used))} left`)),
            r.one && (moving === r.id ? capForm(r.one, resource, again) : el("button", { type: "button", className: may?.allow ? "quiet" : "locked", data: { key: `cap-${r.id}` }, onclick: () => { state.moving = r.id; again(); $(`cap-${r.id}`)?.focus(); } }, "Set budget")));
        })),
        el("div", { className: "row" }, el("p", { className: "soft" }, "Day by day, made up for the demo. Choose a row above to pick it out."), el("div", { className: "pick", aria: { role: "group", label: "Period" } }, ...[7, 30, 90].map((d) => el("button", { type: "button", data: { key: `days-${d}` }, aria: { pressed: String(d === days) }, onclick: () => { state.days = d; again(); } }, `${d} days`))), el("button", { type: "button", className: "quiet", data: { key: "table" }, onclick: () => table(list, data, resource) }, "Show as a table")),
        chosen ? chart({ title: `${res.name} a day`, value: say(last.mine), note: `${chosen.name} today, beside everyone else`, rows: pile, series: [{ name: chosen.name, key: "mine" }, { name: "Everyone else", key: "rest" }], unit: say, type: "lines" })
          : chart({ title: resource === "storage" ? "Storage held" : `${res.name} a day`, value: resource === "storage" ? say(last.rest) : say(total), note: resource === "storage" ? `${COMPANY}, today` : `${COMPANY}, in ${days} days`, rows: pile, series: [{ name: COMPANY, key: "rest" }], unit: say, type: resource === "storage" ? "lines" : "columns" }),
      ];
    });
    const real = events().filter((e) => e.actor !== "service_setup"), who = (kind) => new Set(real.filter((e) => sayActor(e.actor) === kind).map((e) => e.actor)).size;
    draw(live, [real.length, P.refused, P.bytes, P.objectsCount, P.ready, P.nodes.map((n) => n.state)], () => [
      el("h3", {}, "In this tab, right now"), el("p", { className: "soft" }, "Measured from the log and the two nodes running here."),
      el("div", { className: "stats" }, ...[[real.length, "changes saved"], [who("person"), "people active"], [who("agent"), "agents active"], [P.refused, "refused"], [`${P.nodes.filter((n) => n.state === "running").length} of 2`, "nodes running"], [`${(P.bytes / 1024).toFixed(0)} KB`, `in ${P.objectsCount} stored objects`]].map(([n, what]) => el("div", {}, el("strong", {}, String(n)), el("span", {}, what)))),
    ]);
    const spent = {}, counts = {};
    for (const e of real) { counts[e.actor] = (counts[e.actor] ?? 0) + 1; if (e.type === "desk.resource_used" && e.payload?.resource === "tokens") spent[e.actor] = (spent[e.actor] ?? 0) + e.payload.amount; }
    draw(agents, [counts, spent, AGENTS.map((a) => ended(a.id)), P.person], () => {
      const may = ["it", "exec"].includes(whois(P.person).team);
      return [el("h3", {}, "Agents"), el("div", { className: "scroll" }, el("table", {},
        el("thead", {}, el("tr", {}, el("th", {}, "Agent"), el("th", {}, "Acts for"), el("th", { className: "num" }, "Changes here"), el("th", { className: "num" }, "Tokens charged here"), el("th", {}, el("span", { className: "sr" }, "Stop")))),
        el("tbody", {}, ...AGENTS.map((a) => el("tr", { className: ended(a.id) ? "gone" : "" }, el("td", {}, face(a.id, "tiny"), ` ${a.name}`, el("small", {}, ` ${a.title}`)), el("td", {}, nameOf(a.owner)), el("td", { className: "num" }, String(counts[a.id] ?? 0)), el("td", { className: "num" }, amount("tokens", spent[a.id] ?? 0).replace(" tokens", "")), el("td", { className: "acts" }, ended(a.id) ? "Stopped" : el("button", { type: "button", className: may || a.owner === P.person ? "quiet" : "locked", data: { key: `stop-${a.id}` }, onclick: () => endAccess(a.id, "pulse") }, "Stop")))))))];
    });
  } };
});

/** Changing a budget. The unit is the one people talk in, and the nodes keep the smallest one. */
function capForm(p, resource, again) {
  const res = RESOURCES[resource], input = el("input", { id: `cap-${p.id}`, inputMode: "decimal", value: String(+(p.meters[resource].cap / res.unit).toFixed(2)), data: { key: `capbox-${p.id}` }, aria: { label: `${p.name}, budget in ${res.of}` } });
  return el("form", { className: "cap", onsubmit: async (e) => {
    e.preventDefault();
    const n = Number(input.value.replace(/[$,\s]/g, ""));
    if (!(n >= 0)) return input.focus();
    state.moving = null;
    await run(DESK, "desk.set_cap", { project: p.id, resource, amount: Math.round(n * res.unit) }, { what: `Set the ${res.name.toLowerCase()} budget for ${p.name} to ${amount(resource, Math.round(n * res.unit))}`, place: "pulse" });
    again();
  } }, input, el("span", { className: "soft" }, res.of), el("button", { className: "primary" }, "Save"), el("button", { type: "button", onclick: () => { state.moving = null; again(); } }, "Cancel"));
}
function table(list, data, resource) {
  sheet(`${RESOURCES[resource].name}, the last ${data.length} days`, [el("p", { className: "soft" }, `Made-up history for the demo, in ${RESOURCES[resource].of}.`), el("div", { className: "scroll" }, el("table", {}, el("thead", {}, el("tr", {}, ...["Day", ...list.map((p) => p.name)].map((h, i) => el("th", { className: i ? "num" : "" }, h)))),
    el("tbody", {}, ...[...data].reverse().map((r) => el("tr", {}, el("td", {}, r.date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })), ...list.map((p) => el("td", { className: "num" }, (r[p.id] / RESOURCES[resource].unit).toLocaleString("en-US", { maximumFractionDigits: 1 }))))))))]);
}
