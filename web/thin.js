// Draws any thin app from its manifest. This one file is every generated app's interface.
import { cents, draw, el, face, isAgent, money, nameOf, onDay, shortDay, whois } from "./ui.js";
import { DESK, ORG, P, actAs, appOf, ended, run } from "./platform.js";
import { AGENTS, PEOPLE, day } from "./seed.js";
import { origin } from "./origin.js";
import { arrange } from "./assist.js";
import { closeWindow, openWindow, retitle } from "./os.js";
import { publishButton } from "./chat.js";
import { spaceOf } from "./spaces.js";
import { openOrders } from "./windows.js";
import { commandButton, inspect, receiptOf } from "./parts.js";
import { bench, benchKey, choose } from "./benches.js";

const formState = new Map(); // what someone is typing, by app, so that a new draft doesn't lose it

export function openApp(id, preview = false) {
  const a = appOf(id), m = (preview ? a?.draft : a?.live) ?? a?.draft;
  if (!m) return;
  const key = preview ? `${id}:draft` : id;
  return openWindow(key, { title: m.name, glyph: m.icon, accent: m.accent, wide: 1, space: preview ? null : spaceOf(m) }, (w) => {
    const banner = el("div", { className: "banner" }), tabs = el("div", { className: "tabs", aria: { role: "tablist" } }), content = el("div", { className: "content" });
    const state = { view: 0, adding: false, before: null };
    w.tools.append(el("button", { type: "button", className: "wbtn text", onclick: () => inspect(id, preview) }, "Look inside"));
    return { body: el("div", { className: "body thin" }, banner, tabs, content), update: () => update(w, id, preview, state, { banner, tabs, content }) };
  });
}

function update(w, id, preview, state, box) {
  const a = appOf(id);
  if (!a) return;
  // Once it's published, the preview gives way to the app itself.
  if (preview && a.live_version === a.draft_version) {
    closeWindow(w.id);
    openApp(id);
    return;
  }
  const isDraft = preview && a.live_version !== a.draft_version, m = preview ? a.draft : a.live ?? a.draft;
  retitle(w, m.name);
  receiptOf(w, id);
  const again = () => update(w, id, preview, state, box);
  draw(box.banner, [isDraft, a.draft_version, a.may["desk.publish_app"], P.person], () => isDraft && [
    el("p", {}, el("b", {}, `Draft ${a.draft_version}, not published. `), `Made by ${nameOf(a.drafted_by)} for ${nameOf(a.owner)}. Nobody can save anything in it yet.`),
    publishButton(a, id),
  ]);
  const kindsShown = [...new Set(m.views.map((v) => v.kind).filter(Boolean))];
  const view = m.views[state.view] ?? m.views[0], kind = m.kinds.find((k) => k.id === (view.kind ?? kindsShown[0])), adding = state.adding || isDraft;
  draw(box.tabs, [m.views, state.view, adding, isDraft, kind?.name], () => [
    ...m.views.map((v, i) => el("button", { type: "button", className: "tab", data: { key: `tab${i}` }, aria: { role: "tab", selected: String(i === state.view) }, onclick: () => { state.view = i; state.adding = false; again(); } }, v.title)),
    view.kind && !isDraft && el("button", { type: "button", className: "add", data: { key: "add" }, aria: { expanded: String(adding) }, onclick: () => { state.adding = !state.adding; again(); if (state.adding) box.content.querySelector("input, select")?.focus(); } }, adding ? "Cancel" : `New ${kind.name.toLowerCase()}`),
  ]);
  const rows = P.records.filter((r) => r.app === id && r.kind === view.kind);
  const waiting = [...P.pending.values()].filter((p) => p.place === id);
  draw(box.content, [view, kind, rows, adding, isDraft, waiting, P.person, view.type === "directory" && P.principals, a.version, m.links, view.type === "bench" && benchKey(id)], () => [
    adding && kind && form(id, kind, m, isDraft, state, again),
    ...waiting.map((p) => el("p", { className: "waiting", aria: { role: "status" } }, el("b", {}, p.what), ` ${p.why}`)),
    !(isDraft && !rows.length) && LOOKS[view.type](rows, kind, m, id),
  ]);
  if (isDraft) state.before = kind.fields.map((f) => f.id);
}

// ---------- the form

/** An engine works out its own amount, so nobody's asked for it. */
const asked = (kind) => kind.fields.filter((f) => !kind.engine || f.id !== kind.amount);

function form(id, kind, m, isDraft, state, again) {
  const typed = formState.get(id) ?? {}, before = state.before;
  formState.set(id, typed);
  const error = el("p", { className: "error", aria: { role: "alert" } });
  const field = (f) => {
    const props = { id: `${id}-${f.id}`, name: f.id, required: !f.optional, value: typed[f.id] ?? "", data: { key: `field-${f.id}` }, oninput: (e) => { typed[f.id] = e.target.value; } };
    const options = f.type === "person" ? PEOPLE.map((p) => [p.id, p.name]) : f.options?.map((o) => [o, o]);
    let input;
    if (options) {
      input = el("select", props, el("option", { value: "" }, "Choose"), ...options.map(([value, text]) => el("option", { value }, text)));
      input.value = typed[f.id] ?? "";
    } else input = el("input", { ...props, type: f.type === "date" ? "date" : "text", inputMode: f.type === "money" ? "decimal" : f.type === "number" ? "numeric" : "text", maxLength: 400, placeholder: f.type === "money" ? "0.00" : "" });
    const fresh = isDraft && before && !before.includes(f.id);
    return el("label", { className: `field ${fresh ? "fresh" : ""}` }, el("span", {}, f.label, f.optional && el("i", {}, " optional"), f.type === "money" && el("i", {}, " USD")), input);
  };
  const submit = async (e) => {
    e.preventDefault();
    const fields = {};
    for (const f of asked(kind)) {
      const v = (typed[f.id] ?? "").trim();
      if (!v) continue;
      fields[f.id] = f.type === "money" ? cents(v) : f.type === "number" ? Number(v) : v;
      if (fields[f.id] === null || Number.isNaN(fields[f.id])) { error.textContent = `${f.label} should be a number, such as 1,200.`; return; }
    }
    if (isDraft) { error.textContent = "This is a draft. Once someone publishes it, this button will work."; return; }
    state.adding = false;
    again();
    const body = { app: id, kind: kind.id, cost_center: whois(P.person).cost_center, amount: kind.amount ? fields[kind.amount] ??= 0 : 0, fields: JSON.stringify(fields) };
    const r = await run(DESK, "desk.create", body, { what: `Add ${nameOf(fields[kind.title])}`, place: id });
    if (!r.ok) return;
    formState.delete(id);
    choose(id, `rec_${r.id.slice(4)}`);
    if (kind.engine) return;
    // If the first thing it needs is approval, their assistant takes it from here.
    const first = kind.steps?.find((s) => s.approve && s.from === kind.stages[0]);
    if (first) arrange(`rec_${r.id.slice(4)}`, first.to, r.receipt.as);
  };
  return el("form", { className: "form", onsubmit: submit }, ...asked(kind).map(field), el("div", { className: "send" }, el("button", { className: "primary" }, `Add ${kind.name.toLowerCase()}`), error));
}

// ---------- the ways of looking

const show = (f, v) => (v == null || v === "" ? "" : f.type === "money" ? money(v) : f.type === "date" ? shortDay(v) : f.type === "person" ? nameOf(v) : String(v));

/** The buttons a record's next steps give. Policy already said which the person may use; the others say why not. `brief` leaves out all but approvals. */
export function steps(r, kind, m, id, brief) {
  const next = kind.steps?.filter((s) => s.from === r.stage && (!brief || s.approve)) ?? [];
  const link = m.links?.find((l) => l.kind === kind.id && l.stage === r.stage);
  return [
    ...next.map((s) => {
      const command = s.approve ? "desk.approve" : "desk.move";
      return commandButton({ label: s.label, may: r.may[command], cell: DESK, name: command, body: { record: r.id, stage: s.to }, what: `${s.label}: ${nameOf(r.title)}${r.amount ? `, ${money(r.amount)}` : ""}`, place: id, key: `${id}-${r.id}-${s.to}`, about: r.id });
    }),
    link && !brief && el("button", { type: "button", data: { key: `${r.id}-link` }, onclick: () => openOrders(Object.fromEntries(Object.entries(link.fill).map(([k, f]) => [k, r.fields[f]]))) }, link.label),
  ];
}
function card(r, kind, m, id) {
  const rest = kind.fields.filter((f) => f.id !== kind.title && f.id !== kind.amount && r.fields[f.id]);
  return el("article", { className: "card" },
    el("h4", {}, nameOf(r.title), " ", origin(r.id, r.made_by, { what: nameOf(r.title) })),
    kind.amount && el("strong", { className: "sum" }, money(r.amount)),
    el("dl", {}, ...rest.map((f) => el("div", {}, el("dt", {}, f.label), el("dd", {}, show(f, r.fields[f.id]))))),
    el("p", { className: "by" }, face(r.owner, "tiny"), nameOf(r.owner), r.approved_by && `, approved by ${nameOf(r.approved_by)}`, r.approved_by === "policy" && origin(r.id, "policy", { what: "this approval" })),
    el("div", { className: "acts" }, ...steps(r, kind, m, id)));
}
const nothing = (kind) => el("p", { className: "empty" }, `${nameOf(P.person)} can't see any ${kind.name.toLowerCase()} records here. ${kind.amount ? "Try acting as someone else, or add one." : "Add one, or try acting as someone else."}`);

const LOOKS = {
  bench: (rows, kind, m, id) => bench(rows, kind, m, id, { steps, origin, nothing }),
  board(rows, kind, m, id) {
    if (!rows.length) return nothing(kind);
    return el("div", { className: "board" }, ...kind.stages.map((stage) => {
      const here = rows.filter((r) => r.stage === stage);
      return el("section", { className: "column" }, el("h3", {}, stage, el("span", {}, kind.amount && here.length ? money(here.reduce((n, r) => n + r.amount, 0)) : String(here.length))), ...here.map((r) => card(r, kind, m, id)));
    }));
  },
  table(rows, kind, m, id) {
    if (!rows.length) return nothing(kind);
    return el("div", { className: "scroll" }, el("table", {},
      el("thead", {}, el("tr", {}, ...kind.fields.map((f) => el("th", { className: f.type === "money" ? "num" : "" }, f.label)), el("th", {}, "Stage"), el("th", {}, el("span", { className: "sr" }, "Actions")))),
      el("tbody", {}, ...rows.map((r) => el("tr", {}, ...kind.fields.map((f) => el("td", { className: f.type === "money" ? "num" : "" }, show(f, r.fields[f.id]))), el("td", {}, r.stage), el("td", { className: "acts" }, origin(r.id, r.made_by, { what: nameOf(r.title) }), ...steps(r, kind, m, id)))))));
  },
  /** Six weeks from the start of this one, with a bar for each record. */
  calendar(rows, kind, m, id) {
    if (!rows.length) return nothing(kind);
    const dates = kind.fields.filter((f) => f.type === "date"), days = 42;
    const first = onDay(day(-new Date().getDay())), at = (s) => Math.round((onDay(s) - first) / 86_400_000);
    const sorted = [...rows].sort((a, b) => at(a.fields[dates[0].id]) - at(b.fields[dates[0].id]));
    const today = new Date().getDay();
    return el("div", { className: "calendar" },
      el("div", { className: "weeks" }, ...[0, 1, 2, 3, 4, 5].map((w) => el("span", {}, new Date(first.getTime() + w * 7 * 86_400_000).toLocaleDateString("en-US", { month: "short", day: "numeric" })))),
      ...sorted.map((r) => {
        const from = at(r.fields[dates[0].id]), to = dates[1] ? at(r.fields[dates[1].id]) : from;
        const inside = to >= 0 && from < days, a = Math.max(0, from), b = Math.min(days - 1, to);
        return el("div", { className: "lane" },
          el("div", { className: "who" }, face(r.owner, "tiny"), el("b", {}, nameOf(r.title)), origin(r.id, r.made_by, { what: nameOf(r.title) }), el("span", {}, `${nameOf(r.owner)}, ${shortDay(r.fields[dates[0].id])}${dates[1] ? ` to ${shortDay(r.fields[dates[1].id])}` : ""}, ${r.stage.toLowerCase()}`), el("span", { className: "acts" }, ...steps(r, kind, m, id))),
          el("div", { className: "track", style: { "--today": `${((today + 0.5) / days) * 100}%` } }, inside && el("i", { className: r.approved_by || !kind.steps.some((s) => s.approve) ? "" : "open", style: { left: `${(a / days) * 100}%`, width: `${((b - a + 1) / days) * 100}%` } })));
      }));
  },
  /** People and agents come from the directory that signs everyone in, so ending access here ends it everywhere. */
  directory(_rows, _kind, _m, id) {
    const me = whois(P.person), it = me.team === "it", stopper = it || me.team === "exec";
    const person = (p) => el("article", { className: `badge ${ended(p.id) ? "gone" : ""}` }, face(p.id), el("div", {}, el("h4", {}, p.name), el("p", {}, p.title), el("p", { className: "soft" }, ended(p.id) ? "Access ended" : isAgent(p.id) ? `Acts for ${nameOf(p.owner)}` : p.approval_limit ? `Approves up to ${money(p.approval_limit)}` : "No approval limit")),
      !ended(p.id) && p.id !== P.person && (isAgent(p.id) ? stopper || p.owner === P.person : it) && el("button", { type: "button", className: "quiet", data: { key: `end-${p.id}` }, onclick: () => endAccess(p.id, id) }, isAgent(p.id) ? "Stop" : "End access"),
      !ended(p.id) && !isAgent(p.id) && p.id !== P.person && el("button", { type: "button", className: "quiet", data: { key: `be-${p.id}` }, onclick: () => actAs(p.id) }, "Act as"));
    return [
      el("p", { className: "soft" }, it ? "You're in IT, so you can end someone's access. It stops working in every app within about a second." : "Sam Idowu in IT can end someone's access. Everyone else can only look."),
      el("h3", {}, "People"), el("div", { className: "badges" }, ...PEOPLE.map(person)),
      el("h3", {}, "Agents"), el("div", { className: "badges" }, ...AGENTS.map(person)),
    ];
  },
};
export const endAccess = (who, place) => (isAgent(who)
  ? run(ORG, "org.end_agent", { agent: who }, { what: `Stop ${nameOf(who)}`, place })
  : run(ORG, "org.end_person", { person: who }, { what: `End ${nameOf(who)}'s access`, place }));
