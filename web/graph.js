import { organization, agents } from "./organization.js";
// The rules as a map: who they're about, what each says, and the actions it covers. All of it comes from the
// policy text the nodes are enforcing, which anyone may read.
import { draw, el, face, icon, money, nameOf, svg } from "./ui.js";
import { P, directoryPeople, events, health, unitPath } from "./platform.js";
import { policyControl } from "./directory.js";
import { memberships, restrictionSources } from "./org-map.js";
import { receiptOf } from "./parts.js";
import { openResources } from "./resources.js";
import { openWindow, windows } from "./os.js";
import { AGENTS } from "./seed.js";
import { ACTIONS, KINDS } from "./rules.js";
import { chromePolicy, chromeKey } from "./chrome.js";

const TEAM = { eng: "Engineering", exec: "Chief executive", finance: "Finance", people: "People team", sales: "Sales", it: "IT", marketing: "Marketing", pending: "Awaiting access" };
const WHO = { any: "Everyone", Person: "People", Agent: "Agents", Service: "Setup", ...TEAM };
const whoOf = (r) => [r.principal ?? "any", ...r.teams];
const state = { tab: "map", kind: null, focus: { type: "action", id: "approve_record" }, rule: "record.approve" };

export function openOrganization() {
  state.tab = "organization";
  return openRules();
}

export function openChromePolicy() {
  state.tab = "chrome";
  return openRules();
}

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
    draw(tabs, [state.tab], () => [["organization", "Organization"], ["agents", "Agents"], ["map", "Map"], ["scopes", "Groups & OUs"], ["limits", "Limits"], ["chrome", "Chrome"]].map(([id, name]) => el("button", { type: "button", className: "tab", data: { key: id }, aria: { role: "tab", selected: String(id === state.tab) }, onclick: () => { state.tab = id; box.scrollTop = 0; again(); } }, name)));
    if (state.tab === "organization" || state.tab === "agents") {
      return draw(box, [state, P.organization, P.principals, P.viewer, P.person, P.away.has(P.person)], () =>
        P.organization && P.principals.length ? (state.tab === "agents" ? agents : organization)(state, again) :
          el("p", { className:"empty" }, health()));
    }
    if (state.tab === "scopes") return draw(box, ["scopes", state.scope, P.viewer, P.groups, P.units, P.principals, P.directorySessions], () => scopes(again));
    if (state.tab === "chrome") return draw(box, ["chrome", chromeKey()], () => chromePolicy(w));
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

// Inspect the same directory memberships used to construct the Cedar entities.
function scopes(again) {
  const path = u => unitPath(u.id).map(p=>p.name).join(" › ");
  const units = [...P.units].sort((a,b)=>path(a).localeCompare(path(b)));
  const scope = [...units,...P.groups].find(s=>s.id===state.scope) ?? units[0];
  if (!scope || !P.principals.length) return el("p",{className:"empty"},"Directory policies are unavailable for this session.");
  const options = (label,items,name) => el("optgroup",{label},
    ...items.map(s=>el("option",{value:s.id,selected:s.id===scope.id},name(s))));
  const picker = el("select",{data:{key:"scope"},onchange:e=>{state.scope=e.target.value;again();}},
    options("Organizational units",units,path), options("Groups",P.groups,g=>g.name));
  const members = directoryPeople().filter(p=>scope.members ? scope.members.includes(p.id) : unitPath(p.ou).some(u=>u.id===scope.id));
  const inherited = !scope.members && restrictionSources(unitPath(scope.parent));
  const direct = [scope.mail_blocked && "Email blocked",scope.office_only && "Office sessions required"].filter(Boolean);
  return [
    el("label",{className:"field"},el("span",{},"Group or organizational unit"),picker),
    el("div",{className:"row"},el("h3",{},scope.name),policyControl(scope,members,"rules")),
    el("p",{},direct.join(" · ") || "No restrictions set here"),
    inherited && el("p",{className:"soft"},"Inherited · "+inherited),
    el("p",{className:"soft"},"Restrictions from a person’s account, groups and parent units apply together. Each restriction stays in effect until all its sources are cleared."),
    el("h3",{},"Effective policies · "+members.length),
    el("div",{className:"scope-members"},members.map(p=>{
      const sources = [...unitPath(p.ou),...memberships(p.id),{...p,name:"account"}];
      return el("div",{data:{person:p.id}},face(p.id,"tiny"),el("div",{},el("b",{},p.name),
        el("p",{className:"soft"},p.state==="active" ? restrictionSources(sources) || "No email or location restrictions"
          : p.state==="ended" ? "Access ended" : "Suspended")));
    })),
    el("details",{},el("summary",{},"Cedar membership condition"),el("code",{},'principal in Team::"'+scope.id+'"')),
  ];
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
  const spend = directoryPeople().filter((p) => p.state === "active" && p.approval_limit).sort((a, b) => b.approval_limit - a.approval_limit), top = Math.log10(Math.max(1e6, spend[0]?.approval_limit ?? 0));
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
