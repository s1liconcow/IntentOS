// The rules as a map: who they're about, what each says, and the actions it covers. All of it comes from the
// policy text the nodes are enforcing, which anyone may read.
import { draw, el, face, icon, money, nameOf, svg, whois } from "./ui.js";
import { P, events, health } from "./platform.js";
import { receiptOf } from "./parts.js";
import { openResources } from "./resources.js";
import { openWindow, windows } from "./os.js";
import { AGENTS, PEOPLE } from "./seed.js";
import { ACTIONS, KINDS } from "./rules.js";

const TEAM = { eng: "Engineering", exec: "Chief executive", finance: "Finance", people: "People team", sales: "Sales", it: "IT", marketing: "Marketing", pending: "Awaiting access" };
const WHO = { any: "Everyone", Person: "People", Agent: "Agents", Service: "Setup", ...TEAM };
const whoOf = (r) => [r.principal ?? "any", ...r.teams];
const state = { tab: "map", kind: null, focus: { type: "action", id: "approve_record" }, rule: "record.approve" };

/** Opens the map, on one rule if it's named. */
export function openRules(rule) {
  if (rule) Object.assign(state, { tab: "map", kind: null, focus: { type: "rule", id: rule }, rule });
  const open = windows.get("rules");
  const w = openWindow("rules", { title: "Policy", glyph: "rules", accent: "#7f9fe0", wide: 2 }, make);
  if (open) w.update();
  return w;
}

function make(w) {
  const tabs = el("div", { className: "tabs", aria: { role: "tablist" } }), box = el("div", { className: "content" });
  return { body: el("div", { className: "body rules" }, tabs, box), update() {
    receiptOf(w);
    const again = () => w.update();
    draw(tabs, [state.tab], () => [["map", "Map"], ["limits", "Limits"]].map(([id, name]) => el("button", { type: "button", className: "tab", data: { key: id }, aria: { role: "tab", selected: String(id === state.tab) }, onclick: () => { state.tab = id; again(); } }, name)));
    if (state.tab === "limits") return draw(box, ["limits", P.rules.length, P.principals, P.accepted, P.person, P.away.size, P.hits], () => limits(again));
    draw(box, [state, P.rules.length, P.hits, P.ready], () => (P.rules.length ? map(again) : el("p", { className: "empty" }, health())));
    box._wires?.();
  } };

  function map(again) {
    const { kind, focus } = state, pick = (type, id) => () => { state.focus = focus?.type === type && focus.id === id ? null : { type, id }; if (type === "rule") state.rule = id; again(); };
    const hit = (r) => !focus || (focus.type === "rule" ? r.id === focus.id : focus.type === "who" ? whoOf(r).includes(focus.id) : r.actions.includes(focus.id));
    const shown = P.rules.filter((r) => (!kind || r.kind === kind) && hit(r)).sort((a, b) => a.forbids - b.forbids || a.kind.localeCompare(b.kind));
    const mentioned = new Set(shown.flatMap(whoOf));
    const who = [...new Set([...Object.keys(WHO), ...mentioned])].filter((k) => mentioned.has(k));
    const actions = Object.keys(ACTIONS).filter((a) => (focus?.type === "action" ? a === focus.id : shown.some((r) => r.actions.includes(a))));
    const on = (type, id) => String(focus?.type === type && focus.id === id), nodes = {};
    const node = (type, id, ...inside) => (nodes[`${type} ${id}`] = el("button", { type: "button", className: `gnode ${type}`, data: { key: `${type}-${id}` }, aria: { pressed: on(type, id) }, onclick: pick(type, id) }, ...inside));
    const wires = svg("svg", { class: "wires", "aria-hidden": "true" });
    const graph = el("div", { className: "graph" }, wires,
      el("section", {}, el("h3", {}, "Who"), ...who.map((k) => node("who", k, WHO[k] ?? k))),
      el("section", {}, el("h3", {}, `${shown.length} ${shown.length === 1 ? "rule" : "rules"}`), ...shown.map((r) => { const n = node("rule", r.id, icon(r.forbids ? "close" : "yes", 14), el("span", {}, r.about), P.hits[r.id] && el("i", { title: "Times it refused something here" }, String(P.hits[r.id]))); n.classList.add(r.forbids ? "forbids" : "permits"); return n; })),
      el("section", {}, el("h3", {}, "Actions"), ...actions.map((a) => node("action", a, ACTIONS[a]))));
    box._wires = () => {
      const f = graph.getBoundingClientRect();
      if (!f.width || !graph.isConnected) return;
      wires.setAttribute("viewBox", `0 0 ${f.width} ${f.height}`);
      const at = (n) => { const r = n.getBoundingClientRect(); return { l: r.left - f.left, r: r.right - f.left, y: r.top - f.top + r.height / 2 }; };
      const join = (a, b, r) => { const [p, q] = [at(a), at(b)], m = (p.r + q.l) / 2; return svg("path", { class: `${r.forbids ? "forbids" : "permits"} ${state.rule === r.id ? "lit" : shown.length > 25 ? "faint" : ""}`, d: `M${p.r} ${p.y}C${m} ${p.y} ${m} ${q.y} ${q.l} ${q.y}` }); };
      wires.replaceChildren(...shown.flatMap((r) => { const n = nodes[`rule ${r.id}`]; return [...whoOf(r).map((k) => join(nodes[`who ${k}`], n, r)), ...r.actions.filter((a) => nodes[`action ${a}`]).map((a) => join(n, nodes[`action ${a}`], r))]; }));
    };
    box._seen ??= new ResizeObserver(() => box._wires?.());
    box._seen.disconnect();
    box._seen.observe(graph);
    const chosen = P.rules.find((r) => r.id === state.rule);
    return [
      el("div", { className: "row" },
        el("label", { className: "field" }, el("span", {}, "Start from an action"), (() => { const s = el("select", { data: { key: "from" }, onchange: (e) => { state.focus = e.target.value ? { type: "action", id: e.target.value } : null; again(); } }, el("option", { value: "" }, "Every rule"), ...Object.entries(ACTIONS).map(([a, name]) => el("option", { value: a }, name))); s.value = focus?.type === "action" ? focus.id : ""; return s; })()),
        el("div", { className: "pick", aria: { role: "group", label: "Kind of rule" } }, ...[[null, "All"], ...Object.entries(KINDS)].map(([k, name]) => el("button", { type: "button", data: { key: `kind-${k}` }, aria: { pressed: String(k === kind) }, onclick: () => { state.kind = k; again(); } }, name)))),
      el("p", { className: "soft" }, focus ? "Choose anything to follow it. Choose it again to see every rule." : "Every rule the nodes are enforcing. Choose anything to follow it."),
      chosen && el("section", { className: `rule ${chosen.forbids ? "forbids" : "permits"}`, aria: { label: "The chosen rule" } },
        el("div", {}, el("h3", {}, chosen.about), el("p", { className: "soft" }, `${chosen.forbids ? "Forbids" : "Allows"}. ${KINDS[chosen.kind]} rule ${chosen.id}, version ${P.version}. ${P.hits[chosen.id] ? `It has refused ${P.hits[chosen.id]} ${P.hits[chosen.id] === 1 ? "request" : "requests"} in this tab.` : "It hasn't refused anything in this tab."}`)),
        el("details", {}, el("summary", {}, "The rule itself, in Cedar"), el("pre", {}, chosen.text))),
      graph,
    ];
  }
}

/** The most changes each principal made in any one second, from the log. */
function fastest() {
  const times = {};
  for (const e of events()) (times[e.actor] ??= new Map()).set(e.command, e.time);
  return Object.fromEntries(Object.entries(times).map(([who, m]) => {
    const t = [...m.values()].sort((a, b) => a - b);
    let most = 0;
    for (let i = 0, j = 0; i < t.length; i++) { while (t[i] - t[j] > 1e6) j++; most = Math.max(most, i - j + 1); }
    return [who, most];
  }));
}
function limits() {
  const fast = fastest(), rulesOf = (kind) => el("ul", { className: "given" }, ...P.rules.filter((r) => r.kind === kind).map((r) => el("li", {}, r.about, " ", el("button", { type: "button", className: "code", onclick: () => openRules(r.id) }, r.id))));
  const spend = PEOPLE.map((p) => whois(p.id)).filter((p) => p.state !== "ended" && p.approval_limit).sort((a, b) => b.approval_limit - a.approval_limit), top = Math.log10(Math.max(1e6, spend[0]?.approval_limit ?? 0));
  return [
    el("h3", {}, "Spending"), el("p", { className: "soft" }, "How much each person may approve in one go, on a scale where each step is ten times the last."),
    el("ul", { className: "meters" }, ...spend.map((p) => el("li", {}, el("span", {}, face(p.id, "tiny"), p.name), el("span", { className: "meter" }, el("i", { style: { width: `${((Math.log10(p.approval_limit) - 5) / (top - 5)) * 100}%` } })), el("span", { className: "num" }, money(p.approval_limit))))),
    rulesOf("spend"),
    el("button", { type: "button", onclick: openResources }, "See every budget"),
    el("h3", {}, "Changes per second"), el("p", { className: "soft" }, "The limit for each agent, and the most it has made in one second here."),
    el("ul", { className: "meters" }, ...AGENTS.map((a) => el("li", {}, el("span", {}, face(a.id, "tiny"), a.name), el("span", { className: "meter" }, el("i", { style: { width: `${Math.min(1, (fast[a.id] ?? 0) / a.per_second) * 100}%` } })), el("span", { className: "num" }, `${fast[a.id] ?? 0} of ${a.per_second}`)))),
    rulesOf("rate"),
    el("h3", {}, "Places"), el("p", { className: "soft" }, `${nameOf(P.person)} is ${P.away.has(P.person) ? "travelling abroad" : "in the office"}. You can change that in the menu where you choose who to act as. Agents run in the datacenter.`),
    rulesOf("place"),
  ];
}
