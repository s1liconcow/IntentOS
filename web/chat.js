import { invite, joinButton, joinCall } from "./calls.js";
// The chat drawer: channels, direct messages and each person's own assistant, with a thread for every piece of work.
import { $, clock, draw, el, face, icon, isAgent, money, nameOf, whois } from "./ui.js";
import { DESK, P, appOf, changed, channelOf, directoryPeople, ended, kindOf, onIdentityChange, run } from "./platform.js";
import { APP, story } from "./story.js";
import { commandButton, sheet } from "./parts.js";
import { openApp, steps } from "./thin.js";
import { openArtifact } from "./artifacts.js";
import { origin } from "./origin.js";
import { answer } from "./assist.js";
import { chanOf, dmOf, helperOf } from "./seed.js";
import { channelName, mailActions, mailMeta, mailRestricted, openMail } from "./mail.js";

export const REQUESTS = "chan_requests";
const saved = (k, or) => { try { return JSON.parse(localStorage[k]) ?? or; } catch { return or; } };
const save = (k, v) => { try { localStorage[k] = JSON.stringify(v); } catch { /* no storage */ } };

/** `size` is closed, side or wide. `pane` is which part shows when there's room for one. */
export const chat = { size: saved("drawer", innerWidth < 1100 ? "closed" : "side"), channel: REQUESTS, thread: null, pane: "talk" };
const phone = () => innerWidth < 820;

// ---------- what's been read, kept in this browser

const read = saved("read", { since: (Date.now() - 100 * 60_000) * 1000 });
const readTo = (channel) => read[`${P.person} ${channel}`] ?? read.since;
const unread = (id) => { const from = readTo(id); return P.messages.filter((m) => m.channel === id && m.at > from && m.author !== P.person).length; };
export const unreadCount = () => P.channels.reduce((n, c) => n + (visible() && c.id === chat.channel ? 0 : unread(c.id)), 0);
const visible = () => (phone() ? document.body.classList.contains("chatting") : chat.size !== "closed");
function markRead() {
  const last = P.messages.findLast((m) => m.channel === chat.channel)?.at ?? 0;
  if (!visible() || document.hidden || last <= readTo(chat.channel)) return;
  read[`${P.person} ${chat.channel}`] = last;
  save("read", read);
}

// ---------- opening things

export function setSize(size) {
  chat.size = size;
  if (size === "wide" && chat.pane === "list") chat.pane = "talk";
  save("drawer", size);
  document.body.dataset.drawer = size;
  changed();
}
export function showChat(channel, thread = null) {
  if (channel && channel !== chat.channel) $("say").value = "";
  if (channel && thread !== chat.thread) $("answer").value = "";
  if (channel) Object.assign(chat, { channel, thread, pane: thread ? "thread" : "talk" });
  document.body.classList.add("chatting");
  if (!phone() && chat.size === "closed") setSize("side");
  drawChat();
  for (const id of ["messages", "replies"]) $(id).scrollTop = $(id).scrollHeight;
  changed();
}
export const hideChat = () => { document.body.classList.remove("chatting"); if (!phone()) setSize("closed"); else changed(); };
export const toggleChat = () => (visible() ? hideChat() : showChat());

/** Sends a colleague a direct message, opening the conversation if there isn't one. */
export async function askColleague(person, text, about) {
  const id = dmOf(P.person, person), as = P.person, viewer = P.viewer;
  if (!channelOf(id)) await run(DESK, "desk.open_dm", { person }, { as });
  for (let i = 0; i < 40 && !channelOf(id); i++) await new Promise((r) => setTimeout(r, 200)); // until it's in the list
  const target = channelOf(id);
  if (viewer !== P.viewer || target?.kind !== "direct" || other(target) !== person) return;
  if (text) await run(DESK, "desk.post", { channel: id, text, ...(about && { about }) }, { what: "Message", place: "chat", as });
  if (viewer === P.viewer) showChat(id);
}

// ---------- drawing

const other = (c) => c.members.people.find((p) => p !== P.person) ?? c.members.people[0];
const helperIn = (c) => c.members.agents[0];
export const titleOf = (c) => (c.kind === "direct" ? nameOf(other(c)) : c.kind === "assistant" ? nameOf(helperIn(c)) : channelName(c));
const signOf = (c, size = 16) => (c.kind === "direct" ? face(other(c), "tiny") : c.kind === "assistant" ? face(helperIn(c), "tiny") : icon(c.kind === "mail" ? "mail" : c.kind === "open" ? "hash" : "lock", size));
function aboutLine(c) {
  if (c.kind === "assistant") return `Your ${whois(helperIn(c)).title.toLowerCase()}. ${c.topic}.`;
  if (c.kind === "direct") return `${whois(other(c))?.title ?? "Colleague"}. Only the two of you can read this.`;
  if (c.kind === "mail") return c.address+" · Only you";
  if (c.kind === "group") return "Group members only"+(c.mail_mode==="off" ? "" : " · "+c.address);
  if (c.address && c.mail_mode !== "off") return c.topic+" · "+c.address;
  return `${c.topic}. ${c.kind === "open" ? "Open to everyone" : `Private to ${[...c.members.teams.map((t) => ({ eng: "Engineering", exec: "Victoria", finance: "Finance", people: "People", sales: "Sales", marketing: "Marketing" })[t]), ...(c.id === "chan_leadership" ? ["the heads of each team"] : [])].join(" and ")}`}.`;
}

/** What a message points at: a record, an order, an app or an artifact, with whatever the reader may do about it. */
function find(id) {
  if (id.startsWith("rec_")) return P.records.find((r) => r.id === id);
  if (id.startsWith("po_")) return P.orders.find((o) => o.id === id);
  return id.startsWith("app_") ? appOf(id) : P.artifacts.find((a) => a.id === id);
}
const KIND = { doc: "Document", slides: "Presentation", sheet: "Sheet", dashboard: "Dashboard" };
function attached(id) {
  if (/^call_[a-f0-9]{32}$/.test(id)) return el("div", { className: "acts call-invite" }, joinButton(id), invite(id));
  const it = find(id), box = (glyph, title, line, ...acts) => el("div", { className: "about" }, el("span", { className: "glyph" }, icon(glyph, 18)), el("div", {}, el("b", {}, title), line), el("div", { className: "acts" }, ...acts));
  if (!it) return P.ready && el("div", { className: "about soft" }, `${nameOf(P.person)} can't open what's attached here.`);
  if (id.startsWith("rec_")) {
    const kind = kindOf(it), m = appOf(it.app)?.live;
    return kind && box(m.icon, nameOf(it.title), el("span", { className: "soft" }, origin(id, it.made_by, { what: it.title }), ` ${m.name}. ${it.amount ? `${money(it.amount)}, ` : ""}${it.stage.toLowerCase()}${it.approved_by ? ` by ${nameOf(it.approved_by)}` : ""}`),
      ...steps(it, kind, m, "chat", true), el("button", { type: "button", className: "quiet", data: { key: `see-${id}` }, onclick: () => { stepAside(); openApp(it.app); } }, "Open"));
  }
  if (id.startsWith("po_")) return box("receipt", it.vendor, el("span", { className: "soft" }, `${money(it.amount)}, ${it.approved_by ? `approved by ${nameOf(it.approved_by)}` : it.status}`),
    it.status === "Requested" && commandButton({ label: "Approve", may: it.may["books.approve_po"], cell: "books/us", name: "books.approve_po", body: { po: id }, what: `Approve ${it.vendor}, ${money(it.amount)}`, place: "chat", key: `chat-${id}`, about: id }));
  if (id.startsWith("app_")) {
    const waiting = it.live_version !== it.draft_version, m = waiting ? it.draft : it.live;
    return box(m.icon, m.name, el("span", { className: "soft" }, origin(id, it.drafted_by, { what: m.name }), waiting ? ` Draft ${it.draft_version}, not published` : ` Version ${it.live_version}, in use`),
      waiting && publishButton(it, "chat"), el("button", { type: "button", data: { key: `see-${id}` }, onclick: () => { stepAside(); openApp(id, waiting); } }, waiting ? "Preview" : "Open"));
  }
  return box(it.kind, it.title, el("span", { className: "soft" }, origin(id, it.made_by, { what: it.title }), ` ${KIND[it.kind]}`), el("button", { type: "button", data: { key: `see-${id}` }, onclick: () => { stepAside(); openArtifact(id); } }, "Open"));
}
export const publishButton = (a, place) => commandButton({ label: a.live ? "Publish update" : "Publish", may: a.may["desk.publish_app"], cell: DESK, name: "desk.publish_app", body: { app: a.id, version: a.draft_version }, what: `Publish ${a.draft.name}`, place, key: `pub-${a.id}-${place}`, about: a.id });
/** Makes room for a window that something in the chat opened. */
export function stepAside() {
  document.body.classList.remove("chatting");
  if (chat.size === "wide") setSize("side");
}

function line(m, prev, replies, isRoot, note) {
  const agent = isAgent(m.author), day = (x) => new Date(x.at / 1000).toDateString(), fresh = isRoot && (!prev || day(prev) !== day(m));
  const same = prev && !m.mail && !prev.mail && !fresh && prev.author === m.author && m.at - prev.at < 300e6 && !prev._last;
  m._last = replies?.length > 0;
  const who = replies && [...new Set(replies.map((r) => r.author))];
  const source = isRoot && !m.mail && m.author === P.person && channelOf(m.channel);
  const reply = () => { showChat(m.channel,m.id); $("answer").focus(); };
  return [
    fresh && el("li", { className: "day" }, day(m) === new Date().toDateString() ? "Today" : new Date(m.at / 1000).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })),
    el("li", { className: `${same ? "same" : ""} ${agent ? "from-agent" : ""}`, data: { msg: m.id } }, face(m.author), el("div", {},
      el("p", { className: "from" }, el("b", {}, nameOf(m.author)), agent && el("span", { className: "tag" }, `for ${nameOf(m.for)}`), origin(m.id, m.author, { what: "this message" }), el("time", {}, clock(m.at))),
      m.mail && mailMeta(m),
      note && !m.mail && !same && el("span", {className:"tag"}, "Internal note"),
      el("p", { className: "words" }, m.text), m.about && attached(m.about),
      m.mail && mailActions(m, isRoot && reply),
      source?.address && ["out","both"].includes(source.mail_mode) &&
        el("button", {type:"button", className:"thread", onclick:()=>openMail(source,m)}, icon("mail",14), "Email this message"),
      isRoot && (replies.length ? el("button", { type: "button", className: `thread ${chat.thread === m.id ? "on" : ""}`, data: { key: `thread-${m.id}` }, onclick: () => showChat(chat.channel, m.id) }, ...who.slice(0, 5).map((w) => face(w, "tiny")), el("b", {}, `${replies.length} ${replies.length === 1 ? "reply" : "replies"}`), el("span", {}, `last from ${nameOf(replies.at(-1).author)}`))
        : !m.mail && el("button", { type: "button", className: "reply", data: { key: `reply-${m.id}` }, onclick: reply }, icon("reply", 14), "Reply in thread")))),
  ];
}
const low = (list) => list.scrollHeight - list.scrollTop - list.clientHeight < 80;

const CHIPS = {
  assistant: ["What needs me?", "Who's near their budget?", "Approve my small ones", "Start a doc for the board"],
  requests: ["Add a delivery address", "What are we spending on tokens?"],
};

export function drawChat() {
  const body = document.body;
  if (body.dataset.drawer !== chat.size) body.dataset.drawer = chat.size;
  if (P.channels.length && !channelOf(chat.channel)) Object.assign(chat, { channel: REQUESTS, thread: null, pane: "talk" });
  if (chat.thread && !P.messages.some((m) => m.id === chat.thread) && P.messages.length) Object.assign(chat, { thread: null, pane: "talk" });
  const c = channelOf(chat.channel), box = $("chat"), here = P.messages.filter((m) => m.channel === chat.channel);
  markRead();
  box.dataset.pane = chat.pane;
  box.classList.toggle("threaded", !!chat.thread);
  box.inert = !visible();

  // The channel list
  const counts = Object.fromEntries(P.channels.map((x) => [x.id, unread(x.id)]));
  draw($("channels"), [P.channels.map((x) => [x.id,titleOf(x)]), counts, chat.channel, P.person, P.principals], () => {
    const item = (x) => el("li", {}, el("button", { type: "button", className: counts[x.id] ? "new" : "", data: { key: x.id }, aria: { current: String(x.id === chat.channel) }, onclick: () => showChat(x.id) }, signOf(x), el("span", {}, titleOf(x), x.kind === "assistant" && el("small", {}, whois(helperIn(x)).title)), counts[x.id] > 0 && el("i", {}, String(counts[x.id]))));
    const of = (...kinds) => P.channels.filter((x) => kinds.includes(x.kind)), dms = of("direct"), has = new Set(dms.map(other));
    const more = el("select", { aria: { label: "Message a colleague" }, data: { key: "new-dm" }, onchange: (e) => e.target.value && askColleague(e.target.value) }, el("option", { value: "" }, "Message a colleague"), ...directoryPeople().filter((p) => p.id !== P.person && !has.has(p.id) && p.state === "active" && p.team !== "pending").map((p) => el("option", { value: p.id }, p.name)));
    return [el("h3", {}, "Yours"), el("ul", {}, ...of("mail","assistant").map(item)),
      el("button",{type:"button",onclick:()=>openMail()},icon("mail",16),"New email"),
      el("button",{type:"button",onclick:()=>openMail(null,null,true)},icon("plus",16),"Incoming email"),
      el("h3", {}, "Channels"), el("ul", {}, ...of("open").map(item), ...of("team","group").map(item)), el("h3", {}, "Direct messages"), el("ul", {}, ...dms.map(item)), more];
  });

  // Who's who at the top
  const rest = unreadCount();
  draw($("chat-title"), [c?.id, c && titleOf(c), rest, P.person, chat.pane, !!c], () => [el("button", { type: "button", id: "pick-channel", data: { key: "pick" }, aria: { label: "Choose a channel", expanded: String(chat.pane === "list") }, onclick: () => { chat.pane = chat.pane === "list" ? "talk" : "list"; drawChat(); } }, c ? signOf(c, 17) : icon("chat", 17), el("h2", {}, c ? titleOf(c) : "Chat"), rest > 0 && el("i", {}, String(rest)))]);
  $("chat-topic").textContent = c ? aboutLine(c) : "";
  draw($("chat-tools"), [chat.size, story.paused, story.done, c?.id, c?.mail_mode], () => [
    c && el("button", { type: "button", className: "wbtn", title: "Start group video call", aria: { label: "Start group video call" }, onclick: () => joinCall(null, c) }, icon("video", 17)),
    c?.id === REQUESTS && !story.done && el("button", { type: "button", id: "pause", className: "wbtn", data: { key: "pause" },
      title: story.paused ? "Resume the story" : "Pause the story", aria: { label: story.paused ? "Resume" : "Pause" },
      onclick: () => { story.paused = !story.paused; changed(); } }, icon(story.paused ? "resume" : "pause",17)),
    el("button", { type: "button", className: "wbtn", title: "Search chat and artifacts", aria: { label: "Search chat and artifacts" }, onclick: search }, icon("search", 16)),
    el("button", { type: "button", id: "widen", className: "wbtn", title: chat.size === "wide" ? "Make the chat smaller" : "Make the chat bigger", aria: { label: chat.size === "wide" ? "Make the chat smaller" : "Make the chat bigger" }, data: { key: "widen" }, onclick: () => setSize(chat.size === "wide" ? "side" : "wide") }, icon(chat.size === "wide" ? "shrink" : "grow", 16)),
    el("button", { type: "button", className: "wbtn", title: "Close the chat", aria: { label: "Close the chat" }, data: { key: "shut" }, onclick: hideChat }, icon("close", 16)),
  ]);

  // The channel
  const roots = here.filter((m) => !m.thread), under = (id) => here.filter((m) => m.thread === id), refs = here.filter((m) => m.about).map((m) => find(m.about));
  const list = $("messages"), stick = low(list) || list._channel !== chat.channel;
  list._channel = chat.channel;
  const messageKey = m => [m.id,m.mail?.status,m.mail && P.exchanges.find(x=>x.id===m.mail.link)?.status];
  const mailKey = [P.viewer,mailRestricted(),c?.mail_mode];
  draw(list, [here.map(messageKey), refs, P.ready, mailKey, !!c, ended(P.person), chat.channel, chat.thread, P.person], () => {
    if (!roots.length) return el("li", { className: "soft" }, !P.ready ? "The chat opens when the first node is up." : ended(P.person) ? `${nameOf(P.person)}'s access has ended, so there's nothing they can read.` : c ? "Nobody's written anything yet." : "Reading the channels…");
    return roots.map((m, i) => line(m, roots[i - 1], under(m.id), true));
  });
  if (stick) list.scrollTop = list.scrollHeight;
  const typing = (thread) => { const t = story.typing; return t && t.channel === chat.channel && (t.thread ?? null) === thread ? `${nameOf(t.as)} is writing` : ""; };
  $("typing").textContent = typing(null) || (story.typing?.channel === chat.channel && story.typing.thread !== chat.thread ? `${nameOf(story.typing.as)} is writing in a thread` : "");
  const draft = chat.channel === REQUESTS && appOf(APP), waiting = draft && draft.live_version !== draft.draft_version;
  draw($("pinned"), [waiting, draft?.draft_version, draft?.draft?.name, draft?.may?.["desk.publish_app"], P.person], () => waiting && [
    el("div", {}, el("b", {}, draft.draft.name), el("span", {}, `Draft ${draft.draft_version}, ${draft.draft.kinds[0].fields.length} fields`)),
    el("button", { type: "button", data: { key: "pin-preview" }, onclick: () => { stepAside(); openApp(APP, true); } }, "Preview"),
    publishButton(draft, "chat"),
  ]);
  const said = P.receipts.get("chat");
  $("chat-error").textContent = said && !said.ok ? said.why : "";
  draw($("chips"), [c?.id, c?.mail_mode, chat.channel === REQUESTS && !!draft], () => c?.address && c.mail_mode !== "off"
    ? [c.mail_mode !== "in" && el("button", {type:"button",onclick:()=>openMail(c)},icon("mail",14),"New email"),
       c.mail_mode !== "out" && el("button", {type:"button",onclick:()=>openMail(c,null,true)},"Incoming email")]
    : (CHIPS[c?.kind] ?? (chat.channel === REQUESTS ? CHIPS.requests.slice(draft ? 0 : 1) : [])).map((t) => el("button", { type: "button", onclick: () => post(t) }, t)));
  $("say").disabled = !P.ready || !c;
  $("say").placeholder = !c ? "" : c.id === REQUESTS ? "Ask the chief of staff to change the app" : c.kind === "assistant" ? `Ask ${titleOf(c)}` : c.kind === "direct" ? `Message ${titleOf(c).split(" ")[0]}` : `Write in ${titleOf(c)}`;
  $("chat-note").textContent = c?.kind === "direct" ? `${titleOf(c).split(" ")[0]} won't answer by themselves. Act as them to reply.` : "";

  // The thread
  const root = here.find((m) => m.id === chat.thread), replies = root ? under(root.id) : [], box2 = $("replies"), stick2 = low(box2) || box2._thread !== chat.thread;
  box2._thread = chat.thread;
  drawComposer(root,c);
  draw(box2, [root && messageKey(root), replies.map(messageKey), refs, P.person, mailKey], () => root && [line(root, null), el("li", { className: "day" }, replies.length ? `${replies.length} ${replies.length === 1 ? "reply" : "replies"}` : "No replies yet"), ...replies.map((m, i) => line(m, replies[i - 1],null,false,!!root.mail))]);
  if (stick2) box2.scrollTop = box2.scrollHeight;
  $("thread-typing").textContent = root ? typing(root.id) : "";
  $("thread-in").textContent = c ? titleOf(c) : "";
}

// A draft belongs to a viewer, a thread and a delivery method. An internal
// note must never become the text of an outgoing message on a mode change.
let composer;
function drawComposer(root, c) {
  const input = $("answer"), submit = $("answer-form").querySelector("button");
  if (!composer || composer.id !== root?.id || composer.viewer !== P.viewer) {
    composer = {id:root?.id,viewer:P.viewer,mode:root?.mail ? "email" : "chat",drafts:{},pending:false};
    input.value = $("reply-error").textContent = "";
  }
  const state = composer, mail = root?.mail, email = state.mode === "email", note = state.mode === "note";
  const restriction = mailRestricted() ? "Email is restricted for this session."
    : !["both","out"].includes(c?.mail_mode) ? "This mailbox is closed to outbound mail." : "";
  const option = (label,mode) => el("button", {type:"button",disabled:state.pending,
    aria:{pressed:String(state.mode===mode)},onclick:()=>{
      state.drafts[state.mode] = input.value;
      state.mode = mode;
      input.value = state.drafts[mode] ?? "";
      $("reply-error").textContent = "";
      drawChat();
      input.focus();
    }}, label);
  draw($("reply-options"), [state.viewer,state.id,state.mode,state.pending,restriction], () => mail && [
    el("div",{className:"reply-modes",aria:{role:"group",label:"Send as"}},
      option("Email reply","email"),option("Internal note","note")),
    note ? el("p",{},"Only visible in this chat.") : restriction
      ? el("p",{},restriction+" You can add an internal note.")
      : [el("b",{},"To "+mail.endpoint),el("p",{},"From "+mail.mailbox+" · Simulated")],
  ]);
  input.maxLength = email ? 2400 : 500;
  input.placeholder = email ? "Reply to "+mail.endpoint : note ? "Write an internal note" : "Reply in this thread";
  input.disabled = submit.disabled = !P.ready || !c || !root || state.pending || (email && !!restriction);
  submit.textContent = state.pending ? "Sending…" : note ? "Add note" : "Reply";
}

async function replyInThread() {
  const state = composer, input = $("answer"), text = input.value.trim();
  const root = P.messages.find(m=>m.id===chat.thread && m.channel===chat.channel);
  if (!root || !text || state.pending || input.disabled || state.viewer !== P.viewer || state.id !== root.id) return;
  if (!root.mail) {
    input.value = "";
    return post(text, root.id);
  }
  const email = state.mode === "email", {mailbox,endpoint,subject} = root.mail;
  const current = () => state === composer && state.viewer === P.viewer;
  state.pending = true;
  $("reply-error").textContent = "";
  drawChat();
  try {
    const r = email
      ? await run(DESK,"desk.exchange",{channel:"email",mailbox,endpoint,subject,thread:root.id,message:text},{what:"Reply to "+endpoint,place:"thread"})
      : await run(DESK,"desk.post",{channel:root.channel,thread:root.id,text},{what:"Internal note",place:"thread"});
    if (!r.ok) {
      if (current()) $("reply-error").textContent = r.receipt.why;
      return;
    }
    if (current()) {
      input.value = state.drafts[state.mode] = "";
      $("replies").scrollTop = $("replies").scrollHeight;
    }
    // Delivery is a second signed action so the transport can recheck current
    // policy. A refusal leaves the single queued message available for retry.
    if (email && state.viewer === P.viewer) {
      const delivered = await run(DESK,"desk.simulate",{exchange:"link_"+r.id.slice(4),outcome:"deliver"},
        {what:"Deliver email reply",place:"thread"});
      if (current() && !delivered.ok) $("reply-error").textContent = "Reply queued. "+delivered.receipt.why;
    }
  } finally {
    state.pending = false;
    if (current()) { drawChat(); input.focus(); }
  }
}

export async function post(text, thread = null) {
  const as = P.person, channel = chat.channel, r = await run(DESK, "desk.post", { channel, text, ...(thread && { thread }) }, { what: "Message", place: "chat", as });
  if (!r.ok) return;
  for (const id of ["messages", "replies"]) $(id).scrollTop = $(id).scrollHeight;
  await answer(text.trim(), channelOf(channel), thread ?? `msg_${r.id.slice(4)}`, as);
}
export function wireChat() {
  onIdentityChange(() => {
    $("say").value = $("answer").value = "";
    Object.assign(chat,{channel:REQUESTS,thread:null,pane:"talk"});
    drawChat();
  });
  $("answer-form").onsubmit = e => { e.preventDefault(); replyInThread(); };
  $("say-form").onsubmit = (e) => {
    e.preventDefault();
    const text = $("say").value.trim();
    if (!text) return;
    $("say").value = "";
    post(text);
  };
  // Dropping an .eml anywhere in chat routes by To, independent of the open conversation.
  $("chat").ondragover = e => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); };
  $("chat").ondrop = e => {
    e.preventDefault();
    const files = e.dataTransfer.files;
    if (files.length === 1 && /\.eml$/i.test(files[0].name)) openMail(null,null,true,files[0]);
  };
  $("thread-back").onclick = () => showChat(chat.channel);
}
export { chanOf, helperOf };

// Search only the lists that came through the current session's read policy.
function search() {
  const output = el("div", { className: "content" });
  const input = el("input", { type: "search", placeholder: "Words, person or title", aria: { label: "Search accessible content" } });
  input.oninput = () => {
    const q = input.value.trim().toLowerCase();
    const hit = (label, text, go) => el("button", { type: "button", className: "result", onclick: () => { $("sheet").close(); go(); } },
      el("b", {}, label), el("span", {}, text.slice(0, 150)));
    const results = [
      ...P.artifacts.filter((a) => [a.title, ...a.blocks.map((b) => b.content)].join(" ").toLowerCase().includes(q))
        .map((a) => hit(a.kind, a.title, () => { stepAside(); openArtifact(a.id); })),
      ...P.messages.filter((m) => [nameOf(m.author),m.text,m.mail?.subject,m.mail?.endpoint,m.mail?.mailbox].join(" ").toLowerCase().includes(q)).reverse()
        .map((m) => hit(m.mail?.subject ?? nameOf(m.author), m.text, () => showChat(m.channel, m.thread ?? m.id))),
    ];
    output.replaceChildren(...(results.length ? results : [el("p", {}, "No matching messages or artifacts.")]));
  };
  sheet("Search chat and artifacts", [input, output]);
  input.focus();
}
