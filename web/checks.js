// What opens before something is signed off: a dry run by the node that would do it. It lists every rule that
// bears on the action, who could do it, and whether a rule could approve it with nobody deciding.
import { $, el, face, icon, money, nameOf, whois } from "./ui.js";
import { P, appOf, check, ended, run } from "./platform.js";
import { askColleague } from "./chat.js";
import { openRules } from "./graph.js";
import { helperOf } from "./seed.js";
import { publicFields } from "./public.js";
import procedures from "./procedures.json" with { type: "json" };
import { KINDS } from "./rules.js";


function assignmentDetails(body) {
  const { source, fields, blocks, ...args } = JSON.parse(body.args);
  // Display the code and record fields as the signer entered them.
  return el("details", { open: true }, el("summary", {}, body.intent),
    el("pre", {}, JSON.stringify(args, null, 2)),
    source && el("pre", {}, source),
    fields && el("pre", {}, JSON.stringify(JSON.parse(fields), null, 2)),
    blocks && el("pre", {}, JSON.parse(blocks).join("\n\n")));
}

/** The facts behind the decision, in words. */
function facts(r, ask) {
  if (r.action === "manage_chrome") {
    const sites = ask.body.sites.trim().split(/\s+/).filter(Boolean);
    return (sites.length ? `Everyone's external browsing will be limited to ${sites.join(", ")}.` : "All external sites will be blocked.") + " Chrome will restart and clear its temporary profile.";
  }
  const a = r.resource.attrs, me = whois(P.person);
  if (r.action === "delegate") {
    const b = ask.body;
    const frequency = { 60: "every minute", 3600: "hourly", 86400: "daily", 604800: "weekly" }[b.interval] ?? `every ${b.interval} seconds`;
    const start = b.delay ? `in ${b.delay / 60} min` : "now";
    const runs = b.runs === 1 ? "once" : `${frequency} for ${b.runs} runs`;
    const action = { "desk.exchange": "send the simulated request", "desk.post": "post the message", "desk.create": "add a record", "desk.make_artifact": "create an artifact",
      "desk.build": "run the build", "desk.commit": "commit the code" }[b.command];
    const build = b.project ? ` The agent will then build that commit using one compute second from ${b.project}.` : "";
    return `${nameOf(b.agent)} will ${action} ${runs}, starting ${start}.${build} Each action will be checked again when due.`;
  }
  if (r.action === "grant_access" || r.action === "promote_person") {
    const terms = r.action === "grant_access" ? "Platform engineer · $5,000 gross per month · no purchase approvals" :
      "Engineering lead · $6,000 gross per month · purchase approval limit $5,000";
    return [ask.what, terms, "HR reference " + ask.body.evidence].join(" · ");
  }
  if (r.action === "authorize_exchange" || (r.action === "exchange" && a.channel.startsWith("ops_"))) {
    const x = r.action === "exchange" ? ask.body : P.exchanges.find((x) => x.id === ask.body.exchange);
    const spec = procedures[x?.endpoint];
    if (!spec) return "Unknown operation";
    const data = JSON.parse(x.message);
    return [spec.label, data.reference, spec.left+" · "+data.units, spec.right+" · "+data.value, x.result].filter(Boolean).join(" · ");
  }
  if (r.action === "exchange" && ask.body.mailbox) {
    const b = ask.body, incoming = b.channel === "inbox";
    return [incoming ? "Unverified incoming email" : "Simulated outbound email",
      incoming ? b.endpoint+" → "+b.mailbox : b.mailbox+" → "+b.endpoint,
      b.subject, b.message].join("\n");
  }
  if (r.action === "exchange") return `Simulation only · ${a.channel} · ${a.endpoint}\n${ask.body.message}`;
  if (r.action === "release_transfer" || r.action === "file_tax") {
    const t = P.transfers.find((x) => x.id === ask.body.transfer);
    return t ? `Simulation only · ${t.reference} · ${t.rail} · ${t.beneficiary}. ${money(t.amount)}${t.withheld ? " net plus " + money(t.withheld) + " withheld" : ""}. Prepared by ${nameOf(t.owner)}. Your limit is ${money(me.approval_limit)}.` : "The original instruction is no longer available.";
  }
  if (r.action === "merge_code") return `Fast-forward main to ${ask.body.oid.slice(0, 12)} and create an app draft. Publishing requires a separate decision.`;
  if (r.action === "release_record") return ask.body.listed ? "These fields will be available for public export. Anyone with a copy can keep it." : "Future exports will omit this entry. Copies already shared cannot be recalled.";
  if (r.action === "publish_app") {
    const app = appOf(ask.body.app), m = app.draft, signs = m.kinds.flatMap((k) => k.steps ?? []).filter((s) => s.approve).length;
    return `${nameOf(app.drafted_by)} drafted version ${app.draft_version} for ${nameOf(app.owner)}. It has ${m.kinds.reduce((n, k) => n + k.fields.length, 0)} fields and ${signs === 1 ? "one step that needs approval" : signs ? `${signs} steps that need approval` : "no approvals"}. Publishing puts it on everyone's dock.`;
  }
  if (r.resource.type === "Ticket") return `${nameOf(a.reporter.__entity.id)} reported this, and it's marked ${a.severity.toLowerCase()}. The old app itself lets anyone do this.`;
  const owner = nameOf((a.owner ?? a.requested_by)?.__entity.id), said = [];
  if (!a.amount) said.push(`${owner} asked for this, and it has no cost.`);
  else if (a.spends) {
    const p = P.projects.find((p) => p.id === P.records.find((x) => x.id === r.resource.id)?.project), after = p && p.spent + a.amount * 10_000;
    said.push(`${owner} is asking for ${money(a.amount)}${p ? ` from ${p.name}, which has ${money(a.budget_left)} left` : ""}.`);
    if (p && after <= p.cap) said.push(`Approving it would take that budget to ${Math.round((after / p.cap) * 100)}% spent.`);
    else if (p) said.push("That's more than the budget has.");
  } else said.push(`${owner}'s deal is worth ${money(a.amount)}. It brings money in, so it draws on no budget.`);
  if (a.amount) said.push(me.approval_limit ? `Your limit is ${money(me.approval_limit)}.` : "You don't have an approval limit.");
  if (r.place === "abroad") said.push("You're travelling abroad.");
  return said.join(" ");
}

function rule(c, i) {
  const [mark, word] = c.forbids ? (c.met ? ["close", "Stops it"] : ["yes", "Clear"]) : c.met ? ["yes", "Allows it"] : ["none", "Doesn't apply to you"];
  return el("li", { className: c.forbids && c.met ? "stop" : mark === "yes" ? "pass" : "idle", style: { "--i": i } }, el("span", { className: "mark" }, icon(mark, 15)),
    el("div", {}, el("span", {}, c.about), el("small", {}, `${word}. ${KINDS[c.kind]} rule, `, el("button", { type: "button", className: "code", onclick: () => { $("check").close(); openRules(c.id); } }, c.id))));
}
/** Whether a rule could approve it, and if not, what would. */
function automatic(r, ask) {
  const a = r.auto;
  if (!a) return [el("p", {}, "No. There's no rule for this, so it always takes a person.")];
  if (a.allow) return [el("p", {}, `Yes. It's within what rules may approve, so nobody has to decide. ${a.owner === P.person ? "You can ask for that now." : `${nameOf(a.owner)} or their assistant can ask for it.`}`)];
  if (!r.resource.attrs.spends) return [el("p", {}, `No. Rules may only approve spending, and this ${r.resource.attrs.amount ? "brings money in" : "has no cost"}, so a person decides.`)];
  const stops = a.checks.filter((c) => c.forbids && c.met), misses = a.checks.filter((c) => !c.forbids && !c.met), total = stops.some((c) => c.id === "auto.person_total") || a.at_most;
  return [
    el("p", {}, "Not this one, so a person decides."),
    el("ul", { className: "why" }, ...[...misses, ...stops].map((c) => el("li", {}, `${c.about}.`))),
    a.at_most ? el("p", {}, `Up to ${money(a.at_most)} would go through by itself. ${total ? "Splitting it into smaller ones doesn't help, because the total for each person is counted." : ""}`) : null,
  ];
}

/** Opens the checks for a command. Resolves once the person has decided. */
export function review({ label, cell, name, body, what, place, about }) {
  const box = $("check"), helper = helperOf(P.person), as = P.person;
  const request = box.request = Symbol(), viewer = P.viewer;
  const current = () => box.open && box.request === request && viewer === P.viewer;
  const shut = el("button", { type: "button", className: "wbtn", aria: { label: "Close" }, onclick: () => box.close() }, "✕");
  const head = (small) => el("header", {}, el("div", {}, el("h2", {}, what), el("p", { className: "soft" }, small)), shut);
  box.replaceChildren(head("Asking a node what the rules say…"));
  box.onclick = (e) => { if (e.target === box) box.close(); };
  if (!box.open) box.showModal();
  const go = async (ev, command = name) => {
    ev.currentTarget.disabled = true;
    const r = await run(cell, command, body, { what, place, as });
    if (!current()) return;
    if (r.ok) { box.done?.(r); return box.close(); }
    box.querySelector(".outcome").textContent = `Refused. ${r.receipt.why}`;
    ev.target.disabled = false;
  };
  const t = performance.now();
  check(cell, name, body).then((got) => {
    if (!current()) return;
    if (!got.ok) return box.replaceChildren(head("The rules couldn't be checked."), el("p", { className: "error" }, `${got.message[0].toUpperCase()}${got.message.slice(1)}.`));
    const r = got.answer, order = (c) => (c.forbids && c.met ? 0 : c.met ? 1 : c.forbids ? 2 : 3), checks = [...r.checks].sort((a, b) => order(a) - order(b)), stops = checks.filter((c) => c.forbids && c.met);
    const could = r.could.filter((p) => !ended(p));
    box.replaceChildren(...[
      head(`Checked against ${checks.length} rules by ${got.node.name} in ${Math.round(performance.now() - t)} ms. Nothing has changed yet.`),
      el("div", { className: `verdict ${r.allow ? "good" : "bad"}` }, icon(r.allow ? "yes" : "lock", 20), el("b", {}, r.allow ? "You can do this" : stops.length ? "A rule stops you doing this" : "No rule lets you do this")),
      el("div", { className: "read" }, helper && !ended(helper) ? face(helper, "small") : face(as, "small"), el("p", {}, facts(r, { body, what }))),
      name === "desk.approve" && el("details", { open: true }, el("summary", {}, "Record under review"),
        el("pre", {}, JSON.stringify(P.records.find((x) => x.id === body.record)?.fields, null, 2))),
      name === "desk.delegate" && assignmentDetails(body),
      name === "desk.release" && body.listed === 1 && el("pre", {}, JSON.stringify(publicFields(P.records.find((x) => x.id === body.record)), null, 2)),
      el("div", { className: "halves" },
        el("section", {}, el("h3", {}, "The checks"), el("ul", { className: "checks" }, ...checks.map(rule))),
        el("section", {}, el("h3", {}, "Could it approve itself?"), ...automatic(r).filter(Boolean),
          r.auto?.allow && r.auto.owner === as && el("button", { type: "button", data: { key: "by-rule" }, onclick: (e) => go(e, "desk.auto_approve") }, icon("shield", 15), "Approve by rule") || "",
          el("h3", {}, r.allow ? "Who else could" : "Who could"),
          could.length ? el("div", { className: "acts" }, ...could.map((p) => el("button", { type: "button", data: { key: `ask-${p}` }, onclick: async () => { box.close(); await askColleague(p, about ? "Could you decide this one?" : `Could you do this one? ${what}.`, about); } }, face(p, "tiny"), `Ask ${nameOf(p).split(" ")[0]}`))) : el("p", {}, "Nobody else, as the rules stand."))),
      el("p", { className: "outcome error", aria: { role: "alert" } }),
      el("footer", {}, el("button", { type: "button", onclick: () => box.close() }, "Not now"),
        el("button", { type: "button", className: r.allow ? "primary" : "locked", data: { key: "decide" }, onclick: go }, r.allow ? label : "Try it anyway")),
    ].filter(Boolean));
    box.querySelector('[data-key="decide"]').focus({ preventScroll: true });
  });
  return new Promise((ok) => { box.done = ok; box.addEventListener("close", () => ok(null), { once: true }); });
}
