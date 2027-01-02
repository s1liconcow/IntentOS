// The walkthrough a first-time visitor gets. It points at the real desk and uses the real commands,
// so what it shows, refusals included, is what the platform did.
import { $, draw, el } from "./ui.js";
import { DESK, P, actAs, appOf, changed, health, run } from "./platform.js";
import { closeWindow, enter, layout, shown, solo } from "./os.js";
import { handOver, isWorking } from "./benches.js";
import { APP, story } from "./story.js";
import { inspect } from "./parts.js";
import { openApp } from "./thin.js";
import { openWelcome } from "./windows.js";
import { openResources } from "./resources.js";
import { openArtifact } from "./artifacts.js";
import { REQUESTS, chat, showChat } from "./chat.js";
import { review } from "./checks.js";

const ROOT = "msg_storya00", YOU = "person_victoria", LENA = "person_lena";
const bug = () => P.cases.find((c) => c.app === "app_hunt");
const live = () => { const a = appOf(APP); return !!a?.live && a.live_version === a.draft_version; };
const win = (...ids) => ids.map(shown).find(Boolean)?.node;
const fresh = (id, open) => { closeWindow(id); return open(); };
/** A deal Lena owns that's waiting for someone to sign it off. */
function lenasDeal() {
  const kind = appOf("app_crm")?.live?.kinds.find((k) => k.id === "deal"), ask = kind?.steps.find((s) => s.approve);
  const deal = ask && P.records.find((r) => r.app === "app_crm" && r.owner === LENA && r.stage === ask.from);
  return deal && { deal, to: ask.to };
}

// `part` is the piece of the picture that lights up. `look` is something inside the window to scroll to. `open` returns nothing until it has something to show.
const STEPS = [
  { title: "Welcome to IntentOS", part: "all", next: "Show me how it works",
    text: () => ["IntentOS is an operating system for a company. People and AI agents say what they need, and agents turn it into small apps. Every app runs on one shared layer of identity, policy and data.",
      "You're Victoria Hale, chief executive of Halden Rowe. The company is made up and its agents follow a script, but the rules you'll meet are real."],
    wait: () => !P.ready && health() },
  { title: "It starts with a request", part: "ask", at: () => $("chat"), chat: true,
    text: () => ["People and agents share the company chat. Nadia, who runs the People team, wants an app for ordering starter kits.",
      "The People team’s chief of staff splits the job up. Everything the agents do for Nadia stays in the thread under her message."],
    open: () => { if (chat.channel !== REQUESTS || (innerWidth >= 820 && chat.size === "closed")) showChat(REQUESTS); if (P.messages.some((m) => m.id === ROOT)) { showChat(REQUESTS, ROOT); return true; } },
    wait: () => !P.ready && health() },
  { title: "An agent writes the app", part: "apps", at: () => win(`${APP}:draft`, APP), open: () => appOf(APP) && openApp(APP, !live()),
    text: () => [`The agent App builder ${appOf(APP) ? "wrote this one" : "is writing one"} from Nadia's request. It's a thin app: a short description of its fields and steps, with no code of its own. That makes it cheap to change and cheap to throw away.`],
    wait: () => !appOf(APP) && "App builder is still writing it.",
    act: () => appOf(APP) && { label: "See what the agent wrote", go: () => inspect(APP, !live()) } },
  { title: "Apps that do real work", part: "apps", at: () => win("app_hunt"), open: () => bug() && fresh("app_hunt", () => openApp("app_hunt")),
    text: () => ["Each department has its own workspace, with its own apps. This is Engineering, where customers are being charged a late fee too early and nobody knows which of 22 changes did it.",
      "An agent decides what to try. A fixed program, which the agent can't change, runs it and says what's still wrong. Nobody can sign the repair off until that says nothing is.",
      ...(bug() && !bug().findings ? ["Release analyst found it: the change that gave rail customers more time also moved everyone's last free day. The repair passes all 8 tests, and it's waiting for someone to sign it off."] : [])],
    look: () => win("app_hunt")?.querySelector(".status"),
    wait: () => bug() && isWorking(bug().id) && "Release analyst is hunting for it. You can carry on.",
    act: () => bug()?.findings > 0 && !isWorking(bug().id) && { label: "Hand it to Release analyst", go: () => { handOver(P.records.find((r) => r.id === bug().id), "hunt"); } } },
  { title: "Everyone has an identity", part: "identity", at: () => win("app_hr"), open: () => appOf("app_hr") && fresh("app_hr", () => openApp("app_hr")),
    text: () => ["People and agents are in one directory, and each signs every request with their own key.",
      "An agent acts for a person, a team or a service identity. Policy shows the permissions for each. Your personal assistant is in chat under Yours."],
    look: () => [...(win("app_hr")?.querySelectorAll(".badge") ?? [])].find((b) => b.querySelector(".agent")) },
  { title: "Policy decides, not the app", part: "policy", at: () => win("app_crm"), open: () => appOf("app_crm") && fresh("app_crm", () => openApp("app_crm")),
    text: () => ["One set of rules covers every app, every person and every agent. No app can add to it or go round it.",
      lenasDeal() && !tour.said && `${lenasDeal().deal.title} is Lena's own deal. See what happens when she signs it off herself.`],
    act: () => tour.said ? lenasDeal() && { label: "See every rule that was checked", go: () => { const { deal, to } = lenasDeal(); review({ label: "Sign off", cell: DESK, name: "desk.approve", body: { record: deal.id, stage: to }, what: `Sign off ${deal.title}`, place: "app_crm", about: deal.id }); return tour.said; } } : lenasDeal() && { label: "Try it as Lena", main: true, go: async () => {
      const { deal, to } = lenasDeal();
      actAs(LENA);
      const r = await run(DESK, "desk.approve", { record: deal.id, stage: to }, { what: `Sign off ${deal.title}`, place: "app_crm", as: LENA });
      return r.ok ? "That went through." : `Refused. ${r.receipt.why}`;
    } },
    look: () => [...(win("app_crm")?.querySelectorAll(".card") ?? [])].find((c) => c.querySelector("h4").textContent.trim() === lenasDeal()?.deal.title),
    leave: () => P.person !== YOU && actAs(YOU) },
  { title: "Everything has a budget", part: "policy", at: () => win("pulse"), open: () => P.projects.length && fresh("pulse", openResources),
    text: () => ["Each project has one budget, in dollars. What people approve comes out of it, and so do the tokens, memory, compute and storage that work uses. Work is charged before it starts, so when a budget can't pay, the work stops.",
      "Search rebuild has nearly spent its budget, and more than half went on tokens. You or Finance can raise it here."] },
  { title: "One record of everything", part: "data", at: () => win("artifacts"), open: () => P.artifacts.some((a) => a.id === "art_onboarding") && fresh("artifacts", () => openArtifact("art_onboarding")),
    text: () => ["People and agents work on the same documents, but agents can only suggest changes. Document editor has two here, waiting for a person.",
      "Everything is saved in one shared record. The small icon beside most things shows whether a person or an agent made it, and everything that's happened to it since."],
    look: () => win("artifacts")?.querySelector(".proposal") },
  { title: "You decide what goes live", part: "ask", at: () => win(`${APP}:draft`, APP), open: () => { story.fast = true; return appOf(APP) && openApp(APP, !live()); },
    text: () => (live() ? ["Starter kits is live for the whole company. It has its own place on the People workspace, and every rule you've seen already applies to it."]
      : ["The agents check the app against the rules and try to break it, but they can't publish it. Nadia can't either, because she asked for it. You can."]),
    wait: () => !live() && !story.done && "The agents are still checking it.",
    act: () => !live() && story.done && appOf(APP) && { label: "Publish Starter kits", main: true, go: async () => {
      const r = await run(DESK, "desk.publish_app", { app: APP, version: appOf(APP).draft_version }, { what: "Publish Starter kits", place: APP });
      return r.ok ? null : `Refused. ${r.receipt.why}`;
    } },
    next: "Finish" },
];
const MAP = [["ask", "People and agents"], ["apps", "Apps"], ["identity", "Identity"], ["policy", "Policy"], ["data", "Data"]];

export const tour = { at: -1, opened: false, said: null, busy: false };
export const touring = () => tour.at >= 0;
const seen = (yes) => { try { yes ? (localStorage.toured2 = 1) : delete localStorage.toured2; } catch { /* no storage */ } };
export function firstVisit() { try { return !localStorage.toured2; } catch { return false; } }

const ring = el("div", { id: "ring", hidden: true, aria: { hidden: "true" } });
const card = el("section", { id: "tour", hidden: true, aria: { role: "dialog", label: "Walkthrough" } });
document.body.append(ring, card);

export function startTour() {
  if (P.failed) return openWelcome();
  const already = touring();
  closeWindow("welcome");
  story.held = !already && !story.begun; // the story waits until the chat is on show
  if (P.person !== YOU) actAs(YOU);
  document.body.classList.add("touring");
  ring.hidden = card.hidden = false;
  go(0);
  if (!already) requestAnimationFrame(follow);
}
export function endTour() {
  if (!touring()) return;
  STEPS[tour.at].leave?.();
  tour.at = -1;
  story.held = story.fast = false;
  seen(true);
  document.body.classList.remove("touring", "chatting");
  ring.hidden = card.hidden = true;
  enter("exec");
  layout();
  openWelcome();
  changed();
}
const toEnd = () => { for (const id of ["messages", "replies"]) $(id).scrollTop = $(id).scrollHeight; };
function go(n) {
  STEPS[tour.at]?.leave?.();
  Object.assign(tour, { at: n, opened: false, said: null, busy: false, looked: null });
  if (n > 0) story.held = false;
  document.body.classList.toggle("chatting", !!STEPS[n].chat);
  if (n === 0) enter("exec");
  if (!STEPS[n].open) solo();
  drawTour();
  if (STEPS[n].chat) requestAnimationFrame(() => { toEnd(); });
  card.querySelector("h2").focus({ preventScroll: true });
  changed();
}

export function drawTour() {
  if (!touring()) return;
  if (P.failed) { endTour(); return seen(false); } // the welcome says what went wrong
  const s = STEPS[tour.at];
  if (s.open && !tour.opened) {
    const w = s.open();
    if (w) { tour.opened = true; solo(w.id); } else solo();
  }
  const text = s.text().filter(Boolean), wait = s.wait?.(), act = s.act?.(), last = tour.at === STEPS.length - 1;
  draw(card, [tour.at, text, wait, act?.label, tour.said, tour.busy], () => [
    el("div", { className: "map", aria: { hidden: "true" } }, ...MAP.map(([id, name]) => el("span", { className: `${id} ${s.part === id || s.part === "all" ? "on" : ""}` }, name))),
    el("h2", { tabIndex: -1 }, s.title),
    ...text.map((t) => el("p", {}, t)),
    el("div", { className: "now", aria: { role: "status" } }, wait && el("p", { className: "soft" }, el("span", { className: "dot wait" }), ` ${wait}`), tour.said && el("p", { className: "said" }, tour.said)),
    act && el("button", { type: "button", className: act.main ? "primary" : "", disabled: tour.busy, data: { key: "act" }, onclick: async () => {
      const at = tour.at;
      tour.busy = !!act.main;
      drawTour();
      const said = await act.go();
      if (tour.at !== at) return;
      Object.assign(tour, { busy: false, said: said || null });
      drawTour();
      if (act.main) card.querySelector('[data-key="next"]').focus({ preventScroll: true });
    } }, act.label),
    el("footer", {},
      !last && el("button", { type: "button", className: "quiet", data: { key: "skip" }, onclick: endTour }, tour.at ? "Skip" : "Look around on my own"),
      el("small", {}, tour.at ? `${tour.at} of ${STEPS.length - 1}` : ""),
      tour.at > 0 && el("button", { type: "button", data: { key: "back" }, onclick: () => go(tour.at - 1) }, "Back"),
      el("button", { type: "button", className: act?.main ? "" : "primary", data: { key: "next" }, onclick: () => (last ? endTour() : go(tour.at + 1)) }, s.next ?? "Next")),
  ]);
}

/** Keeps the light on whatever the step is about, and the card beside it, while windows move. */
function follow() {
  if (!touring()) return;
  const r = STEPS[tour.at].at?.()?.getBoundingClientRect(), W = innerWidth, H = innerHeight, w = card.offsetWidth, h = card.offsetHeight, gap = 16;
  const phone = W < 820, look = STEPS[tour.at].look?.();
  if (look && look !== tour.looked) { tour.looked = look; look.scrollIntoView({ block: "nearest", inline: "center" }); }
  const put = (e, o) => { for (const [k, v] of Object.entries(o)) if (e.style.getPropertyValue(k) !== v) e.style.setProperty(k, v); };
  ring.classList.toggle("nothing", !r);
  if (r) {
    const x = Math.max(3, r.left - 5), y = Math.max(3, r.top - 5);
    put(ring, { left: `${x}px`, top: `${y}px`, width: `${Math.min(W - 3, r.right + 5) - x}px`, height: `${Math.min(H - 3, r.bottom + 5) - y}px` });
  }
  if (phone) {
    // The card takes the dock's place, and the desk gets what's left.
    put(card, { left: "0px", top: "auto" });
    if (tour.tall !== h) { tour.tall = h; put(document.body, { "--card": `${h}px` }); layout(); if (STEPS[tour.at].chat) toEnd(); }
  } else {
    const fit = (v, max) => `${Math.round(Math.max(gap, Math.min(v, max - gap)))}px`;
    let x = (W - w) / 2, y = (H - h) / 2;
    if (r) {
      y = r.top + (r.height - h) / 3;
      x = W - r.right >= w + gap * 2 ? r.right + gap : r.left >= w + gap * 2 ? r.left - w - gap : W - w - gap;
      if (x === W - w - gap) y = H - h - gap;
    }
    put(card, { left: fit(x, W - w), top: fit(y, H - h) });
  }
  requestAnimationFrame(follow);
}
addEventListener("keydown", (e) => { if (e.key === "Escape" && touring() && !$("sheet").open && !$("check").open && !["people", "origin"].some((id) => $(id).matches(":popover-open"))) endTour(); });
