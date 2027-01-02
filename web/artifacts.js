// Artifacts: documents, presentations, sheets and dashboards that people and agents work on together. Each is a list
// of blocks (a paragraph, a slide, a row or a chart) with its own author and history. People edit. Agents can only
// suggest, because a rule says so, and a person accepts it or turns it down.
import { amount, draw, el, face, icon, isAgent, money, nameOf } from "./ui.js";
import { DESK, P, channelOf, ended, events, health, run } from "./platform.js";
import { choose, delegate, field, schedule, workersFor } from "./jobs.js";
import { receiptOf } from "./parts.js";
import { origin } from "./origin.js";
import { titleOf, showChat } from "./chat.js";
import { charge } from "./assist.js";
import { openWindow, windows } from "./os.js";
import { helperOf } from "./seed.js";

const KINDS = { doc: "Document", slides: "Presentation", sheet: "Sheet", dashboard: "Dashboard" };
const state = { open: null, block: null, text: "", slide: 0, making: false, busy: null };
const newBlock = () => crypto.randomUUID().replaceAll("-", "").slice(0, 12);

export function openArtifact(id) {
  if (id) Object.assign(state, { open: id, block: null, slide: 0, making: false });
  const open = windows.has("artifacts"), w = openWindow("artifacts", { title: "Artifacts", glyph: "doc", accent: "#86b36b", wide: 1 }, make);
  if (open) w.update();
  return w;
}

// ---------- changing one

const send = (name, body, what, as) => run(DESK, `desk.${name}`, body, { what, place: "artifacts", ...(as && { as }) });
async function save(a, block, content, after) {
  const r = await send("edit_block", { artifact: a.id, block: block?.id ?? newBlock(), base: block?.version ?? 0, content, ...(after != null && { after }) }, content ? `Edit ${a.title}` : `Take out part of ${a.title}`);
  if (r.ok) state.block = null;
  return r;
}
const settle = (a, b, accept) => send("settle_block", { artifact: a.id, block: b.id, accept, suggestion: b.suggestion }, `${accept ? "Accept" : "Turn down"} ${nameOf(b.suggested_by)}'s suggestion`);
/** An agent that's allowed in this artifact's channel. */
function helperFor(a) {
  const c = channelOf(a.channel), mine = helperOf(P.person);
  return [c?.kind === "open" && "agent_scribe12", c?.members.agents.includes(mine) && mine, ...(c?.members.agents ?? []).filter((x) => x === "agent_scribe12"), ...(c?.members.agents ?? [])].find((x) => x && !ended(x));
}
const settled = (a) => a.blocks.filter((b) => b.version > 0);

/** What agents can offer here. These are rules of thumb, not a model. */
const OFFERS = {
  doc: [["Suggest a summary", (a) => {
    const text = settled(a).map((b) => b.content), heads = text.filter((t) => /^## /.test(t)).map((t) => t.slice(3).split("\n")[0].toLowerCase()), first = text.find((t) => /^[^#\-\d]/.test(t)) ?? "";
    return { after: a.blocks[0]?.id ?? "", content: `**In short:** ${first.split(/(?<=[.!?])\s/)[0]}${heads.length ? ` It covers ${heads.length > 1 ? `${heads.slice(0, -1).join(", ")} and ${heads.at(-1)}` : heads[0]}.` : ""}` };
  }], ["Turn it into slides", (a) => {
    const slides = [];
    for (const b of settled(a)) /^#/.test(b.content) || !slides.length ? slides.push(b.content) : (slides[slides.length - 1] += `\n\n${b.content}`);
    return { make: "slides", title: `${a.title}, in slides`.slice(0, 100), blocks: slides };
  }]],
  slides: [["Suggest a closing slide", (a) => ({ content: `## What to remember\n\n${settled(a).slice(1).map((b) => `- ${b.content.match(/^#+ (.+)/m)?.[1] ?? "Untitled"}`).slice(0, 5).join("\n")}` })],
    ["Write it up as a document", (a) => ({ make: "doc", title: `${a.title}, written up`.slice(0, 100), blocks: settled(a).flatMap((b) => b.content.split(/\n\n+/)) })]],
  sheet: [["Suggest a total row", (a) => {
    const rows = settled(a).map(cellsOf), grid = calc(rows), has = rows.some((r) => /^total/i.test(r[0])), n = rows.length;
    return { content: JSON.stringify(rows[0].map((_, i) => (i === 0 ? (has ? "Average" : "Total") : rows.slice(1).every((_, j) => typeof grid[j + 1][i] === "number") && n > 2 ? `=${has ? "AVERAGE" : "SUM"}(${col(i)}2:${col(i)}${n - (has ? 1 : 0)})` : ""))) };
  }]],
  dashboard: [["Suggest another chart", (a) => {
    const used = new Set(a.blocks.flatMap((b) => [b.content, b.suggestion]).filter(Boolean).map((t) => JSON.parse(t).of)), next = Object.entries(DATA).find(([id]) => !used.has(id));
    return next ? { content: JSON.stringify({ show: next[1].show, of: next[0], title: next[1].title }) } : null;
  }]],
};
async function ask(a, label, offer, again) {
  const as = helperFor(a), made = as && offer(a);
  if (!made) return;
  state.busy = `${nameOf(as)} is working on it`;
  again();
  const stuck = await charge(as, 4_000 + a.blocks.reduce((n, b) => n + b.content.length, 0) * 3);
  if (stuck) { state.busy = stuck; return again(); }
  const r = made.make ? await send("make_artifact", { channel: a.channel, kind: made.make, title: made.title, blocks: JSON.stringify(made.blocks) }, `Make ${made.title}`, as)
    : await send("suggest_block", { artifact: a.id, block: newBlock(), base: 0, content: made.content, ...(made.after != null && { after: made.after }) }, label, as);
  state.busy = null;
  if (r.ok && made.make) return openArtifact(`art_${r.id.slice(4)}`);
  again();
}

// ---------- the window

function make(w) {
  const side = el("aside", {}), main = el("div", { className: "content" }), body = el("div", { className: "body studio" }, side, main);
  return { body, update() {
    receiptOf(w);
    const again = () => w.update(), a = P.artifacts.find((x) => x.id === state.open);
    body.classList.toggle("opened", !!a || state.making);
    draw(side, [P.artifacts.map((x) => [x.id, x.title, x.blocks.filter((b) => b.suggestion != null).length]), state.open, state.making, P.person, P.channels.length, P.ready], () => [
      el("button", { type: "button", className: "primary", data: { key: "new" }, disabled: !P.channels.length, onclick: () => { Object.assign(state, { making: true, open: null }); again(); main.querySelector("input")?.focus(); } }, icon("plus", 16), "New"),
      el("ul", {}, ...P.artifacts.map((x) => { const n = x.blocks.filter((b) => b.suggestion != null).length, c = channelOf(x.channel); return el("li", {}, el("button", { type: "button", data: { key: x.id }, aria: { current: String(x.id === state.open) }, onclick: () => openArtifact(x.id) }, el("span", { className: "glyph" }, icon(x.kind, 19)), el("span", {}, x.title, el("small", {}, `${KINDS[x.kind]}, ${c ? titleOf(c) : ""}`)), n > 0 && el("i", { title: `${n} waiting for an answer` }, String(n)))); })),
      !P.artifacts.length && el("p", { className: "soft" }, P.ready ? "Nothing here that you can open." : health()),
    ]);
    if (state.making) return draw(main, ["making", P.person], () => maker(again));
    draw(main, [a, state, P.person, a && channelOf(a.channel)?.id, a?.kind === "dashboard" && [P.commands.size, P.refused, P.apps.length, P.projects]], () => (a ? editor(a, again) : el("p", { className: "empty" }, "Choose something to open. You see what's in your own channels, and so do the agents in them.")));
  } };
}

function maker(again) {
  const timer = schedule(), worker = choose(workersFor("make_artifact").map((a) => [a.id, a.name]));
  const title = el("input", { required: true, maxLength: 100, placeholder: "What it's about" }), kind = el("select", {}, ...Object.entries(KINDS).map(([k, n]) => el("option", { value: k }, n)));
  const where = el("select", {}, ...P.channels.filter((c) => c.kind !== "direct").map((c) => el("option", { value: c.id }, c.kind === "assistant" ? `Just me and ${titleOf(c)}` : titleOf(c))));
  const first = { doc: (t) => [`# ${t}`], slides: (t) => [`# ${t}`], sheet: () => [JSON.stringify(["Item", "Owner", "Amount"]), JSON.stringify(["", "", ""])], dashboard: () => [JSON.stringify({ show: "stat", of: "agent_changes", title: DATA.agent_changes.title })] };
  return el("form", { className: "form", onsubmit: async (e) => {
    e.preventDefault();
    const t = title.value.trim();
    if (!t) return;
    const args = { channel: where.value, kind: kind.value, title: t, blocks: JSON.stringify(first[kind.value](t)) };
    if (e.submitter?.value === "delegate") {
      const result = await delegate(worker.value, "Create " + t, "desk.make_artifact", args, timer.read(), "artifacts");
      if (result?.ok) { state.making = false; again(); }
      return;
    }
    const r = await send("make_artifact", args, `Make ${t}`);
    if (r.ok) openArtifact(`art_${r.id.slice(4)}`);
  } }, ...[["Title", title], ["Kind", kind], ["Who can work on it", where]].map(([n, i]) => el("label", { className: "field" }, el("span", {}, n), i)),
  el("div", { className: "send" }, el("button", { className: "primary" }, "Make it"), el("button", { type: "button", onclick: () => { state.making = false; again(); } }, "Cancel")),
    worker.options.length > 0 && el("details", { style: { "grid-column": "1 / -1" } }, el("summary", {}, "Delegate a recurring template"),
      el("p", { className: "soft" }, "Each run creates a fresh copy. Choose a channel both you and your agent can use."),
      el("div", { className: "form" }, field("Agent", worker), timer.fields, el("button", { value: "delegate" }, "Review assignment"))));
}

function editor(a, again) {
  const c = channelOf(a.channel), helper = helperFor(a), writers = [...new Set(a.blocks.flatMap((b) => [b.version > 0 && b.by, b.suggested_by]).filter(Boolean))], n = a.blocks.filter((b) => b.suggestion != null).length;
  return [
    el("div", { className: "row head" }, el("button", { type: "button", className: "wbtn back", aria: { label: "All artifacts" }, onclick: () => { state.open = null; again(); } }, icon("back", 18)),
      el("div", {}, el("h3", {}, a.title, " ", origin(a.id, a.made_by, { what: a.title })), el("p", { className: "soft" }, `${KINDS[a.kind]} in ${c ? titleOf(c) : "a channel"}, by `, ...writers.map((x) => el("span", { title: nameOf(x) }, face(x, "tiny"))), n > 0 && `${n} ${n === 1 ? "suggestion" : "suggestions"} to answer`)),
      c && el("button", { type: "button", className: "quiet", data: { key: "discuss" }, onclick: async () => { await run(DESK, "desk.post", { channel: a.channel, text: `Could you look at ${a.title}?`, about: a.id }, { what: "Message", place: "chat" }); showChat(a.channel); } }, c.kind === "assistant" ? `Show ${titleOf(c)}` : "Share in the channel")),
    LOOKS[a.kind](a, again),
    helper && el("div", { className: "helper" }, face(helper, "small"), el("div", { className: "acts" }, ...OFFERS[a.kind].map(([label, offer]) => el("button", { type: "button", disabled: !!state.busy && !/stopped/.test(state.busy), data: { key: label }, onclick: () => ask(a, label, offer, again) }, label))), el("p", { className: "soft", aria: { role: "status" } }, state.busy ?? `${nameOf(helper)} can suggest, but can't change it.`)),
  ];
}

const began = (b) => { state.block = b.id; state.text = b.content; };
/** A box to type in, which survives a redraw because the text is kept outside it. */
function writing(a, b, again, after, rows = 4) {
  const go = async () => { const r = await save(a, b, state.text.trim(), after); if (!r.ok) again(); };
  const box = el("textarea", { value: state.text, rows: Math.max(rows, state.text.split("\n").length + 1), maxLength: 8000, data: { key: "writing" }, aria: { label: "Edit this part, in Markdown" }, oninput: (e) => { state.text = e.target.value; }, onkeydown: (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) go(); if (e.key === "Escape") { state.block = null; again(); } } });
  requestAnimationFrame(() => box.isConnected && document.activeElement !== box && box.focus());
  return el("div", { className: "writing" }, box, el("div", { className: "acts" }, el("button", { type: "button", className: "primary", data: { key: "save" }, onclick: go }, "Save"), el("button", { type: "button", onclick: () => { state.block = null; again(); } }, "Cancel"), b?.version > 0 && el("button", { type: "button", className: "quiet", onclick: () => save(a, b, "") }, "Take it out")));
}
/** What an agent proposes, and the two buttons that answer it. */
function proposal(a, b, shown) {
  const what = b.version === 0 ? "adding this" : b.suggestion === "" ? "taking this out" : "changing this";
  return el("div", { className: "proposal" }, el("p", {}, face(b.suggested_by, "tiny"), el("b", {}, nameOf(b.suggested_by)), ` suggests ${what}`), b.suggestion !== "" && shown,
    el("div", { className: "acts" }, el("button", { type: "button", className: "primary", data: { key: `yes-${b.id}` }, onclick: () => settle(a, b, 1) }, "Accept"), el("button", { type: "button", data: { key: `no-${b.id}` }, onclick: () => settle(a, b, 0) }, "Turn down")));
}

const LOOKS = {
  doc(a, again) {
    const add = (after) => el("button", { type: "button", className: "insert", title: "Write here", aria: { label: "Write here" }, data: { key: `add-${after}` }, onclick: () => { Object.assign(state, { block: `+${after}`, text: "" }); again(); } }, icon("plus", 14));
    return el("div", { className: "paper" }, ...a.blocks.map((b) => [
      el("div", { className: `block ${b.suggestion != null ? "asked" : ""}` },
        b.version > 0 && origin(a.id, b.by, { part: b.id, what: "this part" }),
        b.version > 0 && (state.block === b.id ? writing(a, b, again) : el("div", { className: "text", tabIndex: 0, data: { key: `text-${b.id}` }, aria: { role: "button", label: "Edit this part" }, title: b.suggestion != null ? "Answer the suggestion first" : "Select to edit", onclick: (e) => { if (e.target.closest("a") || b.suggestion != null) return; began(b); again(); }, onkeydown: (e) => { if (e.key === "Enter" && b.suggestion == null) { e.preventDefault(); began(b); again(); } } }, ...markdown(b.content))),
        b.suggestion != null && proposal(a, b, el("div", { className: "text" }, ...(b.version ? [diff(b.content, b.suggestion)] : markdown(b.suggestion))))),
      state.block === `+${b.id}` ? writing(a, null, again, b.id) : add(b.id)]), !a.blocks.length && (state.block === "+" ? writing(a, null, again, "") : add("")));
  },

  slides(a, again) {
    const n = Math.min(state.slide, a.blocks.length - 1), b = a.blocks[Math.max(0, n)], turn = (to) => () => { state.slide = Math.max(0, Math.min(a.blocks.length - 1, to)); state.block = null; again(); };
    if (!b) return el("button", { type: "button", onclick: () => save(a, null, "# New slide") }, "Add a slide");
    const slide = (text, title) => el("div", { className: `slide ${title ? "title" : ""}` }, ...markdown(text));
    const stage = el("div", { className: "stage", tabIndex: 0, data: { key: "stage" }, aria: { label: `Slide ${n + 1} of ${a.blocks.length}` }, onkeydown: (e) => { if (e.key === "ArrowRight") turn(n + 1)(); if (e.key === "ArrowLeft") turn(n - 1)(); } }, slide(b.version ? b.content : b.suggestion, n === 0));
    return el("div", { className: "deck" }, state.block === b.id ? writing(a, b, again, undefined, 8) : stage,
      b.suggestion != null && proposal(a, b, b.version ? el("div", { className: "text" }, diff(b.content, b.suggestion)) : null),
      el("div", { className: "acts" }, b.version > 0 && origin(a.id, b.by, { part: b.id, what: "this slide" }), el("button", { type: "button", data: { key: "prev" }, disabled: !n, onclick: turn(n - 1) }, "Back"), el("span", { className: "soft" }, `${n + 1} of ${a.blocks.length}`), el("button", { type: "button", data: { key: "next-slide" }, disabled: n === a.blocks.length - 1, onclick: turn(n + 1) }, "Next"),
        b.version > 0 && b.suggestion == null && el("button", { type: "button", data: { key: "edit-slide" }, onclick: () => { began(b); again(); } }, "Edit"), el("button", { type: "button", data: { key: "add-slide" }, onclick: async () => { const r = await save(a, null, "## New slide\n\n- First point", b.id); if (r.ok) { state.slide = n + 1; again(); } } }, "Add a slide"), document.fullscreenEnabled && el("button", { type: "button", data: { key: "present" }, onclick: () => stage.isConnected && stage.requestFullscreen() }, "Present")),
      el("ol", { className: "strip" }, ...a.blocks.map((x, i) => el("li", {}, el("button", { type: "button", data: { key: `slide-${x.id}` }, aria: { current: String(i === n), label: `Slide ${i + 1}` }, onclick: turn(i) }, slide(x.version ? x.content : x.suggestion, i === 0), x.suggestion != null && el("i", {}))))));
  },

  sheet(a, again) {
    const rows = settled(a), cells = rows.map(cellsOf), wide = Math.max(1, ...cells.map((r) => r.length)), values = calc(cells), pending = a.blocks.filter((b) => b.version === 0);
    const [eb, ei] = state.block?.split(":") ?? [];
    const put = async (b, i) => { const next = [...cellsOf(b)]; while (next.length < wide) next.push(""); if (next[i] === state.text) { state.block = null; return again(); } next[i] = state.text; const r = await save(a, b, JSON.stringify(next)); if (!r.ok) { state.block = null; again(); } };
    const cell = (b, r, i) => {
      if (eb === b.id && +ei === i) {
        let left = false;
        const box = el("input", { value: state.text, maxLength: 200, data: { key: "cell" }, aria: { label: `${col(i)}${r + 1}` }, oninput: (e) => { state.text = e.target.value; }, onkeydown: (e) => { if (e.key === "Enter") { left = true; put(b, i); } if (e.key === "Escape") { left = true; state.block = null; again(); } }, onblur: () => { if (!left && box.isConnected && state.block === `${b.id}:${i}`) { left = true; put(b, i); } } });
        requestAnimationFrame(() => box.isConnected && document.activeElement !== box && box.focus());
        return el("td", {}, box);
      }
      const v = values[r][i];
      return el(r ? "td" : "th", { className: typeof v === "number" ? "num" : "" }, el("button", { type: "button", className: "cell", title: /^=/.test(cells[r][i] ?? "") ? cells[r][i] : "", data: { key: `${col(i)}${r + 1}` }, aria: { label: `${col(i)}${r + 1}, ${shown(v) || "empty"}` }, disabled: b.suggestion != null, onclick: () => { Object.assign(state, { block: `${b.id}:${i}`, text: cells[r][i] ?? "" }); again(); } }, shown(v)));
    };
    const preview = (b) => { const r = cellsOf({ content: b.suggestion }), all = calc([...cells, r]).at(-1); return el("div", { className: "scroll" }, el("table", {}, el("tbody", {}, el("tr", {}, ...r.map((_, i) => el("td", { className: typeof all[i] === "number" ? "num" : "" }, shown(all[i]))))))); };
    return el("div", { className: "sheet" }, el("div", { className: "scroll" }, el("table", {}, el("thead", {}, el("tr", {}, el("th", {}), ...Array.from({ length: wide }, (_, i) => el("th", { className: "letter" }, col(i))), el("th", {}, el("span", { className: "sr" }, "Origin")))),
      el("tbody", {}, ...rows.map((b, r) => el("tr", {}, el("th", { className: "letter" }, String(r + 1)), ...Array.from({ length: wide }, (_, i) => cell(b, r, i)), el("td", {}, origin(a.id, b.by, { part: b.id, what: `row ${r + 1}` }))))))),
    ...a.blocks.filter((b) => b.suggestion != null).map((b) => proposal(a, b, preview(b))),
    el("div", { className: "acts" }, el("button", { type: "button", data: { key: "add-row" }, onclick: () => save(a, null, JSON.stringify(Array(wide).fill("")), rows.at(-1)?.id ?? "") }, "Add a row"), el("span", { className: "soft" }, `Type a number, some words, or a formula such as =SUM(C2:C5).${pending.length ? " Suggested rows aren't in the sheet until someone accepts them." : ""}`)));
  },

  dashboard(a) {
    const tile = (text) => { const { of, title } = JSON.parse(text), d = DATA[of]; if (!d) return el("p", { className: "soft" }, "This chart needs data that isn't here."); const v = d.read(); return el("figure", { className: "widget" }, el("figcaption", {}, title), Array.isArray(v) ? bars(v) : el("strong", { className: "huge" }, String(v))); };
    const left = Object.entries(DATA).filter(([id]) => !a.blocks.some((b) => (b.content || b.suggestion).includes(`"${id}"`)));
    return el("div", {}, el("p", { className: "soft" }, `Live, from what ${nameOf(P.person)} can see.`), el("div", { className: "widgets" }, ...a.blocks.map((b) => el("div", { className: "tilebox" },
      b.version > 0 && el("div", { className: "corner" }, origin(a.id, b.by, { part: b.id, what: "this chart" }), b.suggestion == null && el("button", { type: "button", className: "wbtn", title: "Take it out", aria: { label: "Take it out" }, data: { key: `out-${b.id}` }, onclick: () => save(a, b, "") }, "✕")), b.version > 0 && tile(b.content), b.suggestion != null && proposal(a, b, tile(b.suggestion))))),
    left.length > 0 && el("select", { className: "more", aria: { label: "Add a chart" }, data: { key: "add-chart" }, onchange: (e) => { const d = DATA[e.target.value]; if (d) save(a, null, JSON.stringify({ show: d.show, of: e.target.value, title: d.title })); } }, el("option", { value: "" }, "Add a chart"), ...left.map(([id, d]) => el("option", { value: id }, d.title))));
  },
};

// ---------- dashboards

const real = () => events().filter((e) => e.actor !== "service_setup");
const tally = (list) => Object.entries(list.reduce((n, k) => ({ ...n, [k]: (n[k] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]).slice(0, 8);
const DATA = {
  agent_changes: { show: "stat", title: "Changes made by agents here", read: () => real().filter((e) => isAgent(e.actor)).length },
  refused: { show: "stat", title: "Requests the rules refused", read: () => P.refused },
  changes_by_agent: { show: "bars", title: "Changes, by agent", read: () => tally(real().filter((e) => isAgent(e.actor)).map((e) => nameOf(e.actor))) },
  tokens_by_project: { show: "bars", title: "Token budget used, by project", read: () => P.projects.map((p) => [p.name, Math.round((p.meters.tokens.used / (p.meters.tokens.cap || 1)) * 100), "%"]).sort((a, b) => b[1] - a[1]).slice(0, 8) },
  apps_by_state: { show: "bars", title: "Apps, by state", read: () => tally(P.apps.map((a) => (!a.live ? "Waiting to be published" : a.live_version !== a.draft_version ? "Update waiting" : "In use"))) },
  waiting_dollars: { show: "stat", title: "Dollars waiting for approval", read: () => money(P.records.filter((r) => !r.approved_by && r.project).reduce((n, r) => n + r.amount, 0)) },
  dollars_left: { show: "stat", title: "Dollars left in every budget", read: () => amount("dollars", P.projects.reduce((n, p) => n + Math.max(0, p.meters.dollars.cap - p.meters.dollars.used), 0)) },
  who_changes: { show: "bars", title: "Changes, by people and by agents", read: () => tally(real().map((e) => (isAgent(e.actor) ? "Agents" : "People"))) },
};
function bars(rows) {
  if (!rows.length) return el("p", { className: "soft" }, "Nothing yet.");
  const top = Math.max(...rows.map((r) => (r[2] === "%" ? 100 : r[1])));
  return el("ul", { className: "meters" }, ...rows.map(([name, n, unit = ""]) => el("li", {}, el("span", {}, name), el("span", { className: "meter" }, el("i", { style: { width: `${(n / top) * 100}%` } })), el("span", { className: "num" }, `${n}${unit}`))));
}

// ---------- sheets: small formulas, worked out here

const col = (i) => String.fromCharCode(65 + i);
const cellsOf = (b) => { try { return JSON.parse(b.content).map(String); } catch { return [b.content]; } };
const shown = (v) => (typeof v === "number" ? v.toLocaleString("en-US", { maximumFractionDigits: 2 }) : v ?? "");
/** Every cell's value. A formula that can't be worked out says so. */
export function calc(cells) {
  const done = new Map();
  const value = (r, c, seen) => {
    const key = `${r}:${c}`, raw = (cells[r]?.[c] ?? "").trim();
    if (done.has(key)) return done.get(key);
    if (seen.has(key)) throw new Error("loop");
    const v = raw[0] === "=" ? formula(raw.slice(1), (r, c) => value(r, c, new Set([...seen, key]))) : /^-?\$?[\d,]*\.?\d+$/.test(raw) ? Number(raw.replace(/[$,]/g, "")) : raw;
    done.set(key, v);
    return v;
  };
  return cells.map((row, r) => row.map((_, c) => { try { return value(r, c, new Set()); } catch { return "Can't work this out"; } }));
}
const CALLS = { SUM: (n) => n.reduce((a, b) => a + b, 0), AVERAGE: (n) => n.reduce((a, b) => a + b, 0) / n.length, MIN: (n) => Math.min(...n), MAX: (n) => Math.max(...n), COUNT: (n) => n.length };
function formula(text, get) {
  const words = text.toUpperCase().match(/[A-Z]+\d+|[A-Z]+|\d+\.?\d*|\.\d+|[-+*/():,]/g) ?? [];
  if (words.join("") !== text.toUpperCase().replace(/\s/g, "")) throw new Error("unknown");
  let i = 0;
  const at = (w) => [Number(w.slice(1)) - 1, w.charCodeAt(0) - 65], need = (w) => { if (words[i++] !== w) throw new Error(`expected ${w}`); }, num = (v) => { if (v === "") return 0; if (typeof v !== "number") throw new Error("not a number"); return v; };
  const one = () => {
    const w = words[i++];
    if (w === "-") return -one();
    if (w === "(") { const v = sum(); need(")"); return v; }
    if (/^[A-Z]\d+$/.test(w)) return num(get(...at(w)));
    if (CALLS[w]) {
      const all = [];
      need("(");
      do {
        if (words[i + 1] === ":") { const [r1, c1] = at(words[i]), [r2, c2] = at(words[i + 2]); i += 3; for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) { const v = get(r, c); if (typeof v === "number") all.push(v); } } else all.push(sum());
      } while (words[i] === "," && ++i);
      need(")");
      return CALLS[w](all);
    }
    if (w == null || Number.isNaN(Number(w))) throw new Error("unknown");
    return Number(w);
  };
  const product = () => { let v = one(); while (words[i] === "*" || words[i] === "/") v = words[i++] === "*" ? v * one() : v / one(); return v; };
  const sum = () => { let v = product(); while (words[i] === "+" || words[i] === "-") v = words[i++] === "+" ? v + product() : v - product(); return v; };
  const v = sum();
  if (i !== words.length || !Number.isFinite(v)) throw new Error("unfinished");
  return v;
}

// ---------- Markdown, built as elements and never as markup

function inline(text) {
  return text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/).filter(Boolean).map((t) => {
    const link = t.match(/^\[([^\]]+)\]\((.+)\)$/);
    return link ? el("a", { href: link[2], target: "_blank", rel: "noopener" }, link[1]) : /^\*\*.+\*\*$/.test(t) ? el("b", {}, t.slice(2, -2)) : /^\*.+\*$/.test(t) ? el("em", {}, t.slice(1, -1)) : /^`.+`$/.test(t) ? el("code", {}, t.slice(1, -1)) : t;
  });
}
export function markdown(text) {
  const out = [];
  for (const part of text.split(/\n{2,}/)) {
    let list = null;
    for (const line of part.split("\n")) {
      const head = line.match(/^(#{1,3}) (.+)/), item = line.match(/^(?:[-*]|(\d+)\.) (.+)/);
      if (head) { list = null; out.push(el(`h${head[1].length + 2}`, { className: `md${head[1].length}` }, ...inline(head[2]))); }
      else if (item) {
        const tag = item[1] ? "ol" : "ul";
        if (list?.localName !== tag) out.push((list = el(tag, {})));
        list.append(el("li", {}, ...inline(item[2])));
      } else if (line.trim()) { list = null; out.push(el("p", {}, ...inline(line))); }
    }
  }
  return out;
}
/** Word by word: what goes, and what comes in. */
function diff(from, to) {
  const a = from.split(/(?<=\s)/), b = to.split(/(?<=\s)/), n = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) n[i][j] = a[i] === b[j] ? n[i + 1][j + 1] + 1 : Math.max(n[i + 1][j], n[i][j + 1]);
  const out = [], put = (tag, t) => { const last = out.at(-1); last?.[0] === tag ? (last[1] += t) : out.push([tag, t]); };
  for (let i = 0, j = 0; i < a.length || j < b.length; ) {
    if (i < a.length && a[i] === b[j]) { put("span", a[i]); i++; j++; }
    else if (j >= b.length || (i < a.length && n[i + 1][j] >= n[i][j + 1])) put("del", a[i++]);
    else put("ins", b[j++]);
  }
  return el("p", { className: "diff" }, ...out.map(([tag, t]) => el(tag, {}, t)));
}
