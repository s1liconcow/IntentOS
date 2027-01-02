// The old service desk: Fossil 1.27 as Ubuntu shipped it in April 2014, unchanged. Its own pages are shown as it
// makes them. Opening one asks a node, and sending a form becomes a signed command, like everything else here.
import { draw, el, face, icon, nameOf } from "./ui.js";
import { P, TICKETS, arrived, canPower, events, health, moveIn, ownerOf, page, power, run, say } from "./platform.js";
import { receiptOf, sheet } from "./parts.js";
import { focusWindow, openWindow } from "./os.js";
import { origin } from "./origin.js";
import { openRules } from "./graph.js";
import { review } from "./checks.js";
import { helperOf } from "./seed.js";

const HOME = "/rptview?rn=1", PLACE = "tickets";
const WHAT = { "tickets.file": "File a ticket", "tickets.change": "Change a ticket", "tickets.close": "Close a ticket" };
let sends; // which command each of the app's forms becomes, from the node's catalog
async function catalog() {
  if (sends) return sends;
  const { json } = await ownerOf(TICKETS).request("GET", "/v1/catalog", {});
  return (sends = json.find((c) => c.cell === TICKETS).commands.filter((c) => c.sends));
}
/** The command that a filled-in form stands for. Null if the app has a form that nobody listed. */
function commandFor(all, path, fields) {
  const fits = all.filter((c) => c.sends.path === path && Object.entries(c.sends.form).every(([k, t]) => t.startsWith("$") || t === (fields[k] ?? "")));
  const fixed = (c) => Object.values(c.sends.form).filter((t) => !t.startsWith("$")).length;
  const c = fits.sort((a, b) => fixed(b) - fixed(a))[0];
  return c && { name: c.name, body: Object.fromEntries(Object.entries(c.sends.form).filter(([, t]) => t.startsWith("$")).map(([k, t]) => [t.slice(1), t === "$ticket" ? `tkt_${fields[k]}` : fields[k] ?? ""])) };
}
const ticketAt = (path) => { const id = /^\/tkt(?:view|edit)(?:\/|\?name=)([0-9a-f]{6,})$/.exec(path)?.[1]; return id && P.tickets.find((t) => t.id.startsWith(`tkt_${id}`)); };
const kb = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);

export const openTickets = () => openWindow(PLACE, { title: "Service desk", glyph: "ticket", accent: "#a8a294", space: "platform", wide: 2 }, (w) => {
  let at = HOME, past = [], shown = null, asked = 0, style = null, note = null;
  // No script of the app's ever runs: the frame doesn't allow any, and nothing in it can load from anywhere.
  const frame = el("iframe", { title: "The service desk's own page", sandbox: "allow-same-origin allow-forms" });
  const bar = el("div", { className: "address" }), above = el("div", { className: "said", aria: { role: "status" } }), side = el("aside", {}), cover = el("div", { className: "cover" });
  const again = () => w.update();

  async function go(path, { back = false, keep = false } = {}) {
    const ask = ++asked, viewer = P.viewer;
    if (!keep) note = null;
    bar.dataset.busy = 1;
    const t = performance.now(), r = await page(path);
    if (ask !== asked) return;
    delete bar.dataset.busy;
    if (r.ok && r.answer.status === 302 && r.answer.location) return go(r.answer.location, { back, keep });
    if (!r.ok) {
      note = { bad: true, text: r.code === "not_found" ? "The platform doesn't let that page out. Only the pages on its list can be opened." : `Refused. ${r.message[0].toUpperCase()}${r.message.slice(1)}.` };
      if (!shown || shown.viewer !== viewer) { shown = null; frame.srcdoc = ""; }
      return again();
    }
    if (!back && shown && at !== path) past.push(at);
    at = path;
    style ??= (await page("/style.css")).answer?.text ?? null;
    if (ask !== asked) return;
    shown = { viewer, ms: Math.round(performance.now() - t), node: r.node.name };
    frame.srcdoc = dress(r.answer);
    again();
  }
  /** The app's page, without its scripts, and with its stylesheet inside. */
  function dress({ text, type }) {
    const doc = new DOMParser().parseFromString(type.startsWith("text/html") ? text : "<pre></pre>", "text/html");
    if (!type.startsWith("text/html")) doc.querySelector("pre").textContent = text ?? "";
    frame._base = doc.querySelector("base")?.getAttribute("href") ?? `http://desk${at}`;
    doc.querySelectorAll("script, link, base, meta, iframe, object, embed").forEach((n) => n.remove());
    const csp = doc.createElement("meta"), css = doc.createElement("style");
    csp.httpEquiv = "Content-Security-Policy";
    csp.content = "default-src 'none'; style-src 'unsafe-inline'; form-action 'none'";
    css.textContent = style ?? "";
    doc.head.prepend(csp, css);
    return `<!doctype html>${doc.documentElement.outerHTML}`;
  }
  const local = (href) => { const u = new URL(href, frame._base); return u.host === "desk" ? u.pathname + u.search : null; };
  frame.onload = () => {
    const doc = frame.contentDocument;
    if (!doc) return;
    doc.addEventListener("pointerdown", () => focusWindow(PLACE));
    doc.addEventListener("click", (e) => {
      const a = e.target.closest("a[href]");
      if (!a) return;
      e.preventDefault();
      const path = local(a.getAttribute("href"));
      if (path) go(path);
    });
    doc.addEventListener("submit", (e) => {
      e.preventDefault();
      const fields = Object.fromEntries(new FormData(e.target));
      if (e.submitter?.name) fields[e.submitter.name] = e.submitter.value;
      send(local(e.target.getAttribute("action") ?? at), fields, e.submitter);
    });
  };

  async function send(path, fields, button) {
    const viewer = P.viewer;
    const c = commandFor(await catalog(), path, fields);
    if (viewer !== P.viewer) return;
    if (!c) { note = { bad: true, text: "That form isn't one the platform passes on, so the app never saw it." }; return again(); }
    if (button) button.disabled = true;
    await submit(c, c.name === "tickets.file" ? `File "${c.body.title}"` : WHAT[c.name]);
    if (button?.isConnected) button.disabled = false;
  }
  async function submit({ name, body }, what, as = P.person) {
    const viewer = P.viewer;
    note = null;
    const r = await run(TICKETS, name, body, { what, place: PLACE, as });
    if (viewer === P.viewer) settle(r, { name, body, what });
  }
  function settle(r, ask) {
    const o = r.outcome;
    if (!r.ok) note = { bad: true, text: r.receipt.why, ask: r.code === "denied" && ask };
    else if (o?.state === "done") { note = { text: `The app did it. ${kb(o.disk.bytes)} of its disk went to storage before you heard.` }; return go(o.page, { keep: true }); }
    else note = { bad: true, text: o?.state === "unknown" ? `The power went while the app was working on this, so nobody knows if it happened. It won't be sent again by itself. Look first.` : `The app didn't accept it: ${o?.why ?? "no reason given"}.` };
    again();
  }
  w.tools.append(el("button", { type: "button", className: "wbtn text", onclick: inside }, "Look inside"));
  const state = () => ownerOf(TICKETS)?.cell(TICKETS).app;
  const waiting = () => (P.moving.failed ? `The old server didn't load: ${P.moving.failed}` : !P.ready ? health() : !arrived() ? P.moving.text ?? "Fetching the old server" : !ownerOf(TICKETS) ? "A node is taking over" : "Plugging in its disk and starting it");
  let begun = false;
  moveIn();
  const body = el("div", { className: "body legacy" }, el("div", { className: "old" }, bar, above, el("div", { className: "glass" }, frame, cover)), side);
  w.clearView = () => {
    asked++;
    begun = false;
    at = HOME;
    past = [];
    shown = note = null;
    frame.srcdoc = "";
    cover.hidden = false;
    for (const box of [above, bar, side]) { box._key = null; box.replaceChildren(); }
  };
  return { body, update() {
    receiptOf(w);
    const up = state() === "running" || state() === "busy";
    if (up && !begun) { begun = true; go(at); }
    draw(bar, [past.length, at, up], () => [
      el("button", { type: "button", className: "wbtn", disabled: !past.length, data: { key: "back" }, aria: { label: "Back" }, onclick: () => go(past.pop(), { back: true }) }, icon("back", 16)),
      el("span", { className: "url" }, `http://desk${at}`)]);
    draw(above, [note, shown?.viewer], () => note && el("p", { className: note.bad ? "error" : "" }, icon(note.bad ? "lock" : "yes", 15), el("span", {}, note.text, " ",
      note.ask && el("button", { type: "button", className: "code", data: { key: "why" }, onclick: async () => { const r = await review({ label: WHAT[note.ask.name], cell: TICKETS, place: PLACE, ...note.ask }); if (r) settle(r, note.ask); } }, "See every rule that was checked"))));
    cover.hidden = !!shown;
    draw(cover, [!!shown, waiting(), P.moving.got, P.moving.failed], () => !shown && [!P.moving.failed && el("progress", arrived() || !P.moving.total ? {} : { max: 1, value: P.moving.got / P.moving.total }), el("p", {}, waiting()), P.moving.failed && el("button", { type: "button", onclick: () => { moveIn(); again(); } }, "Try again")]);
    const t = ticketAt(at), owner = ownerOf(TICKETS), log = shown ? events().filter((e) => e.cell === TICKETS && e.actor && !/imported$/.test(e.type)).slice(0, 6) : [], helper = helperOf(P.person);
    const rules = P.rules.filter((r) => r.id.startsWith("ticket.") || r.id === "agent.ticket");
    draw(side, [t, owner?.id, up, P.nodes.map((n) => n.state), log.map((e) => e.id ?? `${e.slot}${e.type}`), rules.length, P.disk, P.volume, P.person, P.hits, shown], () => [
      el("p", {}, "This is Fossil 1.27 from April 2014. Nobody has changed it, and by itself it would let anyone here close any ticket."),
      el("section", {}, el("h3", {}, "Identity"), el("p", { className: "who" }, face(P.person, "tiny"), `${nameOf(P.person)} signs each request. The app is told "${P.person.replace("person_", "")}", and never sees a password.`),
        t && el("p", {}, origin(t.id, t.made_by, { what: t.attrs.title ?? "this ticket" }), ` The platform has this as ${nameOf(t.by)}'s ticket${t.made_by !== t.by ? `, filed by ${nameOf(t.made_by)}` : ""}.`)),
      el("section", {}, el("h3", {}, "Policy"), el("details", {}, el("summary", {}, `${rules.length} rules cover it, and it knows none of them`), el("ul", {}, ...rules.map((r) => el("li", {}, el("button", { type: "button", className: `code ${r.forbids ? "no" : ""}`, title: r.id, onclick: () => openRules(r.id) }, r.about), P.hits[r.id] ? ` Refused ${P.hits[r.id]}.` : "")))),
        helper && el("button", { type: "button", data: { key: "agent" }, disabled: !up, onclick: () => submit({ name: "tickets.file", body: { title: "Door to the 52nd floor terrace sticks", type: "Building", severity: "Minor", details: `Sent by ${nameOf(helper)}, as a command. It never saw the form.` } }, `${nameOf(helper)} files a ticket`, helper) }, icon("spark", 14), `Have ${nameOf(helper)} file one`)),
      el("section", {}, el("h3", {}, "Ledger"), log.length ? el("ol", {}, ...log.map((e) => el("li", {}, el("details", {}, el("summary", {}, say(e), el("small", {}, `Slot ${e.slot}${e.for && e.for !== e.actor && e.type === "legacy.sent" ? `, for ${nameOf(e.for)}` : ""}`)), el("pre", {}, JSON.stringify({ type: e.type, actor: e.actor, for: e.for, command: e.command, payload: e.payload }, null, 1))))))
        : el("p", { className: "soft" }, "Each change is written here before the app hears of it, and again once it's done.")),
      el("section", {}, el("h3", {}, "Storage"), el("p", {}, P.disk ? `Its disk is a ${Math.round(P.disk.bytes / 1e6)} MB block device on s3-append-proxy: ${P.volume.objects} objects, ${kb(P.volume.bytes)} in all.` : "Its disk will be a block device made of objects."),
        el("p", {}, owner ? `It's running on ${owner.name}. Cut the power and the other node picks up the same disk.` : "No node has it just now."),
        el("div", { className: "acts" }, owner && el("button", { type: "button", data: { key: "cut" }, disabled: !canPower(), onclick: () => owner.cutPower() }, `Cut ${owner.name}'s power`), ...P.nodes.filter((n) => n.state === "off" && canPower()).map((n) => el("button", { type: "button", data: { key: `on-${n.id}` }, onclick: () => power(n) }, `Start ${n.name}`)))),
    ]);
  } };
});

async function inside() {
  const text = await fetch(new URL("./tickets.toml", import.meta.url)).then((r) => r.text());
  sheet("Inside the service desk", [
    el("p", { className: "soft" }, "This is everything anyone had to write to bring the old program in: how to run it, which of its pages may be shown, and which of its forms are commands. Its pages are made with its disk read-only, so a change can only come from a command."),
    el("p", { className: "soft" }, "It runs once for each request, as a user who owns nothing but the disk, with no network and no view of the node's files. The libraries beside it are from 2014 too."),
    el("pre", {}, text),
    el("p", { className: "soft" }, el("a", { href: "https://fossil-scm.org" }, "Fossil"), " is under the 2-clause BSD license. Its disk is ", el("a", { href: "https://github.com/s1liconcow/s3-append-proxy" }, "s3-append-proxy"), "'s block device."),
  ]);
}
