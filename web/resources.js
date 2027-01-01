// The resource economy: each project's one budget in dollars, what has come out of it, and who can change it.
// The budgets are kept and enforced by the nodes. The day-by-day history is made up.
import { $, MICRO, RESOURCES, amount, dollars, draw, el, face, nameOf, priced, whois } from "./ui.js";
import { DESK, P, ended, events, health, run, sayActor } from "./platform.js";
import { receiptOf, sheet } from "./parts.js";
import { endAccess } from "./thin.js";
import { openWindow } from "./os.js";
import { history } from "./usage.js";
import { chart } from "./charts.js";
import { origin } from "./origin.js";
import { AGENTS, COMPANY, TEAMS } from "./seed.js";
import { openRules } from "./graph.js";

const state = { resource: "all", by: "project", pick: null, days: 30, moving: null };
const full = (m) => (m.cap ? m.cost / m.cap : m.cost ? Infinity : 0);
const WORK = ["tokens", "memory", "compute", "storage"];

export const openResources = () => openWindow("pulse", { title: "Resources", glyph: "chart", accent: "#7fb2c9", wide: 2 }, (w) => {
  const live = el("section", {}), tabs = el("div", { className: "tabs", aria: { role: "tablist" } }), budgets = el("section", { className: "economy" }), agents = el("section", {});
  const again = () => w.update();
  return { body: el("div", { className: "body pulse" }, tabs, budgets, live, agents), update() {
    receiptOf(w);
    const { resource, by, pick, days, moving } = state;
    const all = resource === "all";
    draw(tabs, [resource, P.projects.map((p) => [p.cap, p.spent])], () => [["all", "Everything"], ...Object.entries(RESOURCES).map(([id, r]) => [id, r.name])].map(([id, name]) =>
      el("button", { type: "button", className: "tab", data: { key: id }, aria: { role: "tab", selected: String(id === resource) }, onclick: () => { Object.assign(state, { resource: id, moving: null }); again(); } }, name, id === "all" && P.projects.some((p) => p.spent >= p.cap * 0.9) && el("span", { className: "dot bad", title: "A budget here is over 90% spent" }))));
    draw(budgets, [state, P.projects, P.person, P.ready], () => {
      if (!P.projects.length) return el("p", { className: "empty" }, P.ready ? `${nameOf(P.person)} can't see any budgets.` : health());
      const list = P.projects, prices = list[0].prices, kinds = all ? Object.keys(RESOURCES) : [resource];
      /** What a row's projects have spent, added up. Everything is in dollars, so anything can be added to anything. */
      const add = (ps) => { const of = (ks, k) => ps.reduce((n, p) => n + ks.reduce((m, x) => m + p.meters[x][k], 0), 0); return { cap: ps.reduce((n, p) => n + p.cap, 0), cost: of(kinds, "cost"), approved: of(["approved"], "cost"), work: of(WORK, "cost"), kinds: Object.keys(RESOURCES).map((k) => ({ k, used: of([k], "used"), cost: of([k], "cost") })) }; };
      const groups = by === "team" ? Object.entries(TEAMS).map(([id, name]) => ({ id, name, projects: list.filter((p) => p.cost_center === id) })).filter((g) => g.projects.length) : list.map((p) => ({ id: p.id, name: p.name, sub: TEAMS[p.cost_center], projects: [p], one: p }));
      const rows = groups.map((g) => ({ ...g, sum: add(g.projects) })).sort((a, b) => b.sum.cost - a.sum.cost);
      const chosen = rows.find((r) => r.id === pick), whole = add(list), most = Math.max(...rows.map((r) => Math.max(all ? r.sum.cap : 0, r.sum.cost)), 1), wide = (n) => `${(n / most) * 100}%`;
      const data = history(list, resource, days), mine = new Set(chosen?.projects.map((p) => p.id)), pile = data.map((d) => { let a = 0, b = 0; for (const p of list) mine.has(p.id) ? (a += d[p.id]) : (b += d[p.id]); return { date: d.date, mine: a / MICRO, rest: b / MICRO }; });
      const say = (v, axis) => (axis ? `$${v >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : v >= 1000 ? `${+(v / 1000).toFixed(1)}K` : +v.toFixed(v < 10 ? 1 : 0)}` : dollars(Math.round(v * MICRO)));
      const total = pile.reduce((n, d) => n + d.mine + d.rest, 0), last = pile.at(-1), name = all ? "Dollars" : `${RESOURCES[resource].name}, in dollars,`, shown = chosen ? chosen.sum : whole;
      const rule = (id) => el("button", { type: "button", className: "code", onclick: () => openRules(id) }, id);
      return [
        el("div", { className: "row" }, el("div", {}, el("h3", {}, all ? `${dollars(whole.cost)} spent of ${dollars(whole.cap)}` : `${dollars(whole.cost)} spent on ${resource === "approved" ? "what people approved" : resource}`),
          el("p", { className: "soft" }, ...(all ? ["Each project has one budget, in dollars. Approvals and work both come out of it, and when it can't pay, they stop. ", rule("budget.approve"), " ", rule("budget.work")]
            : resource === "approved" ? ["Orders and requests that someone signed off, or a rule did. ", rule("budget.approve")] : [`${amount(resource, whole.kinds.find((x) => x.k === resource).used)}, at ${priced(resource, prices[resource])}. Charged before the work starts. `, rule("budget.work")]))),
          el("div", { className: "pick", aria: { role: "group", label: "Broken down by" } }, ...[["project", "By project"], ["team", "By team"]].map(([id, name]) => el("button", { type: "button", data: { key: `by-${id}` }, aria: { pressed: String(id === by) }, onclick: () => { Object.assign(state, { by: id, pick: null, moving: null }); again(); } }, name)))),
        all && el("div", { className: "legend" }, el("span", {}, el("i", { className: "s1" }), "Approved"), el("span", {}, el("i", { className: "s2" }), "Work: tokens, memory, compute and storage"), el("span", {}, el("i", { className: "tick" }), "Budget")),
        el("ul", { className: `budgets${all ? "" : " plain"}` }, ...rows.map((r) => {
          const at = full(r.sum), may = r.one?.may["desk.set_cap"], share = at > 1 ? "Over budget" : `${Math.round(at * 100)}%`, left = dollars(Math.max(0, r.sum.cap - r.sum.cost));
          return el("li", { className: all ? (at >= 1 ? "out" : at >= 0.9 ? "near" : "") : "", data: { project: r.id } },
            el("button", { type: "button", className: "name", data: { key: `row-${r.id}` }, aria: { pressed: String(r.id === pick) }, onclick: () => { state.pick = r.id === pick ? null : r.id; again(); } }, r.name, r.sub && el("small", {}, r.sub)),
            r.one && origin(r.id, "service_setup", { what: r.name }),
            el("span", { className: "meter big", title: all ? `${dollars(r.sum.approved)} approved and ${dollars(r.sum.work)} of work, of ${dollars(r.sum.cap)}` : dollars(r.sum.cost) },
              ...(all ? [el("i", { style: { width: wide(r.sum.approved) } }), el("i", { className: "ran", style: { left: wide(r.sum.approved), width: wide(r.sum.work) } }), el("u", { style: { left: wide(r.sum.cap) } })] : [el("i", { className: resource === "approved" ? "" : "ran", style: { width: wide(r.sum.cost) } })])),
            el("span", { className: "num" }, el("b", {}, all ? share : dollars(r.sum.cost)), el("small", {}, all ? `${left} left` : resource === "approved" ? `${Math.round(at * 100) || 0}% of budget` : amount(resource, r.sum.kinds.find((x) => x.k === resource).used))),
            all && r.one && (moving === r.id ? capForm(r.one, again) : el("button", { type: "button", className: may?.allow ? "quiet" : "locked", data: { key: `cap-${r.id}` }, onclick: () => { state.moving = r.id; again(); $(`cap-${r.id}`)?.focus(); } }, "Set budget")));
        })),
        all && el("section", {}, el("h3", {}, `Where ${chosen ? `${chosen.name}'s` : "the"} money went`), el("div", { className: "scroll" }, el("table", { className: "went" },
          el("thead", {}, el("tr", {}, ...["", "Used", "Price", "Dollars", "Share"].map((t, i) => el("th", { className: i ? "num" : "" }, t)))),
          el("tbody", {}, ...shown.kinds.map(({ k, used, cost }) => el("tr", {}, el("td", {}, RESOURCES[k].name), el("td", { className: "num" }, k === "approved" ? "" : amount(k, used)), el("td", { className: "num" }, k === "approved" ? "" : priced(k, prices[k])), el("td", { className: "num" }, dollars(cost)), el("td", { className: "num" }, `${shown.cost ? +((cost / shown.cost) * 100).toFixed(1) : 0}%`))))))),
        el("div", { className: "row" }, el("p", { className: "soft" }, "Day by day, made up for the demo. Choose a project above to pick it out."), el("div", { className: "pick", aria: { role: "group", label: "Period" } }, ...[7, 30, 90].map((d) => el("button", { type: "button", data: { key: `days-${d}` }, aria: { pressed: String(d === days) }, onclick: () => { state.days = d; again(); } }, `${d} days`))), el("button", { type: "button", className: "quiet", data: { key: "table" }, onclick: () => table(list, data, resource) }, "Show as a table")),
        chosen ? chart({ title: `${name} a day`, value: say(last.mine), note: `${chosen.name} today, beside everyone else`, rows: pile, series: [{ name: chosen.name, key: "mine" }, { name: "Everyone else", key: "rest" }], unit: say, type: "lines" })
          : chart({ title: `${name} a day`, value: say(total), note: `${COMPANY}, in ${days} days`, rows: pile, series: [{ name: COMPANY, key: "rest" }], unit: say, type: "columns" }),
      ];
    });
    const real = events().filter((e) => e.actor !== "service_setup"), who = (kind) => new Set(real.filter((e) => sayActor(e.actor) === kind).map((e) => e.actor)).size;
    draw(live, [real.length, P.refused, P.bytes, P.objectsCount, P.ready, P.nodes.map((n) => n.state)], () => [
      el("h3", {}, "In this tab, right now"), el("p", { className: "soft" }, "Measured from the log and the two nodes running here."),
      el("div", { className: "stats" }, ...[[real.length, "changes saved"], [who("person"), "people active"], [who("agent"), "agents active"], [P.refused, "refused"], [`${P.nodes.filter((n) => n.state === "running").length} of 2`, "nodes running"], [`${(P.bytes / 1024).toFixed(0)} KB`, `in ${P.objectsCount} stored objects`]].map(([n, what]) => el("div", {}, el("strong", {}, String(n)), el("span", {}, what)))),
    ]);
    const spent = {}, counts = {};
    for (const e of real) { counts[e.actor] = (counts[e.actor] ?? 0) + 1; if (e.type === "desk.resource_used" && e.payload?.cost) spent[e.actor] = (spent[e.actor] ?? 0) + e.payload.cost; }
    draw(agents, [counts, spent, AGENTS.map((a) => ended(a.id)), P.person], () => {
      const may = ["it", "exec"].includes(whois(P.person).team);
      return [el("h3", {}, "Agents"), el("div", { className: "scroll" }, el("table", {},
        el("thead", {}, el("tr", {}, el("th", {}, "Agent"), el("th", {}, "Acts for"), el("th", { className: "num" }, "Changes here"), el("th", { className: "num" }, "Work charged here"), el("th", {}, el("span", { className: "sr" }, "Stop")))),
        el("tbody", {}, ...AGENTS.map((a) => el("tr", { className: ended(a.id) ? "gone" : "" }, el("td", {}, face(a.id, "tiny"), ` ${a.name}`, el("small", {}, ` ${a.title}`)), el("td", {}, nameOf(a.owner)), el("td", { className: "num" }, String(counts[a.id] ?? 0)), el("td", { className: "num" }, dollars(spent[a.id] ?? 0)), el("td", { className: "acts" }, ended(a.id) ? "Stopped" : el("button", { type: "button", className: may || a.owner === P.person ? "quiet" : "locked", data: { key: `stop-${a.id}` }, onclick: () => endAccess(a.id, "pulse") }, "Stop")))))))];
    });
  } };
});

/** Changing a budget, in whole dollars or cents. The nodes keep millionths. */
function capForm(p, again) {
  const input = el("input", { id: `cap-${p.id}`, inputMode: "decimal", value: String(p.cap / MICRO), data: { key: `capbox-${p.id}` }, aria: { label: `${p.name}, budget in dollars` } });
  return el("form", { className: "cap", onsubmit: async (e) => {
    e.preventDefault();
    const n = Math.round(Number(input.value.replace(/[$,\s]/g, "")) * 100) * 10_000;
    if (!(n >= 0) || !input.value.trim()) return input.focus();
    state.moving = null;
    await run(DESK, "desk.set_cap", { project: p.id, amount: n }, { what: `Set the budget for ${p.name} to ${dollars(n)}`, place: "pulse" });
    again();
  } }, input, el("span", { className: "soft" }, "dollars"), el("button", { className: "primary" }, "Save"), el("button", { type: "button", onclick: () => { state.moving = null; again(); } }, "Cancel"));
}
function table(list, data, resource) {
  sheet(`${resource === "all" ? "Everything" : RESOURCES[resource].name}, the last ${data.length} days`, [el("p", { className: "soft" }, "Made-up history for the demo, in dollars."), el("div", { className: "scroll" }, el("table", {}, el("thead", {}, el("tr", {}, ...["Day", ...list.map((p) => p.name)].map((h, i) => el("th", { className: i ? "num" : "" }, h)))),
    el("tbody", {}, ...[...data].reverse().map((r) => el("tr", {}, el("td", {}, r.date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })), ...list.map((p) => el("td", { className: "num" }, (r[p.id] / MICRO).toLocaleString("en-US", { maximumFractionDigits: 2 }))))))))]);
}
