// Draws any thin app from its manifest. This one file is every generated app's interface.
import { cents, draw, el, face, isAgent, money, nameOf, onDay, shortDay, whois } from "./ui.js";
import { DESK, ORG, P, actAs, appOf, ended, run } from "./platform.js";
import { AGENTS, PEOPLE, day } from "./seed.js";
import { origin } from "./origin.js";
import { arrange } from "./assist.js";
import { closeWindow, openWindow, retitle, windows } from "./os.js";
import { publishButton } from "./chat.js";
import { spaceOf } from "./spaces.js";
import { openOrders } from "./windows.js";
import { btn, choose, delegate, field as label, schedule, workersFor } from "./jobs.js";
import { application, boardHTML, download } from "./public.js";
import { review } from "./checks.js";
import { openWorld } from "./world.js";
import { openForge } from "./forge.js";
import { commandButton, inspect, receiptOf, sheet } from "./parts.js";
import { bench, benchKey, choose as chooseCase } from "./benches.js";

const formState = new Map(); // what someone is typing, by app, so that a new draft doesn't lose it

export function openApp(id, preview = false) {
  const a = appOf(id), m = (preview ? a?.draft : a?.live) ?? a?.draft;
  if (!m) return;
  const key = preview ? `${id}:draft` : id;
  return openWindow(key, { title: m.name, glyph: m.icon, accent: m.accent, wide: 1, space: preview ? null : spaceOf(m) }, (w) => {
    const banner = el("div", { className: "banner" }), tabs = el("div", { className: "tabs", aria: { role: "tablist" } }), content = el("div", { className: "content" });
    const state = { view: 0, adding: false, before: null };
    const filter = el("div", { className: "tools-row" });
    w.showKind = (kind) => {
      const view = appOf(id).live.views.findIndex((v) => v.kind === kind);
      Object.assign(state, { view, adding: false, editing: null, search: "", stage: "" });
      w.update();
    };
    w.enter = (kind, values, editing = null) => {
      const view = appOf(id).live.views.findIndex((v) => v.kind === kind);
      if (view < 0) return;
      Object.assign(state, { view, adding: true, editing, search: "", stage: "" });
      formState.set([P.person, id, kind, editing?.id].join("/"), values);
      w.update();
      w.body.scrollTop = 0;
    };
    if (id === "app_fleet") w.tools.append(btn("Assignments", () => openForge("jobs"), "wbtn text"));
    w.tools.append(el("button", { type: "button", className: "wbtn text", onclick: () => inspect(id, preview) }, "Look inside"));
    return { body: el("div", { className: "body thin" }, banner, tabs, filter, content), update: () => update(w, id, preview, state, { banner, tabs, filter, content }) };
  });
}

function update(w, id, preview, state, box) {
  const a = appOf(id);
  if (state.person !== P.person) Object.assign(state, { person: P.person, adding: false, editing: null, stage: "", search: "" });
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
  const inbox = id === "app_hr" && !isDraft && state.view === -1;
  const due = P.prompts.filter((q) => q.reviewer === P.person && !q.answer).length;
  draw(box.tabs, [m.views, state.view, adding, isDraft, kind?.name, due], () => [
    ...m.views.map((v, i) => el("button", { type: "button", className: "tab", data: { key: `tab${i}` }, aria: { role: "tab", selected: String(i === state.view) }, onclick: () => { Object.assign(state, { view: i, adding: false, editing: null, search: "", stage: "" }); again(); } }, v.title)),
    id === "app_hr" && !isDraft && el("button", { type: "button", className: "tab", aria: { role: "tab", selected: String(inbox) },
      onclick: () => { Object.assign(state, { view: -1, adding: false, editing: null }); again(); } }, "Reviews", due ? " · " + due : ""),
    view.kind && !isDraft && el("button", { type: "button", className: "add", data: { key: "add" }, aria: { expanded: String(adding) }, onclick: () => { state.editing = null; state.adding = !state.adding; again(); if (state.adding) box.content.querySelector("input, select")?.focus(); } }, adding ? "Cancel" : `New ${kind.name.toLowerCase()}`),
  ]);
  if (inbox) {
    draw(box.filter, "inbox", () => []);
    draw(box.content, ["inbox", P.prompts, P.person], () => P.prompts.length ? P.prompts.map(invitation) :
      el("p", { className: "empty" }, "No invitations. Interview and performance review requests appear here."));
    return;
  }
  const all = P.records.filter((r) => r.app === id && r.kind === view.kind);
  draw(box.filter, [id, view, isDraft, P.person, adding, !!all.length], () => {
    if (isDraft || !view.kind || adding) return [];
    const search = el("input", { type: "search", placeholder: "Search all fields", aria: { label: "Search all fields" },
      value: state.search, oninput: (e) => { state.search = e.target.value; again(); } });
    const stage = choose([["", "All stages"], ...kind.stages.map((s) => [s, s])], { aria: { label: "Filter by stage" },
      onchange: (e) => { state.stage = e.target.value; again(); } });
    stage.value = state.stage;
    return [all.length > 0 && el("div", { className: "search" }, search, stage),
      id === "app_hr" && view.kind === "candidate" && whois(P.person).team === "people" && importApplication(w),
      (id === "app_hr" && view.kind === "role" || id === "app_incidents") &&
        btn(id === "app_hr" ? "Export job board" : "Export status page", () => exportPage(id === "app_hr" ? "jobs" : "status"))];
  });
  const rows = all.filter((r) => (!state.stage || r.stage === state.stage) &&
    [r.title, nameOf(r.owner), ...Object.values(r.fields).map(display)].join(" ").toLowerCase().includes(state.search.toLowerCase().trim()));
  const waiting = [...P.pending.values()].filter((p) => p.place === id);
  draw(box.content, [view, kind, rows, state.editing?.id, state.stage, adding, isDraft, waiting, P.person, view.type === "directory" && P.principals, a.version, m.links, view.type === "bench" && benchKey(id)], () => [
    adding && kind && form(id, kind, m, isDraft, state, again),
    ...waiting.map((p) => el("p", { className: "waiting", aria: { role: "status" } }, el("b", {}, p.what), ` ${p.why}`)),
    !rows.length && all.length ? el("p", { className: "empty" }, "No matches. Change the search or stage filter.") :
      !(isDraft && !rows.length) && LOOKS[view.type](rows, kind, m, id, state.stage),
  ]);
  if (isDraft) state.before = kind.fields.map((f) => f.id);
}

// ---------- the form

/** An engine works out its own amount, so nobody's asked for it. */
const asked = (kind) => kind.fields.filter((f) => !kind.engine || f.id !== kind.amount);

function form(id, kind, m, isDraft, state, again) {
  const key = [P.person, id, kind.id, state.editing?.id].join("/"), editing = state.editing;
  const typed = formState.get(key) ?? Object.create(null), before = state.before;
  formState.set(key, typed);
  const worker = choose(workersFor("create_record").map((a) => [a.id, a.name]));
  const timer = schedule();
  const invitation = P.prompts.find((q) => q.record === editing?.id);
  const locked = invitation ? [...Object.keys(JSON.parse(invitation.brief)), invitation.field, "subject", "interviewer", "manager"] : [];
  const error = el("p", { className: "error", aria: { role: "alert" } });
  const field = (f) => {
    const props = { id: `${id}-${f.id}`, name: f.id, required: !f.optional, value: typed[f.id] ?? "", data: { key: `field-${f.id}` }, oninput: (e) => { typed[f.id] = e.target.value; } };
    const link = id === "app_hr" && (f.id === "role" || f.id === "candidate");
    const repo = id === "app_fleet" && kind.id === "issue" && f.id === "repo";
    const commit = id === "app_fleet" && kind.id === "issue" && f.id === "commit";
    const options = repo ? [...new Set([...P.apps.map((a) => a.id), ...P.forge.map((c) => c.app)])].map((id) => [id, id]) :
      commit ? P.forge.filter((c) => c.merged_by).map((c) => [c.oid, c.app + " · " + c.oid.slice(0, 9) + " " + c.message]) :
      link ? P.records.filter((r) => r.app === id && r.kind === f.id &&
      (r.id === typed[f.id] || (f.id === "role" ? ["Open", "Interviewing"].includes(r.stage) : r.stage === "Hired"))).map((r) => [r.id, r.title]) :
      f.type === "person" ? PEOPLE.map((p) => [p.id, p.name]) : f.options?.map((o) => [o, o]);
    const prose = ["description", "criteria", "screening", "terms", "goals", "feedback", "skills", "public", "mitigation", "reflection", "notes"].includes(f.id);
    props.disabled = !!editing && (kind.amount === f.id || link || !!editing.approved_by && !["handoff", "success", "next", "asset", "tracking", "notice", "outcome"].includes(f.id));
    if (locked.includes(f.id)) props.disabled = true;
    if (editing?.stage === "Fixed" && (repo || commit)) props.disabled = true;
    if (id === "app_hr" && f.id === "listing") props.disabled = true;
    let input;
    if (options) {
      input = el("select", props, el("option", { value: "" }, "Choose"), ...options.map(([value, text]) => el("option", { value }, text)));
      input.value = typed[f.id] ?? "";
    } else if (prose) input = el("textarea", { ...props, rows: 3, maxLength: 400 });
    else input = el("input", { ...props, type: f.type === "date" ? "date" : "text", inputMode: f.type === "money" ? "decimal" : f.type === "number" ? "numeric" : "text", maxLength: 400, placeholder: f.type === "money" ? "0.00" : "" });
    const fresh = isDraft && before && !before.includes(f.id);
    return el("label", { className: `field ${fresh ? "fresh" : ""} ${prose ? "prose" : ""}` }, el("span", {}, f.label, f.optional && el("i", {}, " optional"), f.type === "money" && el("i", {}, " USD")), input);
  };
  const submit = async (e) => {
    e.preventDefault();
    const fields = Object.create(null);
    for (const f of asked(kind)) {
      const v = (typed[f.id] ?? "").trim();
      if (!v) continue;
      fields[f.id] = f.type === "money" ? cents(v) : f.type === "number" ? Number(v) : v;
      if (fields[f.id] === null || Number.isNaN(fields[f.id])) { error.textContent = `${f.label} should be a number, such as 1,200.`; return; }
    }
    if (isDraft) { error.textContent = "This is a draft. Once someone publishes it, this button will work."; return; }
    if (!fields[kind.title]) { error.textContent = "Enter a name for this record."; return; }
    const body = { app: id, kind: kind.id, cost_center: whois(P.person).cost_center, amount: kind.amount ? fields[kind.amount] ??= 0 : 0, fields: JSON.stringify(fields) };
    const later = e.submitter?.value === "later";
    const r = editing ? await run(DESK, "desk.edit", { record: editing.id, revision: String(editing.revision), fields: body.fields }, { what: "Save changes", place: id })
      : later ? await delegate(worker.value, "Add " + fields[kind.title].slice(0, 180), "desk.create", body, timer.read(), id)
      : await run(DESK, "desk.create", body, { what: `Add ${nameOf(fields[kind.title])}`, place: id });
    if (!r?.ok) { error.textContent = r?.receipt?.why ?? ""; return; }
    formState.delete(key);
    state.adding = false;
    state.editing = null;
    again();
    if (editing || later) return;
    chooseCase(id, `rec_${r.id.slice(4)}`);
    if (kind.engine) return;
    // If the first thing it needs is approval, their assistant takes it from here.
    const first = kind.steps?.find((s) => s.approve && s.from === kind.stages[0]);
    if (first) arrange(`rec_${r.id.slice(4)}`, first.to, r.receipt.as);
  };
  const allow = !editing && !isDraft && worker.options.length > 0 && (id !== "app_hr" || kind.id === "leave");
  return el("form", { className: "form", onsubmit: submit }, ...asked(kind).map(field),
    invitation && el("p", { className: "soft prose" }, `Question details are locked. ${nameOf(invitation.reviewer)} responds in People → Reviews.`),
    el("div", { className: "send" }, el("button", { className: "primary" }, editing ? "Save changes" : `Add ${kind.name.toLowerCase()}`), error),
    allow && el("details", { className: "prose" }, el("summary", {}, "Delegate this record"),
      el("p", { className: "soft" }, "Each run creates a new record with these exact fields. Manage signed work in Forge → Assignments."),
      el("div", { className: "form" }, label("Agent", worker), timer.fields, el("button", { value: "later" }, "Review assignment"))));
}

// ---------- the ways of looking

const display = (v) => P.records.find((r) => r.id === v)?.title ?? nameOf(v);
const show = (f, v) => (v == null || v === "" ? "" : f.type === "money" ? money(v) : f.type === "date" ? shortDay(v) : f.type === "person" ? nameOf(v) : String(display(v)));

/** The buttons a record's next steps give. Policy already said which the person may use; the others say why not. `brief` leaves out all but approvals. */
export function steps(r, kind, m, id, brief) {
  const next = kind.steps?.filter((s) => s.from === r.stage && (!brief || s.approve)) ?? [];
  const link = m.links?.find((l) => l.kind === kind.id && l.stage === r.stage);
  return [
    ...next.map((s) => {
      const command = s.approve ? "desk.approve" : "desk.move";
      return commandButton({ label: s.label, may: r.may[command], cell: DESK, name: command, body: { record: r.id, stage: s.to, revision: String(r.revision) }, what: `${s.label}: ${nameOf(r.title)}${r.amount ? `, ${money(r.amount)}` : ""}`, place: id, key: `${id}-${r.id}-${s.to}`, about: r.id });
    }),
    !brief && actions(r, kind, id),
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
  board(rows, kind, m, id, filter) {
    if (!rows.length) return nothing(kind);
    return el("div", { className: "board" }, ...kind.stages.filter((s) => !filter || s === filter).map((stage) => {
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
    // Only leave uses a span. A contract's notice deadline is independent of its renewal.
    const dates = kind.fields.filter((f) => f.type === "date" && !f.optional), days = 42;
    const first = onDay(day(-new Date().getDay())), at = (s) => Math.round((onDay(s) - first) / 86_400_000);
    const sorted = [...rows].sort((a, b) => at(a.fields[dates[0].id]) - at(b.fields[dates[0].id]));
    const today = new Date().getDay();
    return el("div", { className: "calendar" },
      el("div", { className: "weeks" }, ...[0, 1, 2, 3, 4, 5].map((w) => el("span", {}, new Date(first.getTime() + w * 7 * 86_400_000).toLocaleDateString("en-US", { month: "short", day: "numeric" })))),
      ...sorted.map((r) => {
        const range = id === "app_hr" && kind.id === "leave";
        const from = at(r.fields[dates[0].id]), to = range ? at(r.fields.to) : from;
        const detail = range ? " to " + shortDay(r.fields.to) : id === "app_rooms" ? " · " + r.fields.room + " · " + r.fields.time
          : id === "app_contracts" && r.fields.notice ? " · Notice by " + shortDay(r.fields.notice) : "";
        const inside = to >= 0 && from < days, a = Math.max(0, from), b = Math.min(days - 1, to);
        return el("div", { className: "lane" },
          el("div", { className: "who" }, face(r.owner, "tiny"), el("b", {}, nameOf(r.title)), origin(r.id, r.made_by, { what: nameOf(r.title) }), el("span", {}, `${nameOf(r.owner)}, ${shortDay(r.fields[dates[0].id])}${detail}, ${r.stage.toLowerCase()}`), el("span", { className: "acts" }, ...steps(r, kind, m, id))),
          el("div", { className: "track", style: { "--today": `${((today + 0.5) / days) * 100}%` } }, inside && el("i", { className: r.approved_by || !kind.steps?.some((s) => s.approve) ? "" : "open", style: { left: `${(a / days) * 100}%`, width: `${((b - a + 1) / days) * 100}%` } })));
      }));
  },
  /** People and agents come from the directory that signs everyone in, so ending access here ends it everywhere. */
  directory(_rows, _kind, _m, id) {
    const me = whois(P.person), it = me.team === "it", stopper = it || me.team === "exec";
    const changeProfile = (p, action) => {
      const evidence = el("input", { required: true, minLength: 4, maxLength: 160 });
      const grant = action === "grant";
      const what = (grant ? "Grant Engineering access to " : "Promote ") + p.name;
      sheet(what, [el("form", { className:"world-editor", onsubmit: (e) => {
        e.preventDefault();
        document.getElementById("sheet").close();
        review({ label: grant ? "Grant access" : "Sign promotion", place:id, what, cell:ORG, name:"org."+action, body:{person:p.id,evidence:evidence.value} });
      }}, el("p",{},grant ? "Standard engineering profile with no spending authority. Demo pay is $5,000 per month." : "Engineering lead with a $5,000 approval limit and $6,000 monthly pay. Enter the review reference without private feedback."),
        label(grant ? "Employee record ID from Onboarding" : "Shared review ID from Performance",evidence),el("button",{className:"primary"},"Review change"))]);
    };
    const person = (p) => el("article", { className: `badge ${ended(p.id) ? "gone" : ""}` }, face(p.id), el("div", {}, el("h4", {}, p.name), el("p", {}, p.title), el("p", { className: "soft" }, ended(p.id) ? "Access ended" : isAgent(p.id) ? `Acts for ${nameOf(p.owner)}` : p.approval_limit ? `Approves up to ${money(p.approval_limit)}` : "No approval limit")),
      it && !ended(p.id) && p.team === "pending" && btn("Grant Engineering access", () => changeProfile(p, "grant")),
      me.team === "exec" && !ended(p.id) && p.profile === "engineer" && btn("Promote to lead", () => changeProfile(p, "promote")),
      !ended(p.id) && p.id !== P.person && (isAgent(p.id) ? stopper || p.owner === P.person : it) && el("button", { type: "button", className: "quiet", data: { key: `end-${p.id}` }, onclick: () => endAccess(p.id, id) }, isAgent(p.id) ? "Stop" : "End access"),
      !ended(p.id) && !isAgent(p.id) && p.id !== P.person && el("button", { type: "button", className: "quiet", data: { key: `be-${p.id}` }, onclick: () => actAs(p.id) }, "Act as"));
    return [
      el("p", { className: "soft" }, it ? "You're in IT, so you can end someone's access. It stops working in every app within about a second." : "Sam Idowu can grant or end access. Victoria Hale can sign a promotion using a shared performance review."),
      el("h3", {}, "People"), el("div", { className: "badges" }, ...PEOPLE.map((p) => person(P.principals.find((row)=>row.id===p.id) ?? p))),
      el("h3", {}, "Agents"), el("div", { className: "badges" }, ...AGENTS.map(person)),
    ];
  },
};
export const endAccess = (who, place) => (isAgent(who)
  ? run(ORG, "org.end_agent", { agent: who }, { what: `Stop ${nameOf(who)}`, place })
  : run(ORG, "org.end_person", { person: who }, { what: `End ${nameOf(who)}'s access`, place }));

function actions(r, kind, id) {
  const start = (name, fields, record) => windows.get(id)?.enter(name, fields, record);
  const edit = () => start(r.kind, Object.fromEntries(kind.fields.map((f) => {
    const v = r.fields[f.id];
    return [f.id, v == null ? "" : f.type === "money" ? (v / 100).toFixed(2) : String(v)];
  })), r);
  const role = id === "app_hr" && r.kind === "role" && r.approved_by && ["Open", "Interviewing"].includes(r.stage);
  const release = role || id === "app_incidents" && r.fields.public;
  const canEdit = !kind.engine && r.may["desk.edit"]?.allow && kind.steps?.some((s) => s.from === r.stage)
    && (!r.approved_by || ["app_crm", "app_kits", "app_contracts"].includes(id));
  return [
    canEdit && btn("Edit", edit),
    id === "app_fleet" && kind.id === "issue" && appOf(r.fields.repo)?.owner === P.person &&
      r.stage === "In progress" && btn("Propose fix", () => openForge("editor", r.fields.repo)),
    release && r.may["desk.release"]?.allow && commandButton({ label: r.listing ? "Withdraw listing" : "List publicly",
      cell: DESK, name: "desk.release", may: r.may["desk.release"], key: "list-" + r.id, place: id,
      body: { record: r.id, revision: String(r.revision), listed: r.listing ? 0 : 1 },
      what: (r.listing ? "Withdraw " : "List ") + r.title }),
    id === "app_hr" && r.title === nameOf("person_mina") &&
      ((r.kind === "employee" && r.fields.candidate && !["Leaving","Departed"].includes(r.stage)) ||
       (r.kind === "performance" && r.fields.subject === "person_mina" && r.stage === "Shared")) &&
      btn("Show directory reference", () => sheet("Directory reference", [
        el("p",{},r.kind === "employee" ? "Give this ID to Sam in IT to grant access from People → Directory." :
          "Victoria can use this ID in People → Directory to promote the active employee."),
        el("input",{readOnly:true,value:r.id,onclick:(e)=>e.target.select(),aria:{label:"Record ID"}})])),
    r.listing && btn("Open public site", () => openWorld("site")),
    id === "app_hr" && r.kind === "candidate" && r.stage === "Interview" && btn("Invite by calendar", () => openWorld("compose", { channel: "calendar", message: "Interview · "+r.fields.interview+" · "+r.fields.time })),
    id === "app_hr" && r.kind === "employee" && r.stage === "Preboarding" && btn("Ship equipment", () => openWorld("compose", { channel: "ship" })),
    r.listing && el("small", {}, "Listed · Changing this record removes it from the next export."),
    role && whois(P.person).team === "people" && btn("Add applicant", () => start("candidate", { role: r.id })),
    id === "app_hr" && r.kind === "candidate" && r.stage === "Hired" && r.may["desk.edit"].allow &&
      btn("Start onboarding", () => start("employee", { name: r.title, candidate: r.id, position: display(r.fields.role) })),
    id === "app_hr" && r.kind === "employee" && r.stage === "Active" && r.may["desk.edit"].allow &&
      btn("Set goals", () => start("performance", { employee: r.title, manager: r.fields.manager, ...(r.title === nameOf("person_mina") ? { subject: "person_mina" } : {}) })),
    id === "app_hr" && r.kind === "employee" && r.stage === "Preboarding" && appOf("app_kits")?.live &&
      btn("Request kit", () => openApp("app_kits").enter("kit", { who: r.title, needed_by: r.fields.start })),
    id === "app_contracts" && r.stage === "Renewal due" &&
      btn("Draft renewal", () => start("contract", { party: r.title, kind: r.fields.kind, lead: r.fields.lead, value: String(r.amount / 100) })),
  ];
}

function importApplication(w) {
  const issue = el("span", { className: "error", aria: { role: "alert" } });
  const file = el("input", { type: "file", accept: ".json", hidden: true, onchange: async () => {
    const selected = file.files[0], who = P.person;
    if (!selected) return;
    try {
      if (selected.size > 8192) throw new Error("Application exceeds 8 KB.");
      const text = await selected.text();
      if (P.person === who) w.enter("candidate", application(text, P.records));
    } catch (e) { issue.textContent = e.message; }
    file.value = "";
  } });
  return [file, btn("Import application", () => file.click()), issue];
}

function exportPage(page) {
  const jobs = page === "jobs", items = P.board.filter((i) => i.page === page);
  const email = el("input", { type: "email", required: true, placeholder: "hiring@example.org" });
  sheet(jobs ? "Job board" : "Service status", [
    el("p", {}, "Download a snapshot for a separate static site. Replace the file there whenever listings change. Earlier downloads cannot be recalled."),
    jobs && el("p", {}, "Applicants send you a JSON file. In Candidates, import it, check the details and save the record."),
    el("pre", {}, items.length ? JSON.stringify(items, null, 2) : "No listings. Use List publicly on an eligible record."),
    el("form", { className: "form", onsubmit: (e) => {
      e.preventDefault();
      download(page + ".html", new Blob([boardHTML(items, page, email.value)], { type: "text/html" }));
    } }, jobs && label("Where to send applications", email), el("button", { className: "primary" }, "Download HTML")),
  ]);
}

function invitation(q) {
  const input = el("textarea", { required: true, rows: 4, maxLength: 400 });
  return el("article", { className: "card" },
    el("h3", {}, q.stage, " · ", nameOf(q.reviewer), " ", origin(q.id, q.owner)),
    el("dl", {}, Object.entries(JSON.parse(q.brief)).map(([k, v]) => el("div", {}, el("dt", {}, k), el("dd", {}, v)))),
    q.answer ? el("p", {}, q.answer) : q.reviewer !== P.person ? el("small", {}, "Waiting for response") :
      el("form", { className: "content", onsubmit: async (e) => {
        e.preventDefault();
        await run(DESK, "desk.respond", { prompt: q.id, answer: input.value.trim() }, { what: "Submit " + q.field, place: "app_hr" });
      } }, label("Your " + q.field, input), el("div", { className: "acts" }, el("button", { className: "primary" }, "Submit response"))));
}
