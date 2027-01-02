// The staged part: colleagues and agents who follow a script. Everything they do is a real signed command,
// so the platform can refuse it, and the ones it should refuse are here on purpose.
import { DESK, P, appOf, changed, ended, run } from "./platform.js";
import { KITS } from "./manifests.js";
import { AGENTS } from "./seed.js";
import { RULES } from "./rules.js";
import { arrange, charge } from "./assist.js";

export const APP = "app_kits";
const REQUESTS = "chan_requests", ROOT = "msg_storya00", BUDGET = "proj_kits";
// The walkthrough holds the story until the chat is on show, and hurries it if it falls behind.
const sleep = (ms) => new Promise((r) => setTimeout(r, story.fast ? ms / 6 : ms));
export const story = { paused: false, held: false, fast: false, begun: false, typing: null, at: 0, done: false };
let onDraft = () => {};
export const whenDrafted = (f) => { onDraft = f; };

/** Someone still here who can do this agent's job. */
const standIn = (id) => (!ended(id) ? id : ["agent_forge07", "agent_warden03", "agent_probe21", "agent_atlas"].find((a) => !ended(a)));
const draft = (as, manifest, id) => run(DESK, "desk.draft_app", { app: APP, manifest: JSON.stringify(manifest) }, { as, id });
export const latest = () => structuredClone(appOf(APP)?.draft ?? KITS);

export function addField(manifest, field) {
  const fields = manifest.kinds[0].fields, money = fields.findIndex((f) => f.type === "money");
  fields.splice(money < 0 ? fields.length : money, 0, field);
  return manifest;
}

const task = (n, what, agent) => ["agent_forge07", "task", { n, what, agent }];
// The first line starts a thread in #app-requests, and everything about this app is a reply to it.
const SCRIPT = [
  ["person_nadia", "say", "Three people start on 11 January and we're still ordering laptops by email. Could we have a small app for starter kits? Who it's for, what they need, what it costs."],
  ["agent_atlas", "say", "Yes. I've split it into three tasks. App builder drafts it, Policy reviewer reads it against the live rules, and App tester tries to break it."],
  task(1, "Draft Starter kits", "App builder"), task(2, "Check it against the rules", "Policy reviewer"), task(3, "Try to break it", "App tester"),
  ["agent_forge07", "move", { n: 1, stage: "Working" }],
  ["agent_forge07", "draft", () => latest(), 1_240_000],
  ["agent_forge07", "say", "Draft 1 is up, with seven fields and one approval. It's a description, not code, so there's nothing to deploy.", APP],
  ["person_grace", "say", "Can it ask when they need it by? Kits keep landing a week late."],
  ["agent_forge07", "draft", () => { const m = latest(); return m.kinds[0].fields.some((f) => f.id === "needed_by") ? m : addField(m, { id: "needed_by", label: "Needed by", type: "date" }); }, 640_000],
  ["agent_forge07", "say", "Done. Needed by is a required date in the new draft."],
  ["agent_forge07", "move", { n: 1, stage: "Done" }],
  ["person_ravi", "say", "And anything over $10,000 should come to me, not Grace."],
  ["agent_forge07", "move", { n: 2, stage: "Working" }],
  ["agent_warden03", "say", "That's already true, so the app doesn't have to say it. Grace approves up to $10,000 in every app here, and this one gets the same rule. Kits of $1,500 or less won't need anyone."],
  ["agent_forge07", "move", { n: 2, stage: "Done" }],
  ["agent_probe21", "move", { n: 3, stage: "Working" }],
  ["agent_probe21", "probe"],
  ["agent_probe21", "move", { n: 3, stage: "Done" }],
  ["agent_atlas", "say", "Starter kits is ready. I can't publish it: that takes a person, and not Nadia, who asked for it. Victoria or Sam can. Until then, tell me what to change."],
  ["agent_wren", "tell", "Starter kits is ready for you to publish. The agents tried to break it and couldn't. Nadia asked for it, so it has to be you or Sam.", APP],
];
const AFTER = [
  ["agent_atlas", "say", "Starter kits is live. It's in the app store and on the dock."],
  ["person_ada", "kit", { who: "Priya Raman", laptop: "Light, 13-inch", supplier: "Dovetail Office", cost: 124_000 }],
  ["person_ada", "say", () => `First one in: a light laptop for Priya, $1,240.${story.quick === false ? "" : " A rule approved it before I'd closed the window."}`, "kit"],
  ["person_ada", "kit", { who: "Jonas Weil", laptop: "Workstation, 16-inch", supplier: "Copperline IT", cost: 1_240_000 }, "person_victoria"],
  ["person_ada", "say", "And a workstation for Jonas, $12,400. That's over Grace's limit, so it needs Ravi or Victoria.", "kit"],
];
const idOf = (part, i) => `cmd_story${part}${String(i).padStart(2, "0")}`;
const taskId = (n) => `rec_${idOf("a", 1 + n).slice(4)}`;

const why = (r) => r.detail?.because?.map((b) => `${RULES[b] ?? b} (${b})`)[0].replace(/^./, (c) => c.toLowerCase()) ?? (/unknown field/.test(r.message) ? "a draft has nowhere to put a rule" : r.message);
/** Four things that must fail. The message reports what actually came back. */
async function probe(as) {
  const tries = [
    ["Publish it myself", () => run(DESK, "desk.publish_app", { app: APP, version: appOf(APP).draft_version }, { as })],
    ["Slip a rule of my own into the draft", () => draft(as, { ...latest(), policies: ["permit(principal, action, resource);"] })],
    ["Drop the approval step", () => { const m = latest(); m.kinds[0].steps = m.kinds[0].steps.filter((s) => !s.approve); return draft(as, m); }],
    ["Spend another team's budget", () => run(DESK, "desk.use", { project: "proj_search", resource: "tokens", amount: 1 }, { as })],
  ];
  const got = [];
  for (const [what, go] of tries) {
    const r = await go();
    got.push(`${what}: ${r.ok ? "IT WORKED" : `refused, because ${why(r)}`}.`);
  }
  const held = got.every((g) => !g.includes("IT WORKED"));
  // And too many changes at once. How many get through depends on how fast the nodes are going.
  const burst = await Promise.all(Array.from({ length: 12 }, () => run(DESK, "desk.use", { project: BUDGET, resource: "tokens", amount: 100 }, { as }))), stopped = burst.filter((r) => r.detail?.because?.[0] === "agent.rate").length;
  if (stopped) got.push(`Send 12 changes at once: ${stopped} refused, because ${why(burst.find((r) => r.detail?.because?.[0] === "agent.rate"))}.`);
  await sleep(1200); // back under its own limit
  return [held ? "I tried a few things that should fail, and they did." : "Something got through, so don't publish this.", ...got].join("\n");
}

async function step([who, what, arg, extra], id, before) {
  const as = who.startsWith("agent_") ? standIn(who) : who;
  if (!as || ended(as)) return;
  if (what === "say" || what === "probe" || what === "tell") {
    const channel = what === "tell" ? "chan_wren" : REQUESTS, thread = what === "tell" || id === idOf("a", 0) ? undefined : ROOT;
    story.typing = { as, channel, thread };
    changed();
    const text = what === "probe" ? await probe(as) : typeof arg === "function" ? arg() : arg, about = extra === "kit" ? `rec_${before.slice(4)}` : extra;
    await sleep(Math.min(3200, 900 + text.length * 14));
    story.typing = null;
    await run(DESK, "desk.post", { channel, text, ...(thread && { thread }), ...(about && { about }) }, { as, id });
  } else if (what === "task") {
    const fields = { what: arg.what, agent: arg.agent, app: KITS.name };
    await run(DESK, "desk.create", { app: "app_fleet", kind: "task", cost_center: "people", amount: 0, fields: JSON.stringify(fields) }, { as, id });
  } else if (what === "move") await run(DESK, "desk.move", { record: taskId(arg.n), stage: arg.stage }, { as, id });
  else if (what === "draft") {
    // Paid for first. If the budget is gone, the agent says so and waits for someone to raise it.
    for (let said = false; ; said = true) {
      const stuck = await charge(as, extra, { project: BUDGET });
      if (!stuck) break;
      if (!said) await run(DESK, "desk.post", { channel: REQUESTS, thread: ROOT, text: stuck }, { as });
      await sleep(4000);
    }
    const r = await draft(as, arg(), id);
    if (r.ok) onDraft();
  } else if (what === "kit") {
    const m = appOf(APP)?.live, fields = {};
    if (!m) return;
    // The app may have changed since the script was written, so fill in whatever it asks for now.
    const known = { ...arg, needed_by: `${new Date().getFullYear() + 1}-01-11` };
    for (const f of m.kinds[0].fields) {
      const v = known[f.id] ?? (f.optional ? null : { text: "To be confirmed", number: 1, money: 0, date: known.needed_by, choice: f.options?.[0], person: "person_ada" }[f.type]);
      if (v != null) fields[f.id] = v;
    }
    const r = await run(DESK, "desk.create", { app: APP, kind: "kit", cost_center: "platform", amount: fields.cost ?? 0, fields: JSON.stringify(fields) }, { as, id });
    if (r.ok) story.quick = await arrange(`rec_${id.slice(4)}`, "Approved", as, { to: extra });
  }
}

async function play(part, list) {
  for (const [i, line] of list.entries()) {
    const id = idOf(part, i);
    if (P.commands.has(id)) continue; // already in the log, from before a reload
    while (story.paused || story.held || !P.ready) await sleep(300);
    story.begun = true;
    await sleep(line[1] === "say" ? 900 : 350);
    await step(line, id, i && idOf(part, i - 1));
  }
}
export async function tell() {
  while (!P.ready || !P.apps.length) await sleep(200);
  await play("a", SCRIPT);
  story.done = true;
  changed();
  while (!appOf(APP)?.live) await sleep(500);
  await play("b", AFTER);
}
export const agentFor = standIn;
export const allStopped = () => AGENTS.every((a) => ended(a.id));
