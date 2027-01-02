// The timer is a wake-up hint. Desk owns the schedule, due time, limits and
// atomic receipt. Every attempt uses the worker's ordinary signed session.
import { P, DESK, readAs, run, changed, ended } from "./platform.js";
import { el, nameOf } from "./ui.js";
import { AGENTS, helperOf } from "./seed.js";
import { review } from "./checks.js";
import { origin } from "./origin.js";

const workers = new Set(), pending = new Map(), errors = new Map();
let lastSize = 0, busy = false;
export async function wake() {
  if (busy || !P.ready || !P.who) return;
  busy = true;
  try {
    // On reload discover worker identities, then read each queue as its agent.
    if (lastSize !== P.slots.size) {
      for (const slot of [...P.slots.values()].slice(lastSize)) {
        for (const e of slot.events) if (e.envelope.type === "desk.job_signed") workers.add(e.payload.agent);
      }
      lastSize = P.slots.size;
    }
    const now = Date.now() / 1000;
    for (const as of workers) {
      if (ended(as) || pending.get(as) > now) continue;
      pending.set(as, now + 10);
      const queue = await readAs(as, "desk.jobs");
      if (!queue) continue;
      for (const task of queue) {
        if (task.remaining < 1 || task.cancelled || task.due > now || now >= task.expires || errors.has(task.id)) continue;
        const body = { ...JSON.parse(task.args), job: task.id };
        const r = await run(DESK, task.command, body, { as, what: task.intent });
        if (!r.ok) {
          if (!["unknown", "unreachable", "not_owner", "slow_down", "stale"].includes(r.code)) errors.set(task.id, r.receipt.why);
        } else pending.set(as, 0);
        changed();
      }
    }
  } finally { busy = false; }
}

const option = ([id, name]) => el("option", { value: id }, name);
export const field = (title, input) => el("label", { className: "field" }, el("span", {}, title), input);
export const choose = (options, props) => el("select", props, options.map(option));
export const btn = (label, onclick, className = "") => el("button", { type: "button", className, onclick }, label);
export const workersFor = (action) => AGENTS.filter((a) => a.owner === P.person && a.scope.includes("view_job") && a.scope.includes(action) && !ended(a.id));

export async function delegate(agent, intent, command, args, options = {}, place = "forge") {
  const body = { agent, intent, command, args: JSON.stringify(args), runs: 1, interval: 0, delay: 0, ...options };
  const result = await review({ cell: DESK, name: "desk.delegate", body, what: "Review assignment", label: "Sign intent", place });
  if (result?.ok) { pending.delete(agent); setTimeout(wake, 700); }
  return result;
}

export function schedule() {
  const interval = choose([[0, "Once"], [60, "Every minute"], [3600, "Hourly"], [86400, "Daily"], [604800, "Weekly"]]);
  const runs = el("input", { type: "number", required: true, min: 1, max: 90, value: 1, disabled: true });
  const delay = el("input", { type: "number", required: true, min: 0, max: 10080, value: 0 });
  interval.onchange = () => { runs.disabled = !Number(interval.value); runs.value = runs.disabled ? 1 : 3; };
  return {
    fields: [field("Start in minutes", delay), field("Repeat", interval), field("Runs", runs)],
    read: () => ({ runs: Number(runs.value), interval: Number(interval.value), delay: Number(delay.value) * 60 }),
  };
}

export function messageForm() {
  const worker = choose(workersFor("post_message").map((a) => [a.id, a.name]), { required: true });
  const message = el("textarea", { required: true, maxLength: 2000, rows: 3, placeholder: "Post your weekly priorities and blockers in this thread." });
  const channel = el("select", { required: true });
  const update = () => channel.replaceChildren(...P.channels
    .filter((c) => c.kind === "open" || c.members.agents.includes(worker.value))
    .map((c) => option([c.id, c.kind === "assistant" ? c.name + " · private" : "#" + c.name])));
  worker.onchange = update;
  update();
  const timer = schedule();
  return el("form", { className: "content", onsubmit: async (e) => {
    e.preventDefault();
    if ((await delegate(worker.value, "Post a reminder to " + channel.selectedOptions[0].text, "desk.post",
      { channel: channel.value, text: message.value.trim() }, timer.read()))?.ok) message.value = "";
  } }, el("h3", {}, "Schedule a team reminder"),
  el("div", { className: "form" }, field("Agent", worker), field("Destination", channel)),
  field("Message", message), el("div", { className: "form" }, timer.fields),
  el("div", { className: "acts" }, el("button", { className: "primary" }, "Review schedule")));
}

const when = (time) => new Date(time * 1000).toLocaleString();
export function assignments() {
  return P.jobs.map((j) => {
    const done = j.cancelled ? "Cancelled" : !j.remaining ? "Complete" : Date.now() / 1000 >= j.expires ? "Expired" : null;
    const error = ended(j.agent) ? "Agent stopped" : errors.get(j.id);
    return el("article", { className: "card" },
      el("h3", {}, j.intent, " ", origin(j.id, j.owner, { what: j.intent, cell: DESK })),
      el("p", {}, nameOf(j.agent), " · ", done || error || `${j.remaining} left · Next ${when(j.due)}`),
      el("p", { className: "soft" }, j.command, j.interval ? ` every ${j.interval / 60} min` : " once", " · Expires ", when(j.expires)),
      j.last && el("small", {}, "Last result · ", j.last),
      el("details", {}, el("summary", {}, "Command details"), el("pre", {}, JSON.stringify(JSON.parse(j.args), null, 2))),
      !done && el("div", { className: "acts" },
        error && !ended(j.agent) && btn("Retry", () => { errors.delete(j.id); pending.delete(j.agent); wake(); changed(); }),
        btn("Cancel assignment", () => run(DESK, "desk.cancel_job", { job: j.id }, { what: "Cancel assignment", place: "forge" }))));
  });
}

export const jobState = () => [P.jobs, [...errors], P.jobs.map((j) => ended(j.agent) || j.expires <= Date.now() / 1000)];
