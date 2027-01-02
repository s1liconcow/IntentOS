// The windows that aren't generated apps: orders, the app store, the numbers, the engine room, the welcome.
import { btn, choose } from "./jobs.js";
import { cents, clock, draw, el, face, icon, money, nameOf, whois } from "./ui.js";
import { BOOKS, CELLS, DESK, ORG, P, TICKETS, canPower, changed, eraseAll, events, health, power, run, say } from "./platform.js";
import { commandButton, inspect, receiptOf, sheet } from "./parts.js";
import { openApp } from "./thin.js";
import { openWorld } from "./world.js";
import { openTickets } from "./legacy.js";
import { closeWindow, openWindow } from "./os.js";
import { COMPANY } from "./seed.js";
import { REQUESTS, chanOf, helperOf, publishButton, showChat } from "./chat.js";
import { origin } from "./origin.js";
import { openResources } from "./resources.js";
import { openRules } from "./graph.js";
import { openArtifact } from "./artifacts.js";
import { SPACES, openBuilding, spaceOf, visit } from "./spaces.js";

// ---------- purchase orders: the one app here with its own component, for the ledger

function orderActions(o) {
  const action = (label, command, extra = {}) => commandButton({ label, may: o.may[command], cell: BOOKS, name: command,
    body: { po: o.id, ...extra }, what: label + " · " + o.vendor + ", " + money(o.amount), place: "orders", key: command + o.id, about: o.id });
  function collect(invoice) {
    const ref = el("input", { required: true, maxLength: 80 });
    const total = el("input", { required: true, inputMode: "decimal" });
    const error = el("p", { className: "error" });
    sheet(o.vendor, [el("p", {}, o.purpose + " · " + money(o.amount)), el("form", { className: "form", onsubmit: async (e) => {
      e.preventDefault();
      const amount = cents(total.value);
      if (invoice && !amount) { error.textContent = "Enter the invoice total."; return; }
      const args = invoice ? { invoice: ref.value, amount } : { reason: ref.value };
      const command = invoice ? "books.match_invoice" : "books.decline_po";
      const result = await run(BOOKS, command, { po: o.id, ...args }, { what: invoice ? "Match invoice" : "Decline order", place: "orders" });
      if (result.ok) document.getElementById("sheet").close();
      else error.textContent = result.receipt.why;
    } }, el("label", { className: "field" }, invoice ? "Invoice reference" : "Reason", ref),
    invoice && el("label", { className: "field" }, "Invoice total, USD", total),
    el("button", { className: "primary" }, invoice ? "Match and release commitment" : "Confirm decline"), error)]);
  }
  return el("div", { className: "acts" },
    o.status === "Matched" && P.bank && btn("Pay vendor", () => openWorld("bank", { po: o.id })),
    o.status === "Requested" && [action("Approve", "books.approve_po"),
      o.may["books.approve_po"].allow && btn("Decline", () => collect(false)),
      o.may["books.withdraw_po"].allow && action("Withdraw", "books.withdraw_po")],
    o.status === "Approved" && o.may["books.receive_po"].allow && action("Confirm delivery", "books.receive_po"),
    o.status === "Received" && o.may["books.match_invoice"].allow && btn("Match invoice", () => collect(true)));
}

export function openOrders(fill) {
  const w = openWindow("orders", { title: "Purchase orders", glyph: "receipt", accent: "#d3a94f", wide: 1, space: "finance" }, (w) => {
    const field = (id, label, more) => el("label", { className: "field" }, el("span", {}, label), el("input", { id: `po-${id}`, required: true, maxLength: 120, ...more }));
    const error = el("p", { className: "error", aria: { role: "alert" } });
    const get = (id) => form.querySelector(`#po-${id}`);
    const form = el("form", { className: "form", onsubmit: async (e) => {
      e.preventDefault();
      const amount = cents(get("amount").value);
      error.textContent = amount ? "" : "Type an amount such as 4,800.00.";
      if (!amount) return;
      const body = { vendor: get("vendor").value.trim(), purpose: get("purpose").value.trim(), cost_center: whois(P.person).cost_center, currency: "USD", amount };
      const r = await run(BOOKS, "books.request_po", body, { what: `${body.vendor}, ${money(amount)}`, place: "orders" });
      if (r.ok) for (const f of ["vendor", "purpose", "amount"]) get(f).value = "";
    } }, field("vendor", "Vendor"), field("purpose", "What it's for"), field("amount", "Amount, USD", { inputMode: "decimal", placeholder: "0.00" }), el("div", { className: "send" }, el("button", { className: "primary" }, "Request order"), error));
    const list = el("div", { className: "content" }), book = el("div", {});
    let viewer = P.person;
    const search = el("input", { type: "search", placeholder: "Vendor, invoice, requester or purpose",
      aria: { label: "Search orders" }, oninput: () => w.update() });
    const status = choose([["", "All statuses"], ...["Requested", "Approved", "Received", "Matched", "Withdrawn", "Declined"].map((s) => [s, s])],
      { aria: { label: "Order status" }, onchange: () => w.update() });
    const filters = el("div", { className: "search" }, search, status);
    w.fill = (v) => { for (const [k, x] of Object.entries(v)) get(k).value = k === "amount" ? (x / 100).toFixed(2) : k === "purpose" ? `Starter kit for ${x}` : x; get("vendor").focus(); };
    w.tools.append(btn("Bank feed", () => openWorld("bank"), "wbtn text"));
    w.tools.append(el("button", { type: "button", className: "wbtn text", onclick: insideOrders }, "Look inside"));
    return { body: el("div", { className: "body thin" }, form, filters, list, book), update() {
      receiptOf(w);
      if (viewer !== P.person) {
        viewer = P.person;
        form.reset();
        error.textContent = search.value = status.value = "";
      }
      const needle = search.value.trim().toLowerCase();
      const orders = P.orders.filter((o) => (!status.value || o.status === status.value) &&
        [o.vendor, o.purpose, o.invoice, nameOf(o.requested_by)].join(" ").toLowerCase().includes(needle));
      const waiting = [...P.pending.values()].filter((p) => p.place === "orders");
      draw(list, [orders, waiting, P.person, P.orders.length], () => [
        ...waiting.map((p) => el("p", { className: "waiting", aria: { role: "status" } }, el("b", {}, p.what), ` ${p.why}`)),
        !P.orders.length && !waiting.length && el("p", { className: "empty" }, P.ready ? `${nameOf(P.person)} can't see any orders yet. Request one above, then act as someone else to approve it.` : health()),
        !!P.orders.length && !orders.length && el("p", { className: "empty" }, "No matching orders."),
        el("ul", { className: "orders" }, ...orders.map((o) => el("li", {},
          el("div", {}, el("b", {}, o.vendor), el("span", { className: "soft" }, ` ${o.purpose}`), el("p", { className: "by" }, origin(o.id, o.requested_by, { what: o.vendor }), face(o.requested_by, "tiny"), nameOf(o.requested_by), o.approved_by && `, approved by ${nameOf(o.approved_by)}`), el("small", {}, [o.status, o.reason, o.invoice].filter(Boolean).join(" · "))),
          el("strong", { className: "sum" }, money(o.amount)),
          orderActions(o)))),
      ]);
      draw(book, [P.ledger, P.person], () => P.ledger?.postings.length > 0 && [
        el("h3", {}, "Ledger · commitments and cash"),
        el("div", { className: "scroll" }, el("table", {}, el("thead", {}, el("tr", {}, el("th", {}, "Account"), el("th", { className: "num" }, "Amount"))),
          el("tbody", {}, ...P.ledger.postings.map((p) => el("tr", {}, el("td", {}, `${p.account} ${p.name}`), el("td", { className: "num" }, money(p.amount))))))),
      ]);
    } };
  });
  if (fill) w.fill(fill);
  return w;
}
async function insideOrders() {
  const text = await fetch(new URL("./app.toml", import.meta.url)).then((r) => r.text());
  sheet("Inside Purchase orders", [el("p", { className: "soft" }, "This app posts to a ledger, so it has a small Rust component of its own as well as a manifest. The component runs in a sandbox with no clock, files or network, and it makes no permission decisions."), el("pre", {}, text)]);
}

// ---------- the app store

export const openShop = () => openWindow("shop", { title: "App store", glyph: "store", accent: "#c98ad0" }, (w) => {
  const box = el("div", { className: "body shop" });
  return { body: box, update() {
    receiptOf(w);
    const waiting = P.apps.filter((a) => a.live_version !== a.draft_version), live = P.apps.filter((a) => a.live);
    draw(box, [P.apps, P.ready, P.ready || health(), P.person], () => {
      if (!P.apps.length) return el("p", { className: "empty" }, health());
      const tile = (m, from, line, ...buttons) => el("article", { className: "tile", style: { "--app": m.accent } }, el("span", { className: "glyph big" }, icon(m.icon, 26)), el("div", {}, el("h4", {}, m.name), el("p", {}, m.tagline), el("p", { className: "soft" }, from, " ", line)), el("div", { className: "acts" }, ...buttons));
      const look = (a, draft) => el("button", { type: "button", className: "quiet", data: { key: `look-${a.id}${draft}` }, onclick: () => inspect(a.id, draft) }, "Look inside");
      return [
        waiting.length > 0 && el("h3", {}, "Ready to publish"),
        waiting.length > 0 && el("p", { className: "soft" }, "Agents drafted these. A person has to publish them, and it can't be the person who asked."),
        el("div", { className: "tiles" }, ...waiting.map((a) => tile(a.draft, origin(a.id, a.drafted_by, { what: a.draft.name }), `Draft ${a.draft_version}, by ${nameOf(a.drafted_by)} for ${nameOf(a.owner)}`,
          publishButton(a, "shop"),
          el("button", { type: "button", data: { key: `prev-${a.id}` }, onclick: () => openApp(a.id, true) }, "Preview"), look(a, true)))),
        ...SPACES.map((s) => [el("h3", { className: "storey" }, el("b", {}, String(s.floor)), ` ${s.name}`), el("div", { className: "tiles" },
          s.id === "finance" && tile({ name: "Purchase orders", tagline: "Ask, approve, and post the commitment", icon: "receipt", accent: "#d3a94f" }, null, "Built by the finance team, with a ledger behind it", el("button", { type: "button", className: "primary", data: { key: "open-po" }, onclick: () => openOrders() }, "Open")),
          s.id === "platform" && tile({ name: "Service desk", tagline: "A program from 2014, unchanged, behind the same rules", icon: "ticket", accent: "#a8a294" }, null, "Moved in from an old server, disk and all", el("button", { type: "button", className: "primary", data: { key: "open-tickets" }, onclick: () => openTickets() }, "Open")),
          ...live.filter((a) => spaceOf(a.live) === s.id).map((a) => tile(a.live, origin(a.id, a.drafted_by, { what: a.live.name }), `Version ${a.live_version}, published by ${nameOf(a.published_by)}`, el("button", { type: "button", className: "primary", data: { key: `open-${a.id}` }, onclick: () => openApp(a.id) }, "Open"), look(a, false))))]),
        el("p", { className: "soft" }, "Want something that isn't here? Ask for it in ", el("button", { type: "button", className: "code", onclick: () => showChat(REQUESTS) }, "#app-requests"), "."),
      ];
    });
  } };
});

// ---------- the engine room

export const openEngine = () => openWindow("engine", { title: "Engine room", glyph: "engine", accent: "#9aa7b5", wide: 1 }, (w) => {
  const nodes = el("div", { className: "machines" }), log = el("ol", { className: "log" }), chain = el("p", { id: "chain", className: "soft" });
  const flip = (label, key) => el("label", { className: "switch" }, el("input", { type: "checkbox", id: `fault-${key}`, onchange: (e) => { P.store.faults[key] = e.target.checked; changed(); } }), label);
  let shown = 14;
  const more = el("button", { type: "button", className: "quiet", onclick: () => { shown += 40; w.update(); } }, "Show older");
  const erase = el("button", { type: "button", className: "quiet", onclick: () => { if (erase.dataset.sure) return eraseAll(); erase.dataset.sure = 1; erase.textContent = "Click again to erase everything"; } }, "Start the demo again");
  return { body: el("div", { className: "body engine" },
    el("p", { className: "soft" }, "Every window runs on these two machines. Each is a Linux kernel in this tab, running the same Rust program. Break one and keep working."), nodes,
    el("div", { className: "faults" }, flip("Take storage offline", "offline"), flip("Lose the reply to the next write", "loseReply")),
    el("h3", {}, "The log"), chain, log, more, erase),
  update() {
    receiptOf(w);
    draw(nodes, [canPower(), P.nodes.map((n) => [n.state, n.failed, CELLS.map((c) => { const x = n.cell(c); return x && [x.owning, x.fresh, x.slot, x.copy?.slot, x.copy?.digest]; })])], () => P.nodes.map((n) => {
      const other = P.nodes.find((o) => o !== n), name = { [ORG]: "Identity and rules", [BOOKS]: "Ledger", [DESK]: "Apps and chat", [TICKETS]: "Service desk" };
      const button = (key, label, go) => el("button", { type: "button", disabled: !canPower(), data: { key: `${n.id}-${key}` }, onclick: go }, label);
      const same = CELLS.map((c) => [n.cell(c)?.copy, other.cell(c)?.copy]).filter(([a, b]) => a?.digest && b?.digest && a.slot === b.slot);
      return el("section", { className: `node ${n.state}`, id: n.id, aria: { label: n.name } }, el("h4", {}, n.name, el("span", {}, { off: "Off", booting: "Booting", running: "Running", frozen: "Frozen" }[n.state])),
        el("dl", {}, ...CELLS.map((c) => { const x = n.cell(c); return el("div", {}, el("dt", {}, name[c]), el("dd", {}, x ? `${x.owning ? (x.fresh ? "Owner" : "Lease lapsed") : "Standby"}, slot ${x.slot}` : "Nothing")); })),
        el("p", { className: "soft" }, n.state === "off" ? n.failed ?? "Its memory and disk are gone. It rebuilds everything from the log." : n.state === "frozen" ? "Stopped mid-thought, and it doesn't know it." : same.length ? (same.every(([a, b]) => a.digest === b.digest) ? `Tables match ${other.name}` : `Tables DIFFER from ${other.name}`) : "Catching up"),
        el("div", { className: "acts" }, n.state === "off" ? button("power", "Start", () => power(n)) : button("power", "Cut power", () => n.cutPower()), n.state === "running" && button("freeze", "Freeze", () => n.freeze()), n.state === "frozen" && button("freeze", "Thaw", () => n.thaw())));
    }));
    w.body.querySelector("#fault-loseReply").checked = !!P.store?.faults.loseReply;
    const slots = [...P.slots.values()];
    chain.textContent = !slots.length ? "Empty" : P.problems.length ? `The log is broken: ${P.problems[0]}` : `This page checked all ${slots.length} log slots itself, straight from storage, and the chain is intact.`;
    const visible = new Set([P.prompts, P.records, P.jobs, P.tickets, P.exchanges, P.transfers, P.messages, P.artifacts, P.orders, P.projects, P.forge, P.apps, P.channels].flat().map((r) => r.id));
    const all = events().filter((e) => e.actor !== "service_setup" && (e.cell === ORG || visible.has(e.object)));
    more.hidden = all.length <= shown;
    draw(log, [P.person, all.map((e) => e.id), shown], () => all.slice(0, shown).map((e) => el("li", {}, el("details", {}, el("summary", {}, face(e.actor, "tiny"), el("span", {}, say(e), el("small", {}, `${clock(e.at * 1000)}, ${e.cell} slot ${e.slot}${e.for ? `, for ${nameOf(e.for)}` : ""}`))), el("pre", {}, JSON.stringify({ ...e, at: undefined }, null, 1))))));
  } };
});

// ---------- the welcome

export const openWelcome = () => openWindow("welcome", { title: "Welcome to the 52nd floor", glyph: "view", accent: "#e8925a" }, (w) => {
  const state = el("div", { className: "boot", aria: { role: "status" } });
  const go = (label, note, f) => el("li", {}, el("button", { type: "button", onclick: f }, el("b", {}, label), el("span", {}, note)));
  const assistant = el("li");
  w.foot.append(el("span", {}, "People, companies and history here are made up."));
  return { body: el("div", { className: "body welcome" },
    el("h3", {}, "Your company's software, written by agents and held to one set of rules"),
    el("p", {}, `This is ${COMPANY}, seen from the top. Each department has a floor with apps of its own, and the lift is on the left. Nearly every app is a page of description that an agent wrote. Identity, data, policy and the engines that check the work sit underneath, and no app can go round them.`), state,
    el("ul", { className: "tries" },
      go("Put the departments to work", "Nine cases across five floors. Hand them to the agents, then sign off what holds up.", () => { closeWindow("welcome"); openBuilding(); }),
      go("Go down to Engineering", "Hunt a bug through 22 builds, then let the fixed one out a step at a time.", () => { closeWindow("welcome"); visit("platform"); }),
      go("Watch an app being made", "Nadia needs one. The agents are drafting it in a thread, and you can change it.", () => { closeWindow("welcome"); openShop(); showChat(REQUESTS, P.messages.some((m) => m.id === "msg_storya00") ? "msg_storya00" : null); }),
      assistant,
      go("Sign off a deal", "See every rule that bears on it first. Then act as Lena and try the same.", () => { closeWindow("welcome"); openApp("app_crm"); }),
      go("Follow the money", "One dollar budget for each project, and what approvals, tokens, memory, compute and storage took from it.", () => { closeWindow("welcome"); openResources(); }),
      go("Run something old", "A help desk program from 2014 that has never heard of any of this, held to the same rules.", () => { closeWindow("welcome"); openTickets(); }),
      go("Write something together", "A document, a deck, a sheet and a dashboard that agents suggest changes to.", () => { closeWindow("welcome"); openArtifact("art_onboarding"); })),
    el("button", { type: "button", className: "quiet again", onclick: () => document.getElementById("tour-again").click() }, "Take the tour"),
    el("details", {}, el("summary", {}, "What's real and what's staged"),
      el("p", {}, "Real: the departments' engines, which are Rust programs that search builds, match a bank statement, fit a calendar or play a forecast hundreds of times, and say what's still wrong. An agent's moves are judged by those, not by a script. Also two Linux kernels running the Rust nodes, SQLite, the Cedar rules, signed requests for every person and agent, the thin apps, the artifacts, and the hash-chained log. The nodes enforce the private channels, budgets, rates, places and approval by rule, and every history comes from the log. The service desk is Fossil 1.27 exactly as Ubuntu shipped it in April 2014, and its disk is a block device whose every write is an object in storage."),
      el("p", {}, "Staged: no AI model is called. Colleagues and the agents in the chat follow a script, and a department's agent follows a short method that reads what the engine found and picks what to try next. Its cases are invented, including the traffic in Release watch, and nothing is sent, paid or deployed. An agent's token use is a made-up number charged to a real budget. The day-by-day charts are invented, and budgets don't start again each month. Storage is this browser. Picking a person stands in for signing in, and picking a place stands in for knowing where they are."),
      el("p", {}, "The kernel is ", el("a", { href: "https://github.com/pithings/unkernel" }, "unkernel"), " (MIT and GPL-2.0), a build of Linux for WebAssembly."))),
  update() {
    const helper = helperOf(P.person);
    assistant.hidden = !helper;
    draw(assistant, helper ?? "none", () => helper && go("Ask your assistant", `${nameOf(helper)} knows what's waiting for you.`,
      () => { closeWindow("welcome"); showChat(chanOf(helper)); }).firstElementChild);
    draw(state, [P.ready, health(), P.boot.got], () => P.ready ? el("p", {}, el("span", { className: "dot good" }), ` ${health()}. Two nodes are serving this desk.`) : P.failed ? el("p", { className: "error" }, P.failed) : [el("progress", { max: 1, value: P.boot.total ? P.boot.got / P.boot.total : 0 }), el("p", {}, health())]);
  } };
});
