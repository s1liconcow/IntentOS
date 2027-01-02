// What the agents say and do when someone writes to them. No model is called: they match a few phrases. What they
// read, change and are refused is real, because each one signs its own requests and the nodes judge them.
import { amount, dollars, money, nameOf, whois } from "./ui.js";
import { DESK, P, appOf, changed, check, ended, kindOf, readAs, run } from "./platform.js";
import { APP, addField, agentFor, latest, story } from "./story.js";
import { openApp } from "./thin.js";
import { openArtifact } from "./artifacts.js";
import { chanOf, helperOf } from "./seed.js";

const REQUESTS = "chan_requests";
const list = (names) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]);

/** Says something as an agent, after a moment, and shows that it's writing. */
export async function speak(as, channel, text, { thread, about, id, wait = 900 } = {}) {
  story.typing = { as, channel, thread };
  changed();
  await new Promise((r) => setTimeout(r, wait));
  story.typing = null;
  return run(DESK, "desk.post", { channel, text, ...(thread && { thread }), ...(about && { about }) }, { as, id });
}
/** An agent's work is charged before it's done, so it stops when the budget does. Returns what to say if it can't go on. */
export async function charge(as, tokens, { project, id } = {}) {
  const r = await run(DESK, "desk.use", { project: project ?? `proj_${whois(whois(as).owner).cost_center}`, resource: "tokens", amount: Math.round(tokens) }, { as, id });
  if (r.ok) return null;
  return r.detail?.because?.[0] === "budget.work" ? `I've stopped. This project can't pay for any more work (budget.work). Finance or Victoria can raise its budget in Resources.` : `I can't work on this. ${r.receipt.why}`;
}

/** Whoever should answer, in the channel or thread they were asked in. */
export async function answer(text, channel, thread, as) {
  if (!channel) return;
  if (channel.kind === "assistant") return assistant(channel.members.agents[0], text, channel, as);
  if (channel.id === REQUESTS) return atlas(text, thread);
  const named = channel.members.agents.find((a) => new RegExp(`\\b${nameOf(a)}\\b`, "i").test(text));
  if (named && !ended(named)) return speak(named, channel.id, whois(named).title === "Assistant" || whois(named).title === "Chief of staff" ? `I'm here for ${nameOf(whois(named).owner)}, so I can only act for them. Your own assistant is under Yours.` : "I'm following a script here. Ask me for an app in #app-requests, or open an artifact and use the buttons under it.", { thread });
}

// ---------- your own assistant

const LATER = "I couldn't reach a node just now. Ask me again in a moment.";
const waitsOn = (r) => kindOf(r)?.steps?.find((s) => s.approve && s.from === r.stage);
async function assistant(me, text, channel, owner) {
  if (ended(me)) return;
  const say = (words, more) => speak(me, channel.id, words, more), stuck = await charge(me, 2_000 + text.length * 40);
  if (stuck) return say(stuck);
  if (/budget|spen[dt]|token|cost|limit/i.test(text)) {
    const all = await readAs(me, "desk.projects");
    if (!all) return say(LATER);
    const near = all.map((p) => ({ p, at: p.cap ? p.spent / p.cap : 1, most: Object.entries(p.meters).sort(([, a], [, b]) => b.cost - a.cost)[0] })).filter((x) => x.at >= 0.8).sort((a, b) => b.at - a.at);
    return say(near.length ? `${near.length} ${near.length === 1 ? "budget is" : "budgets are"} over 80% spent:\n${near.slice(0, 5).map(({ p, at, most: [kind, m] }) => `${p.name}: ${Math.round(at * 100)}%, with ${dollars(Math.max(0, p.cap - p.spent))} left. The most went on ${kind === "approved" ? "things people approved" : kind}, ${dollars(m.cost)}`).join("\n")}\nI looked at the ${all.length} projects you can see.` : `None of the ${all.length} projects you can see has spent over 80% of its budget.`);
  }
  const make = text.match(/\b(?:start|make|write|create|draft)\b.*?\b(doc|document|presentation|deck|slides|sheet|spreadsheet|dashboard)\b(?:\s+(?:called|about|on|for)\s+(.+?))?[.!?]*$/i);
  if (make) {
    const kind = { doc: "doc", document: "doc", presentation: "slides", deck: "slides", slides: "slides", sheet: "sheet", spreadsheet: "sheet", dashboard: "dashboard" }[make[1].toLowerCase()];
    const subject = make[2]?.replace(/^the /i, "") ?? "this week", title = `${subject[0].toUpperCase()}${subject.slice(1)}`.slice(0, 80);
    const r = await run(DESK, "desk.make_artifact", { channel: channel.id, kind, title, blocks: JSON.stringify(outline(kind, title)) }, { as: me });
    if (!r.ok) return say(`I couldn't make it. ${r.receipt.why}`);
    const id = `art_${r.id.slice(4)}`;
    await say("Here's an outline to start from. Only you and I can open it. Change anything you like, and I'll suggest changes rather than make them.", { about: id });
    return openArtifact(id);
  }
  if (/small|by rule|auto|clear/i.test(text)) {
    const all = await readAs(me, "desk.records");
    if (!all) return say(LATER);
    const mine = all.filter((r) => r.owner === owner && r.amount > 0 && waitsOn(r));
    if (!mine.length) return say("You have no spending of your own waiting. I can only ask the rules to approve what's yours, and only up to $1,500 each.");
    const got = [];
    for (const r of mine) got.push([r, await run(DESK, "desk.auto_approve", { record: r.id, stage: waitsOn(r).to, revision: String(r.revision) }, { as: me, what: `Approve ${nameOf(r.title)} by rule` })]);
    const yes = got.filter(([, r]) => r.ok), no = got.filter(([, r]) => !r.ok);
    return say([yes.length && `The rules approved ${list(yes.map(([r]) => `${nameOf(r.title)} (${money(r.amount)})`))}.`, no.length && `${list(no.map(([r]) => `${nameOf(r.title)} (${money(r.amount)})`))} still ${no.length === 1 ? "needs" : "need"} a person. ${no[0][1].receipt.why}`].filter(Boolean).join(" "));
  }
  if (/need|wait|approv|pending|sign|decide|today|on my|what's up|anything/i.test(text)) {
    const orders = P.orders.filter((o) => o.status === "Requested" && o.may["books.approve_po"].allow).map((o) => ({ id: o.id, title: o.vendor, amount: o.amount, owner: o.requested_by }));
    const records = P.records.filter((r) => r.may["desk.approve"].allow && waitsOn(r)).map((r) => ({ id: r.id, title: nameOf(r.title), amount: r.amount, owner: r.owner }));
    const all = [...orders, ...records].sort((a, b) => b.amount - a.amount), apps = P.apps.filter((a) => a.live_version !== a.draft_version && a.may["desk.publish_app"].allow).sort((a, b) => (b.id === APP) - (a.id === APP));
    if (!all.length && !apps.length) return say("Nothing is waiting for you.");
    const n = (k, one, many) => (k ? `${k} ${k === 1 ? one : many}` : null);
    await say(`${[n(all.length, "approval", "approvals"), n(apps.length, "app to publish", "apps to publish")].filter(Boolean).join(" and ")}. ${all.length > 2 ? "Here are the two largest approvals." : all.length ? "Here's what I'd look at first." : `${list(apps.map((a) => a.draft.name))}.`}`);
    for (const x of all.slice(0, 2)) await say(`This one is ${nameOf(x.owner)}'s, so someone else has to decide it.`, { about: x.id, wait: 350 });
    if (apps[0]) await say(`And this app is for ${nameOf(apps[0].owner)}.${apps.length > 1 ? ` ${list(apps.slice(1).map((a) => a.draft.name))} can wait.` : ""}`, { about: apps[0].id, wait: 350 });
    return;
  }
  return say("I'm following a script here, so I know a few things: what needs you, who's near their budget, approving your small requests by rule, and starting a doc, presentation, sheet or dashboard.");
}
function outline(kind, title) {
  if (kind === "slides") return [`# ${title}\n\nPrepared for ${nameOf(P.person)}`, "## Where we are\n\n- What's going well\n- What isn't", "## What we need to decide\n\n- The first choice\n- The second choice"];
  if (kind === "sheet") return [["Item", "Owner", "Amount"], ["First", "", "0"], ["Second", "", "0"], ["Total", "", "=SUM(C2:C3)"]].map((r) => JSON.stringify(r));
  if (kind === "dashboard") return [{ show: "bars", of: "budget_by_project", title: "Budget spent, by project" }, { show: "stat", of: "agent_changes", title: "Changes made by agents here" }].map((b) => JSON.stringify(b));
  return [`# ${title}`, "One paragraph that says what this is for and what you want from the reader.", "## What we know", "- The facts, with where each came from", "## What we don't know yet", "- The open questions, and who's finding out"];
}

/** After someone asks for something that needs approval: their assistant tries the rules first, then finds a person. Says whether a rule was enough. */
export async function arrange(id, stage, owner, { to } = {}) {
  const mine = helperOf(owner), r = await check(DESK, "desk.approve", { record: id, stage }, owner);
  if (!mine || !r.ok || ended(mine)) return false;
  const { auto, could, resource } = r.answer, cost = resource.attrs.amount;
  if (auto.allow) {
    const done = await run(DESK, "desk.auto_approve", { record: id, stage }, { as: mine, what: "Approve by rule" });
    if (done.ok) return !!await speak(mine, chanOf(mine), `Approved by rule, so nobody had to look: ${money(cost)}. That counts towards the $5,000 the rules allow each person.`, { about: id });
  }
  // The person with the smallest limit that's big enough.
  const who = to ?? could.sort((a, b) => whois(a).approval_limit - whois(b).approval_limit)[0], theirs = who && helperOf(who);
  if (!who) return !await speak(mine, chanOf(mine), "Nobody can approve this one as the rules stand.", { about: id });
  const why = auto.checks.filter((c) => (c.forbids ? c.met : !c.met)).map((c) => c.id);
  if (!theirs || ended(theirs)) return false;
  await speak(theirs, chanOf(theirs), `${nameOf(owner)} needs a decision${cost ? ` on ${money(cost)}. No rule could approve it (${why.join(", ")})` : ""}. ${could.length > 1 ? `${list(could.filter((p) => p !== who).map(nameOf))} could decide it too.` : "Only you can."}`, { about: id });
  await speak(mine, chanOf(mine), `${cost ? "That's more than a rule can approve, so I've" : "I've"} asked ${nameOf(who)}.`, { about: id });
  return false;
}

// ---------- Atlas and App builder: change the draft, in the thread they were asked in

async function atlas(text, thread) {
  const a = agentFor("agent_atlas");
  if (!a) return;
  const say = (words, as = a) => speak(as, REQUESTS, words, { thread }), change = parse(text);
  if (change) {
    if (!appOf(APP)) return say("There's no draft to change yet. Give App builder a moment.");
    const m = latest(), done = change(m);
    if (done.no) return say(done.no);
    const forge = agentFor("agent_forge07"), version = appOf(APP).draft_version + 1, stuck = await charge(forge, 640_000, { project: "proj_kits" });
    if (stuck) return say(stuck, forge);
    const r = await run(DESK, "desk.draft_app", { app: APP, manifest: JSON.stringify(m) }, { as: forge });
    if (!r.ok) return say(`I can't do that. ${r.receipt.why}`, forge);
    openApp(APP, true);
    return say(`${done.yes} That's draft ${version}.${appOf(APP)?.live ? " The live version stays as it is until someone publishes this one." : ""}`, forge);
  }
  if (/publish|ship|go live/i.test(text)) return say("Publishing takes a person, so I can't do it for you. If you're Victoria or Sam, use the Publish button at the top of this channel.");
  if (/token|spend|cost|usage|budget/i.test(text)) {
    const p = (await readAs(a, "desk.projects"))?.find((x) => x.id === "proj_kits"), t = p?.meters.tokens;
    return say(t ? `Starter kits has used ${amount("tokens", t.used)}, which cost ${dollars(t.cost)}. With everything else, it has spent ${dollars(p.spent)} of its ${dollars(p.cap)} budget. We're charged before each piece of work, and we stop when the budget can't pay for it. Resources has every project.` : "I can't see that budget.");
  }
  return say("I'm following a script here, so I only know a few things. Try \"add a field for monitor size\", \"remove anything else\" or \"rename it to Welcome kits\". Your own assistant can tell you what's waiting for you.");
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 38);
const title = (s) => s[0].toUpperCase() + s.slice(1);
function parse(text) {
  const t = text.replace(/[.!?]+$/, "").replace(/^(please|can you|could you|can we|could we)\s+/i, "").trim();
  let m = t.match(/^add (?:an? |the )?(?:(?:new )?(?:field|question|column) (?:for |called |named )?)?(?:an? |the )?["“]?(.+?)["”]?(?: (?:field|question|column))?$/i);
  if (m) {
    const label = title(m[1].slice(0, 60)), id = slug(m[1]);
    const type = /\b(date|day|deadline|by when)\b/i.test(label) ? "date" : /\b(price|budget|fee)\b/i.test(label) ? "money" : /\b(manager|buddy|owner|colleague)\b/i.test(label) ? "person" : /\b(number|count|how many|quantity)\b/i.test(label) ? "number" : "text";
    return (d) => {
      if (!id) return { no: "What should the field be called?" };
      if (d.kinds[0].fields.some((f) => f.id === id)) return { no: `It already asks for ${label.toLowerCase()}.` };
      addField(d, { id, label, type, optional: true });
      return { yes: `Added ${label} as an optional ${type === "person" ? "choice of colleague" : `${type} field`}.` };
    };
  }
  m = t.match(/^(?:remove|drop|delete) (?:the )?["“]?(.+?)["”]?(?: (?:field|question|column))?$/i);
  if (m) return (d) => {
    const k = d.kinds[0], i = k.fields.findIndex((f) => f.label.toLowerCase() === m[1].toLowerCase() || f.id === slug(m[1]));
    if (i < 0) return { no: `I can't find a field called ${m[1]}. It has ${k.fields.map((f) => f.label).join(", ")}.` };
    return { yes: `Removed ${k.fields.splice(i, 1)[0].label}.` };
  };
  m = t.match(/^(?:rename|call) (?:it|this|the app)(?: to)? ["“]?(.+?)["”]?$/i);
  if (m) return (d) => { d.name = title(m[1].slice(0, 60)); return { yes: `It's called ${d.name} now.` }; };
  m = t.match(/^make (?:the )?["“]?(.+?)["”]? (required|optional)$/i);
  if (m) return (d) => {
    const f = d.kinds[0].fields.find((f) => f.label.toLowerCase() === m[1].toLowerCase());
    if (!f) return { no: `I can't find a field called ${m[1]}.` };
    f.optional = m[2].toLowerCase() === "optional";
    return { yes: `${f.label} is ${m[2].toLowerCase()} now.` };
  };
  return null;
}
