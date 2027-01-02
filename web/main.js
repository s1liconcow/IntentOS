import { guestRoom, joinCall } from "./calls.js";
import { openCalendar } from "./calendar.js";
import { $, draw, el, face, icon, nameOf, whois } from "./ui.js";
import { practice, P, actAs, browserAccounts, changed, hasDevice, hasSession, health, onChange, onIdentityChange, start, statusOf, travel } from "./platform.js";
import { THEMES, paint } from "./office.js";
import { closeWindow, focusWindow, enter, here, minimize, openWindow, room, showView, tidy, whenEntering, whenWindowsChange, windows } from "./os.js";
import { SPACES, openBuilding, spaceNow, spaceOf, visit, waitingAt } from "./spaces.js";
import { openEngine, openOrders, openShop, openWelcome } from "./windows.js";
import { openForge } from "./forge.js";
import { openWorld } from "./world.js";
import { wake } from "./jobs.js";
import { openResources } from "./resources.js";
import { openRules, openOrganization } from "./graph.js";
import { openChrome } from "./chrome.js";
import { openArtifact } from "./artifacts.js";
import { openTickets } from "./legacy.js";
import { openApp } from "./thin.js";
import { chat, drawChat, stepAside, toggleChat, unreadCount, wireChat } from "./chat.js";
import { APP, story, tell, whenDrafted } from "./story.js";
import { drawTour, firstVisit, startTour, tour, touring } from "./tour.js";

// ---------- the room

let theme = "golden";
try { theme = THEMES[localStorage.theme] ? localStorage.theme : theme; } catch { /* no storage */ }
function dress(name) {
  theme = name;
  try { localStorage.theme = name; } catch { /* no storage */ }
  document.documentElement.dataset.office = name;
  view();
  top();
}
const view = () => paint($("view"), theme, spaceNow()?.elevation);
let painting;
addEventListener("resize", () => { clearTimeout(painting); painting = setTimeout(view, 120); });

function top() {
  draw($("themes"), theme, () => Object.entries(THEMES).map(([id, t]) => el("button", { type: "button", title: t.name, data: { key: id }, aria: { label: t.name, pressed: String(id === theme) }, style: { "--a": t.sky[1], "--b": t.sky[3] }, onclick: () => dress(id) })));
  const h = health();
  draw($("health"), [h, P.ready], () => [el("span", { className: `dot ${!P.ready ? "wait" : h === "All systems normal" ? "good" : "bad"}` }), el("span", {}, h)]);
  const away = P.away.has(P.person);
  const signedIn = hasSession(P.person, away ? "abroad" : "office");
  const name = nameOf(P.person), directory = P.apps.some((a) => a.id === "app_hr");
  const accounts = browserAccounts().map((p) => {
    const state = statusOf(p.id), key = hasSession(p.id, P.away.has(p.id) ? "abroad" : "office");
    return { ...p, key, device: hasDevice(p.id), state };
  });
  const locations = [[false, "office", "In the office"], [true, "abroad", "Travelling abroad"]]
    .map(([v, place, label]) => [v, hasSession(P.person, place), label]);
  const sessionLabel = P.ready && (!signedIn || P.directoryStatus === "unauthenticated") ? "Session unavailable" :
    P.directoryStatus === "denied" ? "Access restricted" : away ? "Travelling, acting as" : "Acting as";
  draw($("me"), [P.person, name, sessionLabel], () => [face(P.person, "small"), el("span", {}, el("small", {}, sessionLabel), name)]);
  draw($("people"), [P.person, name, away, accounts, locations, directory], () => [
    el("div", { className: "where" }, el("p", { className: "soft" }, `Where ${name.split(" ")[0]} is`),
      el("div", { className: "pick", aria: { role: "group", label: "Where they are" } }, ...locations.map(([v, key, label]) =>
        el("button", { type: "button", data: { key: `away-${v}` }, disabled: !key, aria: { pressed: String(v === away) }, onclick: () => travel(v) }, label)))),
    directory && el("button", { type: "button", data: { key: "directory" }, className: "account-directory", onclick: () => { $("people").hidePopover(); stepAside(); closeWindow("welcome"); openApp("app_hr").showDirectory(); } }, icon("people", 20), "Open People Directory"),
    ...accounts.map((p) => el("button", { type: "button", data: { key: p.id }, className: p.state === "active" ? "" : "gone",
      disabled: !p.device, aria: { pressed: String(p.id === P.person) },
      onclick: () => { actAs(p.id); $("people").hidePopover(); } }, face(p.id, "small"), el("span", {}, p.name,
        el("small", {}, p.state === "ended" ? "Access ended" : p.state === "suspended" ? "Suspended" : !p.key ? "Needs a session" : p.title)))),
  ]);
}
const tick = () => { $("clock").textContent = new Date().toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }); };
setInterval(tick, 10_000);
tick();

// Department shortcuts and desk tools share the same workspace bar.
function workspaces() {
  const counts = SPACES.map((s) => waitingAt(s.id));
  const tabs = [...SPACES, {id:"calendar", name:"Calendar"}, {id:"rules", name:"Policy"}];
  draw($("workspaces"), [room.at, counts], () => tabs.map((s, i) => el("button", {
    type: "button", data: { key: s.id, space: s.id },
    title: `${s.name} (Alt+${i + 1})${counts[i] ? ` · ${counts[i]} waiting for you` : ""}`,
    aria: { current: s.id === room.at ? "true" : null, label: s.name },
    onclick: () => switchSpace(s.id),
  }, s.name, counts[i] > 0 && el("i", {}, String(counts[i])))));
}
function switchSpace(id) {
  stepAside();
  closeWindow("welcome");
  if (id === "calendar") { enter(id); openCalendar(); }
  else if (id === "rules") { enter(id); openOrganization(); }
  else visit(id);
}
whenEntering(() => {
  view();
  workspaces();
  dock();
  // The chat comes along if it was on another team's channel. Anything else stays open.
  const to = spaceNow()?.channel;
  if (SPACES.some((s) => s.channel === chat.channel) && !chat.thread && P.channels.some((c) => c.id === to)) Object.assign(chat, { channel: to, pane: "talk" });
  changed();
});
addEventListener("keydown", (e) => { const s = e.altKey && !e.ctrlKey && !e.metaKey && [...SPACES, {id:"calendar"}, {id:"rules"}][Number(e.code.replace("Digit", "")) - 1]; if (s && !touring()) { e.preventDefault(); switchSpace(s.id); } });

// ---------- the dock

function dock() {
  const live = P.apps.filter((a) => a.live && spaceOf(a.live) === room.at);
  const items = [
    room.at === "exec" && ["building", "Building", "view", "#e8925a", openBuilding], room.at === "finance" && ["orders", "Purchase orders", "receipt", "#d3a94f", () => openOrders()],
    ...live.sort((a, b) => (a.id === APP) - (b.id === APP) || (b.id === spaceNow()?.lead) - (a.id === spaceNow()?.lead) || b.live.kinds.some((k) => k.engine) - a.live.kinds.some((k) => k.engine)).map((a) => [a.id, a.live.name, a.live.icon, a.live.accent, () => openApp(a.id), a.id === "app_hr" ? P.prompts.filter((q) => !q.answer && q.reviewer === P.person).length : 0]),
    room.at === "platform" && ["tickets", "Service desk", "ticket", "#a8a294", openTickets],
    null,
    ["chrome", "Chrome", "chrome", "#8cb7ff", openChrome],
    ["shop", "App store", "store", "#c98ad0", openShop, P.apps.filter((a) => a.live_version !== a.draft_version).length], ["artifacts", "Artifacts", "doc", "#86b36b", () => openArtifact(), P.artifacts.reduce((n, a) => n + a.blocks.filter((b) => b.suggestion != null).length, 0)],
    ["world", "Outside world", "world", "#51aa9c", () => openWorld(), P.exchanges.filter((r) => r.status === "Received" || (r.status === "Review" && r.owner !== P.person)).length],
    ["forge", "Forge", "git", "#86c2a6", () => openForge(), P.forge.filter((c) => c.output && !c.blocked && !c.merged_by && P.forge.find((r) => r.app === c.app && r.branch === c.branch) === c).length],
    ["pulse", "Resources", "chart", "#7fb2c9", openResources], ["rules", "Policy", "rules", "#7f9fe0", () => openRules()],
    ["engine", "Engine room", "engine", "#9aa7b5", openEngine],
  ].filter((i) => i !== false);
  draw($("dock"), [items.map((i) => i?.filter((x) => typeof x !== "function")), here().map((w) => [w.id, w.min, w.node.classList.contains("front")])], () => items.map((i) => {
    if (!i) return el("hr");
    const [id, name, glyph, accent, go, count] = i, w = here().find((x) => x.id === id);
    return el("button", { type: "button", className: w ? "open" : "", style: { "--app": accent }, data: { key: id, app: id }, aria: { label: name }, onclick: () => {
      stepAside();
      closeWindow("welcome");
      w && !w.min && w.node.classList.contains("front") && innerWidth >= 820 ? minimize(id) : go();
    } }, icon(glyph, 24), el("span", {}, name), count > 0 && el("i", {}, String(count)));
  }));
  const n = unreadCount(), on = innerWidth < 820 ? document.body.classList.contains("chatting") : chat.size !== "closed";
  draw($("chat-toggle"), [n, on], () => [icon("chat", 24), el("span", {}, "Chat"), n > 0 && !on && el("i", {}, String(n))]);
  $("chat-toggle").setAttribute("aria-pressed", String(on));
}
whenWindowsChange(() => queueMicrotask(dock));

// ---------- putting it together

if (!practice && !guestRoom) onChange(() => {
  top();
  drawChat();
  workspaces();
  dock();
  drawTour();
  for (const w of here()) if (!w.min) w.update?.();
});
if (!practice) onIdentityChange(() => {
  for (const id of ["sheet", "check"]) {
    const dialog = $(id);
    if (dialog.open) dialog.close();
    dialog.replaceChildren();
  }
  const origin = $("origin");
  if (origin?.matches(":popover-open")) origin.hidePopover();
  if (origin) { origin._ask = null; origin.replaceChildren(); }
  for (const w of windows.values()) w.clearView?.();
  top();
  drawChat();
  dock();
  for (const w of here()) if (!w.min) w.update?.();
});
$("show-view").onclick = showView;
$("tidy").onclick = tidy;
$("tour-again").onclick = startTour;
$("home").onclick = openWelcome;
$("chat-toggle").onclick = toggleChat;
wireChat();
// The first draft opens by itself, once, if there's room beside the chat.
whenDrafted(() => { if (!touring() && !windows.has(`${APP}:draft`) && innerWidth >= 1100) { const front = here().find((w) => w.node.classList.contains("front")); openApp(APP, true); if (front) focusWindow(front.id); } });

try { delete sessionStorage.retried; } catch { /* no storage */ }
if (guestRoom) {
  document.body.classList.add("guest");
  joinCall(guestRoom);
} else if (practice) {
  const { showPractice } = await import("./practice.js");
  showPractice();
} else {
  dress(theme);
  if (firstVisit()) startTour();
  else openWelcome();
  setInterval(wake, 2500);
}
changed();
if (!guestRoom) start().then(() => { if (!practice) return tell(); }).catch((e) => { P.failed = e.message; changed(); });

// For tests/page.mjs.
window.desk = { P, story, tour, chat, windows, openWindow, whois, visit, spaceOf };
