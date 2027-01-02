// Two real node processes against the page's own object store and client code, without a browser.
//   node tests/cluster.mjs [scenario ...]
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { work } from "./work.mjs";
import { access, directory, mailchat, mailhistory, organization } from "./workspace.mjs";
import { Client, newId, newSession, sign } from "../web/client.js";
import { MemoryObjects, ObjectStore } from "../web/store.js";
import { KITS } from "../web/manifests.js";
import { CASES } from "../web/cases.js";
import { nextMove } from "../web/crew.js";
import { serveS3 } from "../web/s3-http.js";
import { ACCOUNTS, AGENTS, GROUPS, PEOPLE, desk } from "../web/seed.js";
import { checkChain, readSlot } from "../web/slot.js";
import { zstdDecompressSync } from "node:zlib";

const root = new URL("..", import.meta.url).pathname;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ORDER = { vendor: "Hetzner", purpose: "Build machines", cost_center: "platform", currency: "USD", amount: 480_000 };

const kit = (cost = 320_000) => ({ app: "app_kits", kind: "kit", cost_center: "platform", amount: cost,
  fields: JSON.stringify({ who: "Jonas Weil", laptop: "Workstation, 16-inch", supplier: "Copperline IT", cost }) });

async function until(what, check, ms = 40_000) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    const v = await check();
    if (v) return { v, ms: Date.now() - t };
    await sleep(100);
  }
  throw new Error(`gave up waiting: ${what}`);
}

/** The kernel keeps a dead node's mounts until someone lets go of them. */
function letGo(dir) {
  for (const line of readFileSync("/proc/mounts", "utf8").split("\n").reverse()) {
    const at = line.split(" ")[1];
    if (at?.startsWith(`${dir}/`)) spawnSync("umount", ["-l", at]);
  }
}

const TICKETS = "legacy/tickets", ENGINES = Object.keys(CASES);
async function cluster(name) {
  const legacy = name.startsWith("legacy");
  const dir = mkdtempSync(`${tmpdir()}/${name}-`);
  const objects = new MemoryObjects(), store = new ObjectStore(objects);
  const s3 = createServer((c) => {
    const feed = serveS3("stack", (r) => store.handle(r), { write: (b) => c.write(b), drop: () => c.destroy() });
    c.on("data", feed).on("error", () => {});
  });
  await new Promise((r) => s3.listen(0, "127.0.0.1", r));
  const who = Object.fromEntries(await Promise.all([...PEOPLE, ...AGENTS].map(async (p) => [p.id.split("_")[1], await newSession(p.id)])));
  who.graceAway = await newSession("person_grace", "abroad");
  who.samAway = await newSession("person_sam", "abroad");
  const sessions = Object.values(who).map(({ person, session, public_key, place }) => ({ person, session, public_key, place }));
  writeFileSync(`${dir}/enroll.json`, JSON.stringify({ people: PEOPLE, agents: AGENTS, groups: GROUPS, sessions, accounts: ACCOUNTS, desk: desk() }));
  const nodes = {};
  const boot = async (id) => {
    const port = await new Promise((r) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
    const child = spawn(`${root}target/debug/noded`, ["--node", id, "--store", `http://127.0.0.1:${s3.address().port}`, "--data", `${dir}/${id}-${port}`,
      "--listen", `127.0.0.1:${port}`, "--enroll", `${dir}/enroll.json`, "--app", `${root}dist/native`, "--legacy", legacy ? `${root}dist/native/legacy` : `${dir}/none`]);
    child.stdout.on("data", (d) => process.env.VERBOSE && process.stdout.write(`[${name} ${id}] ${d}`));
    child.stderr.on("data", (d) => process.stdout.write(`[${name} ${id}] ${d}`));
    nodes[id] = {
      id,
      async request(method, path, headers, body) {
        const r = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers, body, signal: AbortSignal.timeout(4000) });
        return { status: r.status, json: await r.json() };
      },
      status: () => nodes[id].request("GET", "/status", {}).then((r) => r.json, () => null),
    };
    Object.defineProperty(nodes[id], "child", { value: child }); // hidden, to keep failures readable
  };
  const owner = async (cell) => {
    for (const n of Object.values(nodes)) {
      const c = (await n.status())?.cells.find((c) => c.cell === cell);
      if (c?.owning && c.fresh) return n;
    }
  };
  const client = new Client(() => Object.values(nodes));
  const log = async (cell) => {
    const found = (await objects.list()).filter((o) => o.key.includes(`/${cell}/log/`));
    return Promise.all(found.map((o) => readSlot(o, zstdDecompressSync)));
  };
  const agree = () => until("both copies agree", async () => {
    const [a, b] = await Promise.all(Object.values(nodes).map((n) => n.status()));
    return a && b && a.cells.every((c, i) => c.copy && c.copy.digest === b.cells[i].copy?.digest && c.copy.slot === b.cells[i].copy.slot);
  });
  await boot("node_a");
  await until("node_a owns every cell", async () => (await owner("org")) && (await owner("books/us")) && (await owner("desk/us")));
  await until("the books to open", async () => (await nodes.node_a.status()).cells.every((c) => c.slot >= 2 || (c.cell === TICKETS && !legacy)));
  await boot("node_b");
  // Everyone's session has to reach the log first.
  await until("sessions", async () => (await client.query(who.sam, "org", "org.people")).ok);
  const running = () => until("the old service desk to start", async () => (await owner(TICKETS))?.id && (await (await owner(TICKETS)).status())?.cells.find((c) => c.cell === TICKETS).app === "running");
  if (legacy) await running();
  return {
    dir, running,
    page: (p, target) => client.page(who[p], TICKETS, target),
    ticket: (p, extra, opts) => client.command(who[p], TICKETS, "tickets.file", { title: "Kettle on 51 trips the lights", type: "Building", severity: "Minor", details: "Every time.", ...extra }, opts),
    act: (p, name, ticket, extra, opts) => client.command(who[p], TICKETS, `tickets.${name}`, { ticket, severity: "Minor", remark: "", ...extra }, opts),
    objects, store, who, nodes, client, owner, log, boot, agree,
    order: (p, extra, opts) => client.command(who[p], "books/us", "books.request_po", { ...ORDER, ...extra }, opts),
    approve: (p, po, opts) => client.command(who[p], "books/us", "books.approve_po", { po }, opts),
    orders: (p, opts) => client.query(who[p], "books/us", "books.orders", opts),
    async stop() {
      // What must hold after every scenario: one unbroken chain per cell, and no command twice.
      for (const cell of ["org", "books/us", "desk/us", TICKETS]) {
        const slots = await log(cell);
        assert.deepEqual(checkChain(slots), []);
        const ids = slots.flatMap((s) => s.events.map((e) => e.envelope.id));
        assert.equal(new Set(ids).size, ids.length);
      }
      for (const n of Object.values(nodes)) n.child.kill("SIGKILL");
      s3.close();
      if (legacy) letGo(dir);
      rmSync(dir, { recursive: true });
    },
  };
}

const scenarios = {
  ...work,
  access, directory, mailchat, mailhistory, organization,

  // An unmodified program from 2014, with its disk in object storage. Needs root, for its mounts.
  async legacy(c) {
    const items = JSON.parse(readFileSync(`${root}apps/tickets/data/items.json`, "utf8"));
    const robot = items.find((i) => i.attrs.severity === "Critical").item, vpn = items.find((i) => i.attrs.title.startsWith("VPN")).item;
    const shown = async (p, target) => { const r = await c.page(p, target); assert.ok(r.ok, JSON.stringify(r)); return r.answer; };
    const list = await shown("ada", "/rptview?rn=1");
    assert.match(list.text, /Backup tape robot has stopped/);
    assert.match(list.text, /Signed in as ada/);
    assert.match((await shown("sam", `/tktview/${robot.slice(4)}`)).text, /dropped a tape on Tuesday/);
    // Nothing gets in but the pages on the list, and an item's page can't be made to show another item.
    for (const t of ["/setup", "/login", "/xfer", "/rptsql?rn=1", "/tktview", "/tktview?name=nosuch", `/tktview?name=${vpn.slice(4)}&name=${robot.slice(4)}`, `/tktview/${vpn.slice(4)}?name=${robot.slice(4)}`, "/../etc/passwd"])
      assert.equal((await c.page("sam", t)).code, "not_found", t);
    // A form sent as a page can't change anything: the disk is read-only.
    const before = (await c.log(TICKETS)).length;
    await c.page("sam", "/tktnew?title=Sneaky&type=Laptop&severity=Minor&icomment=x&submit=Submit&csrf=");
    assert.doesNotMatch((await shown("sam", "/rptview?rn=2")).text, /Sneaky/);
    assert.equal((await c.log(TICKETS)).length, before);

    const made = await c.ticket("ada");
    assert.ok(made.ok, JSON.stringify(made));
    assert.equal(made.outcome.state, "done");
    assert.ok(made.outcome.disk.bytes > 0);
    const ticket = made.outcome.item;
    assert.match((await shown("grace", made.outcome.page)).text, /Kettle on 51 trips the lights/);
    // The same command again: the same ticket, and the app isn't asked twice.
    const again = await c.ticket("ada", {}, { id: made.id });
    assert.equal(again.outcome.item, ticket);
    assert.equal((await shown("ada", "/rptview?rn=1")).text.match(/Kettle on 51/g).length, 1);
    assert.equal((await c.ticket("ada", { type: "Yacht" })).code, "invalid");

    // The app would let anyone do any of this.
    const no = async (r, rule) => { r = await r; assert.equal(r.code, "denied", JSON.stringify(r)); assert.deepEqual(r.detail.because, rule ? [rule] : []); };
    await no(c.act("grace", "change", ticket, { status: "In_progress" }));
    await no(c.act("ada", "close", ticket));
    await no(c.act("sam", "close", robot, { severity: "Critical" }), "ticket.not_your_own");
    await no(c.act("sam", "change", robot, { status: "Open", severity: "Minor" }), "ticket.not_your_own");
    assert.ok((await c.act("ada", "change", ticket, { status: "Open", severity: "Important", remark: "And the lift." })).ok);
    assert.ok((await c.act("sam", "close", ticket, { remark: "New kettle." })).ok);
    assert.ok((await c.act("victoria", "close", robot, { severity: "Critical", remark: "Replaced." })).ok);
    assert.match((await shown("ada", `/tktview/${robot.slice(4)}`)).text, /Closed/);
    // An assistant can file one for its person, and the ledger names both. The app only ever sees "agents".
    const filed = await c.ticket("pip", { title: "Ada's badge has expired" });
    assert.ok(filed.ok, JSON.stringify(filed));
    await no(c.act("pip", "close", filed.outcome.item));
    const events = (await c.log(TICKETS)).flatMap((s) => s.events);
    const sent = events.find((e) => e.envelope.command === filed.id);
    assert.deepEqual([sent.envelope.type, sent.envelope.actor, sent.envelope.for], ["legacy.sent", "agent_pip", "person_ada"]);
    // Whoever leaves loses this app too, though it still has an account for them.
    assert.ok((await c.client.command(c.who.sam, "org", "org.end_person", { person: "person_lena" })).ok);
    await until("the old app is closed to Lena", async () => (await c.page("lena", "/rptview?rn=1")).code === "unauthenticated", 8000);
    // Nobody but the node says how a request ended.
    assert.notEqual((await c.client.command(c.who.sam, TICKETS, "legacy.finish", {})).ok, true);
  },

  async legacy_takeover(c) {
    const made = await c.ticket("ada");
    assert.ok(made.ok, JSON.stringify(made));
    const old = await c.owner(TICKETS), other = Object.values(c.nodes).find((n) => n !== old);
    // The power goes the moment a request is in the ledger, before the app's answer is.
    const seen = (await c.log(TICKETS)).length, id = `cmd_${newId()}`;
    const waiting = c.ticket("grace", { title: "Cut off" }, { id });
    await until("the request to reach the ledger", async () => (await c.log(TICKETS)).length > seen, 5000);
    old.child.kill("SIGKILL");
    const cut = await waiting;
    assert.ok(cut.ok, JSON.stringify(cut));
    assert.equal(cut.outcome.state, "unknown");
    await c.running();
    assert.equal((await c.owner(TICKETS)).id, other.id);
    // What was saved is there, once. What was cut off is there at most once, and the ledger says to look.
    const list = (await c.page("ada", "/rptview?rn=1")).answer.text;
    assert.equal(list.match(/Kettle on 51/g).length, 1);
    assert.ok((list.match(/Cut off/g) ?? []).length <= 1);
    assert.ok((await c.ticket("grace", { title: "After the cut" })).ok);
    await c.boot(old.id);
    await c.agree();
  },

  async legacy_frozen(c) {
    const old = await c.owner(TICKETS), other = Object.values(c.nodes).find((n) => n !== old);
    old.child.kill("SIGSTOP");
    await until("the other node runs the app", async () => (await other.status())?.cells.find((x) => x.cell === TICKETS).app === "running");
    const made = await c.ticket("ada");
    assert.ok(made.ok, JSON.stringify(made));
    old.child.kill("SIGCONT");
    // It wakes up holding a disk it no longer owns. It must neither show nor change anything.
    const only = new Client(() => [old]);
    for (let i = 0; i < 10; i++) {
      assert.notEqual((await only.page(c.who.ada, TICKETS, "/rptview?rn=1")).ok, true);
      await sleep(200);
    }
    assert.match((await c.page("ada", made.outcome.page)).answer.text, /Kettle on 51/);
    assert.ok((await c.act("ada", "change", made.outcome.item, { status: "Open", remark: "Still here." })).ok);
  },

  async legacy_storage(c) {
    // While storage is away nothing is saved, and nothing says it was.
    c.store.faults.offline = true;
    const waiting = c.ticket("ada", {}, { patience: 60_000 });
    assert.equal(await Promise.race([waiting.then(() => "answered"), sleep(3000)]), undefined);
    c.store.faults.offline = false;
    const made = await waiting;
    assert.ok(made.ok, JSON.stringify(made));
    // A lost reply is asked about again, and the ticket is still there only once.
    c.store.faults.loseReply = true;
    const second = await c.ticket("ada", { title: "Lost reply" });
    assert.ok(second.ok, JSON.stringify(second));
    const list = (await until("the list", async () => (await c.page("ada", "/rptview?rn=1")).answer)).v.text;
    assert.equal(list.match(/Lost reply/g).length, 1);
  },

  async chrome(c) {
    const read = async (atLeast) => (await c.client.query(c.who.ada, "org", "org.chrome", { atLeast })).answer;
    const set = (who, sites, version = 1) => c.client.command(c.who[who], "org", "org.set_chrome", { version, sites });
    const original = await read(0);
    assert.equal(original.version, 1);
    assert.ok(original.sites.includes("example.org"));
    assert.equal((await set("victoria", "example.com")).code, "denied");
    assert.deepEqual((await set("samAway", "")).detail.because, ["chrome.office"]);
    for (const bad of ["*", "*.example.org", "example.org:80", "a..org", "a@b.org", "127.0.0.1", "example.org/path", "a.org; script-src *"]) {
      assert.equal((await set("sam", bad)).code, "invalid", bad);
    }
    assert.deepEqual(await read(0), original);
    const updated = await set("sam", " Docs.Example.org\n\ndocs.example.org ");
    assert.ok(updated.ok, JSON.stringify(updated));
    assert.deepEqual(await read(updated.slot), { version: 2, sites: ["docs.example.org"] });
    assert.equal((await set("sam", "stale.example.org")).code, "rejected");
    const closed = await set("sam", "", 2);
    assert.ok(closed.ok);
    assert.deepEqual(await read(closed.slot), { version: 3, sites: [] });
    await c.agree();
  },

  async structure(c) {
    const read = async () => (await c.client.query(c.who.sam, "org", "org.organization")).answer;
    let org = await read();
    const edit = (change, as = "victoria", version = org.version) =>
      c.client.command(c.who[as], "org", "org.edit", { version, change: JSON.stringify(change) });
    const doEdit = async (change) => {
      const r = await edit(change);
      assert.ok(r.ok, JSON.stringify(r));
      org = await read();
      return `ou_${r.id.slice(4)}`;
    };
    const add = { op: "add", parent: "ou_eng", name: "Search" };
    assert.equal((await edit(add, "ada")).code, "denied");
    const unit = await doEdit(add);
    assert.equal((await edit(add)).code, "invalid");
    assert.equal((await edit({ op: "move", unit: "ou_eng", parent: unit, name: "Engineering" })).code, "invalid");
    assert.equal((await edit({ op: "remove", unit: "ou_halden" })).code, "invalid");
    assert.equal((await edit(add, "sam", 1)).code, "rejected");
    await doEdit({ op: "assign", person: "person_ada", unit });
    await doEdit({ op: "restrict", unit: "ou_eng", blocked: ["request_po", "post_message"] });
    assert.deepEqual((await c.order("ada")).detail.because, ["org.restricted"]);
    const say = (who) => c.client.command(c.who[who], "desk/us", "desk.post", { channel: "chan_everyone", text: "test" });
    assert.deepEqual((await say("pip")).detail.because, ["org.restricted"]);
    const move = { op: "move", unit, parent: "ou_halden", name: "Product" };
    assert.equal((await edit({ ...move, before: unit })).code, "invalid");
    await doEdit({ ...move, before: "ou_exec" });
    assert.equal(org.units[org.units.findIndex(u=>u.id==="ou_exec")-1].id,unit);
    assert.ok((await c.order("ada")).ok);
    const child = await doEdit({ op: "add", parent: unit, name: "Design" });
    await doEdit({ op: "remove", unit });
    assert.equal(org.members.person_ada, "ou_halden");
    assert.equal(org.units.find((u) => u.id === child).parent, "ou_halden");
    const scope = { op: "scope", agent: "agent_warden03", actions: ["view_channel"] };
    assert.equal((await edit({ ...scope, actions: ["approve_po"] })).code, "invalid");
    await doEdit(scope);
    const people = (await c.client.query(c.who.sam, "org", "org.people")).answer;
    assert.deepEqual(people.find((a) => a.id === scope.agent).scope, scope.actions);
    assert.deepEqual((await say("warden03")).detail.because, ["agent.scope"]);
    await doEdit({ ...scope, actions: ["view_channel", "post_message"] });
    assert.ok((await say("warden03")).ok);
    const orders = async (as) => (await c.client.query(c.who[as], "books/us", "books.orders")).answer.map((r) => r.id);
    assert.ok((await orders("ada")).length);
    assert.deepEqual(await orders("pip"), await orders("ada"));
    await doEdit({ op: "scope", agent: "agent_pip", actions: ["view_channel"] });
    assert.deepEqual(await orders("pip"), []);
    await c.agree();
  },
  async calendars(c) {
    const run = (who, name, body) => c.client.command(c.who[who], "desk/us", "desk." + name, body);
    const list = async (who) => {
      const result = await c.client.query(c.who[who], "desk/us", "desk.calendars");
      assert.ok(result.ok, JSON.stringify(result));
      return result.answer;
    };
    // Reading an assistant chat does not grant access to personal calendars.
    assert.deepEqual(await list("juno"), []);
    assert.deepEqual(await list("warden03"), []);
    const created = await run("mei", "add_calendar", { channel: "chan_finance", name: "Close" });
    assert.ok(created.ok, JSON.stringify(created));
    const calendar = "cal_" + created.id.slice(4);
    const find = async (who) => (await list(who)).find((x) => x.id === calendar);
    assert.ok(!await find("ada"));
    const event = { calendar, base: 0, title: "Review", start: Date.now(), end: Date.now() + 3600000, video: 1 };
    assert.equal((await run("ada", "schedule", event)).code, "not_found");
    assert.equal((await run("mei", "schedule", { ...event, title: "  " })).code, "invalid");
    assert.equal((await run("mei", "schedule", { ...event, end: event.start })).code, "invalid");
    assert.ok((await run("mei", "schedule", event)).ok);
    const [item] = (await find("victoria")).meetings;
    assert.ok(item.room.startsWith("call_"));
    const edit = { ...event, meeting: item.id, base: 1, title: "Update" };
    assert.equal((await run("victoria", "schedule", edit)).code, "denied");
    assert.ok((await run("mei", "schedule", edit)).ok);
    assert.equal((await find("mei")).meetings[0].room, item.room);
    assert.equal((await run("mei", "schedule", edit)).code, "rejected");
    assert.equal((await run("mei", "remove_calendar", { calendar })).code, "rejected");
    assert.ok((await run("mei", "cancel_meeting", { calendar, meeting: item.id, base: 2 })).ok);
    assert.ok((await run("mei", "remove_calendar", { calendar })).ok);
    assert.ok(!await find("mei"));
    assert.equal((await run("lena", "start_call", { channel: "chan_finance" })).code, "not_found");
    assert.equal((await run("mei", "post", { channel: "chan_finance", text: "Join", about: item.room })).code, "invalid");
    assert.ok((await run("mei", "start_call", { channel: "chan_finance" })).ok);
    await c.agree();
  },
  async approvals(c) {
    const made = await c.order("ada");
    assert.ok(made.ok, JSON.stringify(made));
    const po = `po_${made.id.slice(4)}`;
    // The same command again gives the first answer and writes nothing.
    const again = await c.order("ada", {}, { id: made.id });
    assert.deepEqual([again.slot, again.events], [made.slot, made.events]);
    const stolen = await c.order("grace", {}, { id: made.id });
    assert.equal(stolen.code, "invalid");

    const own = await c.approve("ada", po);
    assert.deepEqual([own.code, own.detail.because, own.detail.could.sort()], ["denied", ["po.no_self_approval"], ["person_grace", "person_ravi", "person_victoria"]]);
    assert.equal((await c.approve("mei", po)).code, "denied"); // she can see it, but it isn't hers to approve
    assert.equal((await c.approve("sam", po)).code, "not_found"); // he can't even see it (POL-4)
    assert.equal((await c.order("mei")).code, "denied"); // not her cost center
    const big = await c.order("ada", { amount: 1_000_001 });
    assert.deepEqual((await c.approve("grace", `po_${big.id.slice(4)}`)).detail.could.sort(), ["person_ravi", "person_victoria"]);
    for (const bad of [{ amount: -5 }, { amount: 1.5 }, { amount: "5" }, { extra: 1 }, { vendor: " " }]) {
      assert.equal((await c.order("ada", bad)).code, "invalid", JSON.stringify(bad));
    }
    assert.equal((await c.order("ada", { currency: "EUR" })).code, "rejected");
    assert.equal((await c.client.command(c.who.ada, "books/us", "books.open_entity", {})).code, "denied");
    assert.equal((await c.client.command(c.who.ada, "org", "org.start_session", {})).code, "invalid");

    const ok = await c.approve("grace", po);
    assert.ok(ok.ok, JSON.stringify(ok));
    assert.equal((await c.approve("ravi", po)).code, "rejected");
    const ledger = await c.client.query(c.who.mei, "books/us", "books.ledger", { atLeast: ok.slot });
    assert.deepEqual(ledger.answer.postings.map((p) => [p.account, p.amount, p.source_event]), [["9100", 480000, ok.events[0]], ["9900", -480000, ok.events[0]]]);
    assert.equal((await c.client.query(c.who.ada, "books/us", "books.ledger")).code, "denied");
    assert.equal((await c.orders("sam")).answer.length, 0);
    const rows = (await c.orders("grace")).answer;
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.find((r) => r.id !== po).may["books.approve_po"], { allow: false, because: [] });

    // The standby answers too, once it has caught up.
    const { v } = await until("node_b catches up", async () => {
      const r = await c.orders("ada", { node: c.nodes.node_b, atLeast: ok.slot });
      return r.ok && r;
    });
    assert.equal(v.fresh, false);
    assert.equal(v.answer.find((r) => r.id === po).approved_by, "person_grace");
    await c.agree();

    // Tampering, replay and a missing signature.
    const n = c.nodes.node_a, path = "/v1/cells/books/us/commands", id = `cmd_${newId()}`;
    const text = JSON.stringify({ name: "books.request_po", body: ORDER });
    const good = await sign(c.who.ada, "POST", path, text, id);
    assert.equal((await n.request("POST", path, good, text.replace("480000", "480001"))).status, 401);
    assert.equal((await n.request("POST", path, { ...good, "stack-command-id": "cmd_x" }, text)).status, 401);
    assert.equal((await n.request("GET", "/v1/cells/books/us/queries/books.orders", {})).status, 401);
    assert.equal((await n.request("GET", "/v1/catalog", {})).json.length, 4);

    // Ending someone's access takes effect at once on this node, and soon on the other.
    const open = await c.order("ada");
    assert.ok((await c.client.command(c.who.sam, "org", "org.end_person", { person: "person_grace" })).ok);
    assert.equal((await c.approve("grace", `po_${open.id.slice(4)}`)).code, "unauthenticated");
    const { ms } = await until("node_b hears", async () => (await c.orders("grace", { node: c.nodes.node_b })).code === "unauthenticated");
    assert.ok(ms < 5000);
    return `access ended on the other node after ${ms} ms`;
  },

  async apps(c) {
    const run = (p, name, body) => c.client.command(c.who[p], "desk/us", name, body);
    const rows = async (p, name) => (await c.client.query(c.who[p], "desk/us", name)).answer;
    const draft = (p, app, manifest) => run(p, "desk.draft_app", { app, manifest: JSON.stringify(manifest) });

    // An agent drafts, and its events name the person it acts for (AG-5). It can't publish.
    const made = await draft("forge07", "app_kits", KITS);
    assert.ok(made.ok, JSON.stringify(made));
    const publish = (p, version = 1) => run(p, "desk.publish_app", { app: "app_kits", version });
    assert.deepEqual((await publish("forge07")).detail.because, ["agent.never_publishes"]);
    const own = await publish("nadia");
    assert.deepEqual([own.detail.because, own.detail.could.sort()], [["app.no_self_publish"], ["person_sam", "person_victoria"]]);
    assert.equal((await publish("ada")).code, "denied");
    assert.equal((await run("ada", "desk.create", kit())).code, "rejected"); // not published yet
    assert.equal((await publish("sam", 2)).code, "rejected"); // not the version there is
    assert.ok((await publish("sam")).ok);

    // A manifest can't carry a rule, or drop the approval that money needs.
    for (const change of [(m) => { m.policies = ["permit(principal, action, resource);"]; }, (m) => { m.kinds[0].steps = []; }]) {
      const m = structuredClone(KITS);
      change(m);
      assert.equal((await draft("probe21", "app_kits", m)).code, "rejected");
    }
    // A delegation limits an agent even where its policies would allow it.
    assert.deepEqual((await draft("scribe12", "app_kits", KITS)).detail.because, ["agent.scope"]);
    assert.equal((await draft("forge07", "app_rooms", KITS)).code, "rejected"); // made for someone else

    // The new app has the same rules as the rest from its first minute.
    const big = await run("ada", "desk.create", kit(1_240_000));
    assert.ok(big.ok, JSON.stringify(big));
    const record = `rec_${big.id.slice(4)}`, to = (stage) => ({ record, stage });
    assert.equal((await run("ada", "desk.create", { ...kit(500), amount: 1 })).code, "rejected"); // says one amount, keeps another
    assert.equal((await run("ada", "desk.move", to("Approved"))).code, "rejected");
    assert.deepEqual((await run("ada", "desk.approve", to("Approved"))).detail.because, ["record.no_self_approval"]);
    assert.deepEqual((await run("grace", "desk.approve", to("Approved"))).detail.could.sort(), ["person_ravi", "person_victoria"]);
    assert.equal((await run("lena", "desk.approve", to("Approved"))).code, "not_found");
    const offered = (await rows("ravi", "desk.records")).find((r) => r.id === record);
    assert.equal(offered.may["desk.approve"].allow, true);
    assert.equal(offered.resource, undefined);
    assert.ok((await run("ravi", "desk.approve", to("Approved"))).ok);
    assert.ok((await run("ada", "desk.move", to("Ordered"))).ok);

    // Each person sees their own part of the same records.
    const sees = async (p, app) => (await rows(p, "desk.records")).filter((r) => r.app === app).length;
    assert.deepEqual([await sees("nadia", "app_hr"), await sees("ada", "app_hr"), await sees("tomas", "app_crm"), await sees("ada", "app_crm")], [12, 1, 7, 0]);

    // Stopping an agent stops only that agent. When its person leaves, they all stop.
    const say = (p, text) => run(p, "desk.post", { channel: "chan_everyone", text });
    assert.ok((await say("atlas", "hello")).ok);
    const last = (await rows("ada", "desk.chat")).at(-1);
    assert.deepEqual([last.author, last.for, last.text], ["agent_atlas", "team_people", "hello"]);
    const org = (p, name, body) => c.client.command(c.who[p], "org", name, body);
    assert.equal((await org("ada", "org.end_agent", { agent: "agent_forge07" })).code, "denied");
    assert.ok((await org("nadia", "org.end_agent", { agent: "agent_forge07" })).ok);
    assert.equal((await say("forge07", "still here")).code, "unauthenticated");
    assert.ok((await say("atlas", "one down")).ok);
    assert.ok((await org("sam", "org.end_person", { person: "person_nadia" })).ok);
    assert.equal((await say("atlas", "and now")).code, "unauthenticated");
    const drafted = (await c.log("desk/us")).flatMap((s) => s.events).find((e) => e.envelope.type === "desk.app_drafted");
    assert.deepEqual([drafted.envelope.actor, drafted.envelope.for], ["agent_forge07", "person_nadia"]);
    const t = Date.now();
    for (let i = 0; i < 10; i++) await rows("victoria", "desk.records");
    await c.agree();
    return `a list of ${(await rows("victoria", "desk.records")).length} records takes ${Math.round((Date.now() - t) / 10)} ms (debug build)`;
  },

  /** Each department's agent clears its case with the same method the page uses. Then someone else signs it off. */
  async cases(c) {
    const run = (p, name, body) => c.client.command(c.who[p], "desk/us", name, body);
    const rows = async (p, name) => (await c.client.query(c.who[p], "desk/us", name)).answer;
    await until("every case to be worked out", async () => (await rows("victoria", "desk.cases"))?.length === ENGINES.length);
    const of = async (p, engine) => (await rows(p, "desk.cases")).find((w) => w.engine === engine);
    const work = (p, w, input, note = "Trying something", base = w.version) => run(p, "desk.work", { record: w.id, base, input: JSON.stringify(input), note });
    const stage = { hunt: "Merged", release: "Live", planner: "Invited", pay: "Agreed", copy: "Cleared", mix: "Funded", matching: "Closed", cash: "Agreed", quote: "Sent" };
    const plan = [["hunt", "tracer09", "ada", "grace"], ["release", "tracer09", "ada", "grace"], ["planner", "planner15", "nadia", "victoria"], ["pay", "planner15", "nadia", "victoria"], ["copy", "quill22", "theo", "imogen"],
      ["mix", "quill22", "theo", "imogen"], ["matching", "ledger04", "mei", "victoria"], ["cash", "ledger04", "mei", "victoria"], ["quote", "broker18", "lena", "tomas"]];
    const took = [];
    for (const [engine, agent, owner, boss] of plan) {
      let w = await of(owner, engine), memo = {};
      const sign = (p) => run(p, "desk.approve", { record: w.id, stage: stage[engine] });
      assert.ok(w.findings > 0 && w.may["desk.work"].allow);
      assert.deepEqual((await sign(boss)).detail.because, ["work.checked"]); // the check still finds something
      for (let n = 0; w.findings; n++) {
        const m = nextMove(engine, JSON.parse(w.input), JSON.parse(w.output), memo, { repaired: true }), t = performance.now();
        assert.ok(m.input && n < 20, `${engine}: ${m.stop}`);
        const r = await work(agent, w, m.input, m.note);
        assert.ok(r.ok, `${engine}: ${r.message}`);
        took.push(performance.now() - t);
        await sleep(180); // under its own limit
        w = await of(owner, engine);
      }
      assert.equal(w.steps[0].actor, `agent_${agent}`);
      assert.deepEqual((await sign(owner)).detail.because.sort(), ["record.no_self_approval", "work.second_look"]);
      assert.equal((await sign(agent)).code, "denied");
      if (engine === "mix") {
        const left = async () => { const m = (await rows("imogen", "desk.projects")).find((p) => p.id === "proj_campaigns"); return Math.round((m.cap - m.spent) / 10_000); }, was = await left();
        assert.ok((await sign(boss)).ok);
        assert.equal(was - await left(), 6_000_000);
      } else if (engine === "copy") {
        // Imogen edits it herself, so she can't be the one who clears it until Theo's agent has looked again.
        assert.ok((await work("imogen", w, { ...JSON.parse(w.input), text: "Planner gets a first schedule live in 12 days." })).ok);
        assert.deepEqual((await sign("imogen")).detail.because, ["work.second_look"]);
        w = await of(owner, engine);
        assert.ok((await work(agent, w, JSON.parse(w.input), "Checked it again")).ok);
        assert.ok((await sign("imogen")).ok);
      } else assert.ok((await sign(boss)).ok);
      assert.equal((await work(owner, await of(owner, engine), JSON.parse(w.input))).code, "rejected"); // it can't change now
    }
    // The amount is the engine's, whatever it was before.
    const quote = await of("lena", "quote"), deal = (await rows("lena", "desk.records")).find((r) => r.id === quote.id);
    assert.equal(deal.amount, JSON.parse(quote.output).price * 100);
    assert.equal(JSON.parse(deal.fields).value, deal.amount);

    // A new case: nothing to sign off until it's been worked on, and then only its own levers move.
    const made = await run("ada", "desk.create", { app: "app_hunt", kind: "bug", cost_center: "platform", amount: 0, fields: JSON.stringify({ what: "Another", severity: "Minor" }) }), id = `rec_${made.id.slice(4)}`;
    assert.match((await run("grace", "desk.approve", { record: id, stage: "Merged" })).message, /nobody has worked on this/);
    assert.ok((await work("ada", { id }, CASES.hunt, "Starting it", 0)).ok);
    const w = (await rows("grace", "desk.cases")).find((x) => x.id === id);
    assert.match((await work("ada", w, { ...CASES.hunt, tests: CASES.hunt.tests.slice(1) })).message, /part of the evidence/);
    assert.match((await work("ada", w, CASES.hunt, "Late", 9)).message, /someone changed this/);
    assert.ok((await work("grace", w, { ...CASES.hunt, at: 11 })).ok); // the same cost center
    assert.equal((await work("lena", w, CASES.hunt)).code, "not_found");
    assert.equal((await work("quill22", w, CASES.hunt)).code, "not_found");
    assert.equal((await rows("lena", "desk.cases")).length, 1); // she sees her own, and nobody's pay
    await c.agree();
    took.sort((a, b) => a - b);
    return `${took.length} moves, ${Math.round(took[took.length >> 1])} ms each at the median and ${Math.round(took.at(-1))} ms at most (debug build)`;
  },

  /** Channels, threads, budgets, rates, places, approval by rule, dry runs, history and artifacts. */
  async desk(c) {
    const run = (p, name, body) => c.client.command(c.who[p], "desk/us", name, body);
    const rows = async (p, name) => (await c.client.query(c.who[p], "desk/us", name)).answer;
    const check = async (p, name, body, cell = "desk/us") => (await c.client.check(c.who[p], cell, name, body)).answer;
    const names = async (p) => (await rows(p, "desk.channels")).map((ch) => ch.id);
    const post = (p, channel, text, more) => run(p, "desk.post", { channel, text, ...more });

    // A private channel is private from everyone, the chief executive and IT included.
    assert.ok((await names("victoria")).includes("chan_finance") && (await names("mei")).includes("chan_finance"));
    assert.deepEqual(await names("lena"), ["chan_dmlena_tomas", "chan_dot", "chan_everyone", "chan_requests", "chan_sales"]);
    assert.ok(!(await names("victoria")).includes("chan_dot") && !(await names("sam")).includes("chan_dmlena_tomas"));
    assert.ok((await rows("lena", "desk.chat")).every((m) => ["chan_dmlena_tomas", "chan_dot", "chan_everyone", "chan_requests", "chan_sales"].includes(m.channel)));
    assert.equal((await post("sam", "chan_dot", "hello?")).code, "not_found");
    assert.ok((await post("dot", "chan_dot", "Only Lena sees this")).ok);
    assert.equal((await post("dot", "chan_sales", "Dot isn't in here")).code, "not_found");
    assert.equal((await post("forge07", "chan_finance", "x")).code, "not_found");

    // Replies go to the first message of a thread, in its own channel.
    const root = await post("nadia", "chan_requests", "Could we have an app?"), id = `msg_${root.id.slice(4)}`;
    const reply = await post("atlas", "chan_requests", "Yes", { thread: id });
    assert.ok(reply.ok, JSON.stringify(reply));
    assert.equal((await rows("ada", "desk.chat")).at(-1).thread, id);
    assert.equal((await post("ada", "chan_requests", "x", { thread: `msg_${reply.id.slice(4)}` })).code, "rejected");
    assert.equal((await post("ada", "chan_everyone", "x", { thread: id })).code, "rejected");
    assert.ok((await run("sam", "desk.open_dm", { person: "person_victoria" })).ok);
    assert.equal((await run("victoria", "desk.open_dm", { person: "person_sam" })).code, "rejected");
    assert.ok((await names("victoria")).includes("chan_dmsam_victoria") && !(await names("mei")).includes("chan_dmsam_victoria"));

    // Budgets: one for each project, in dollars. Work of any kind and approvals draw on the same one, and only some people can change it.
    const use = (p, project, amount, resource = "tokens") => run(p, "desk.use", { project, resource, amount });
    const project = async (p, id) => (await rows(p, "desk.projects")).find((x) => x.id === id);
    const before = await project("mei", "proj_kits");
    assert.equal(before.spent, Object.values(before.meters).reduce((n, m) => n + m.cost, 0));
    for (const [kind, n, each] of [["tokens", 1_000, 3], ["memory", 7, 5], ["compute", 11, 14], ["storage", 13, 22]]) {
      const was = await project("mei", "proj_kits");
      assert.ok((await use("forge07", "proj_kits", n, kind)).ok);
      const now = await project("mei", "proj_kits");
      assert.deepEqual([now.spent - was.spent, now.meters[kind].used - was.meters[kind].used, now.meters[kind].cost - was.meters[kind].cost], [n * each, n, n * each]);
    }
    await sleep(1100);
    assert.equal((await use("forge07", "proj_search", 1)).code, "not_found");
    assert.deepEqual((await use("forge07", "proj_kits", 1, "approved")).detail.because, ["budget.work"]); // no price, so no budget is enough
    assert.equal((await rows("wren", "desk.projects")).length, (await rows("victoria", "desk.projects")).length); // an assistant sees what its person sees
    assert.deepEqual((await rows("lena", "desk.projects")).map((p) => p.id), ["proj_deals", "proj_quotes", "proj_sales"]);
    const cap = (p, project, amount) => run(p, "desk.set_cap", { project, amount });
    assert.equal((await cap("nadia", "proj_kits", 1)).code, "denied");
    assert.deepEqual((await cap("mei", "proj_finance", 1)).detail.because, ["budget.not_your_own"]);
    // With 30 millionths of a dollar left, ten tokens fit. After that, nothing does, whatever kind it is.
    assert.ok((await cap("mei", "proj_kits", (await project("mei", "proj_kits")).spent + 30)).ok);
    assert.deepEqual((await use("forge07", "proj_kits", 11)).detail.because, ["budget.work"]);
    assert.ok((await use("forge07", "proj_kits", 10)).ok);
    for (const kind of ["tokens", "memory", "compute", "storage"]) assert.deepEqual((await use("atlas", "proj_kits", 1, kind)).detail.because, ["budget.work"]);
    assert.ok((await use("scribe12", "proj_people", 1)).ok); // and nobody else's project stops
    assert.ok((await cap("mei", "proj_kits", before.cap)).ok);
    await sleep(1100);

    // Too many at once: the rest of the burst is refused.
    const burst = await Promise.all(Array.from({ length: 10 }, () => use("probe21", "proj_kits", 1)));
    assert.equal(burst.filter((r) => r.ok).length, 4);
    assert.deepEqual(burst.find((r) => !r.ok).detail.because, ["agent.rate"]);
    await sleep(1100);

    // Approval by rule: small amounts only, up to a total, and never for something that isn't spending.
    assert.ok((await run("forge07", "desk.draft_app", { app: "app_kits", manifest: JSON.stringify(KITS) })).ok);
    assert.ok((await run("sam", "desk.publish_app", { app: "app_kits", version: 1 })).ok);
    const ask = async (cost) => `rec_${(await run("ada", "desk.create", kit(cost))).id.slice(4)}`;
    const auto = (p, record) => run(p, "desk.auto_approve", { record, stage: "Approved" });
    const big = await ask(1_240_000), dry = await check("ravi", "desk.approve", { record: big, stage: "Approved" });
    assert.deepEqual([dry.allow, dry.because, dry.auto.allow, dry.auto.at_most, dry.auto.owner], [true, ["record.approve"], false, 150_000, "person_ada"]);
    assert.ok(dry.checks.find((x) => x.id === "budget.approve" && x.forbids && !x.met));
    assert.deepEqual((await auto("pip", big)).detail.because, ["auto.person_total"]);
    const was = await project("mei", "proj_kits");
    const small = await Promise.all([1, 2, 3, 4].map(() => ask(150_000)));
    assert.equal((await auto("lena", small[0])).code, "not_found");
    assert.equal((await auto("wren", small[0])).code, "denied"); // she sees it because Victoria does, but it isn't Victoria's
    for (const r of small.slice(0, 3)) assert.ok((await auto("pip", r)).ok);
    assert.deepEqual((await auto("pip", small[3])).detail.because, ["auto.person_total"]);
    assert.equal((await project("mei", "proj_kits")).spent, was.spent + 450_000 * 10_000);
    const kept = (await rows("ada", "desk.records")).find((r) => r.id === small[0]);
    assert.deepEqual([kept.approved_by, kept.made_by, kept.stage], ["policy", "person_ada", "Approved"]);
    assert.ok((await cap("victoria", "proj_kits", was.spent + 460_000 * 10_000)).ok);
    assert.deepEqual((await run("ravi", "desk.approve", { record: big, stage: "Approved" })).detail.because, ["budget.approve"]);
    // Work and approvals compete for the same dollars: $100 is left, and a million tokens cost $3.
    assert.ok((await use("forge07", "proj_kits", 33_000_000)).ok);
    const last = await ask(200);
    assert.deepEqual((await auto("pip", last)).detail.because.filter((x) => x.startsWith("budget")), ["budget.approve"]);
    const deal = (await rows("tomas", "desk.records")).find((r) => r.title === "Pell & Harrow");
    assert.ok((await run("tomas", "desk.approve", { record: deal.id, stage: "Won" })).ok); // a deal earns, so no budget stops it

    // Where someone is.
    const po = await c.order("ada");
    const away = await c.client.command(c.who.graceAway, "books/us", "books.approve_po", { po: `po_${po.id.slice(4)}` });
    assert.deepEqual(away.detail.because, ["place.sign_off"]);
    assert.equal((await check("grace", "books.approve_po", { po: `po_${po.id.slice(4)}` }, "books/us")).allow, true);
    assert.ok((await c.approve("grace", `po_${po.id.slice(4)}`)).ok);

    // Where a record came from, for those who may see it.
    const past = (await c.client.history(c.who.ada, "desk/us", small[0])).answer;
    assert.deepEqual(past.map((e) => [e.type, e.actor, e.for]), [["desk.record_created", "person_ada", null], ["desk.record_auto_approved", "agent_pip", "person_ada"]]);
    assert.equal((await c.client.history(c.who.lena, "desk/us", small[0])).code, "not_found");

    // Artifacts share their channel's access. Agents suggest, and a person accepts.
    const art = async (p, id) => (await rows(p, "desk.artifacts")).find((a) => a.id === id);
    assert.equal(await art("lena", "art_board"), undefined);
    const plan = await art("nadia", "art_onboarding"), b1 = plan.blocks[0];
    const block = (p, name, more) => run(p, `desk.${name}`, { artifact: "art_onboarding", block: "b1", base: 1, content: "# New title", ...more });
    assert.deepEqual((await block("scribe12", "edit_block")).detail.because, ["agent.suggests"]);
    assert.ok((await block("scribe12", "suggest_block")).ok);
    assert.equal((await block("nadia", "edit_block")).code, "rejected"); // settle the suggestion first
    const settle = (p, accept, suggestion) => run(p, "desk.settle_block", { artifact: "art_onboarding", block: "b1", accept, suggestion });
    assert.equal((await settle("scribe12", 1, "# New title")).code, "denied");
    assert.equal((await settle("nadia", 1, "# Something else")).code, "rejected");
    assert.ok((await settle("nadia", 1, "# New title")).ok);
    const now = (await art("nadia", "art_onboarding")).blocks[0];
    assert.deepEqual([b1.version, now.version, now.content, now.by, now.suggestion], [1, 2, "# New title", "agent_scribe12", null]);
    assert.equal((await block("victoria", "edit_block")).code, "rejected"); // she was looking at version 1
    assert.ok((await block("victoria", "edit_block", { block: "new1", base: 0, after: "b1", content: "Hello" })).ok);
    assert.deepEqual((await art("nadia", "art_onboarding")).blocks.slice(0, 3).map((b) => b.id), ["b1", "new1", "b2"]);
    assert.ok((await block("victoria", "edit_block", { block: "new1", base: 1, content: "" })).ok);
    assert.ok(!(await art("nadia", "art_onboarding")).blocks.some((b) => b.id === "new1"));
    const made = await run("scribe12", "desk.make_artifact", { channel: "chan_people", kind: "slides", title: "New", blocks: JSON.stringify(["# One", "# Two"]) });
    assert.deepEqual((await art("nadia", `art_${made.id.slice(4)}`)).blocks.map((b) => [b.content, b.by, b.for]), [["# One", "agent_scribe12", "team_people"], ["# Two", "agent_scribe12", "team_people"]]);

    const rules = (await c.client.query(c.who.lena, "org", "org.policies")).answer.rules;
    assert.ok(rules.length > 40 && rules.every((r) => r.about && r.kind && r.text.includes("@id")), JSON.stringify(rules[0]));
    await c.agree();
    const t = Date.now();
    for (let i = 0; i < 5; i++) await Promise.all(["desk.records", "desk.chat", "desk.channels", "desk.projects", "desk.artifacts"].map((q) => rows("victoria", q)));
    return `${rules.length} rules; all five lists take ${Math.round((Date.now() - t) / 5)} ms (debug build)`;
  },

  async killed(c) {
    const before = await c.order("ada");
    c.nodes.node_a.child.kill("SIGKILL");
    const t = Date.now();
    const during = await c.order("ada", { vendor: "Sent during the outage" });
    assert.ok(during.ok, JSON.stringify(during));
    const took = Date.now() - t;
    assert.equal(during.node.id, "node_b");
    const rows = (await c.orders("ada", { atLeast: during.slot })).answer.map((r) => r.id);
    assert.deepEqual(rows.sort(), [before, during].map((r) => `po_${r.id.slice(4)}`).sort());
    assert.ok(took < 30_000);
    await c.boot("node_a");
    await until("node_a is back", () => c.nodes.node_a.status());
    await c.agree();
    return `takeover, seen by a waiting client: ${took} ms`;
  },

  async frozen(c) {
    const { child } = c.nodes.node_a;
    child.kill("SIGSTOP");
    const t = Date.now();
    await until("node_b takes over", async () => {
      const s = await c.nodes.node_b.status();
      return s?.cells.every((x) => x.owning);
    });
    const took = Date.now() - t;
    const id = `cmd_${newId()}`;
    const during = await c.client.command(c.who.ada, "books/us", "books.request_po", ORDER, { id });
    assert.equal(during.node.id, "node_b");
    child.kill("SIGCONT");
    // The old owner still thinks it's in charge. From its first answer it must refuse writes and fresh reads.
    let refused = 0;
    for (let i = 0; i < 40; i++) {
      const path = "/v1/cells/books/us/queries/books.orders";
      const headers = { ...(await sign(c.who.ada, "GET", path)), "stack-fresh": "true" };
      const r = await c.nodes.node_a.request("GET", path, headers);
      assert.notEqual(r.status, 200, "a replaced owner served a fresh read");
      const text = JSON.stringify({ name: "books.request_po", body: ORDER }), w = `cmd_${newId()}`, to = "/v1/cells/books/us/commands";
      const x = await c.nodes.node_a.request("POST", to, await sign(c.who.ada, "POST", to, text, w), text);
      assert.equal(x.status, 503, JSON.stringify(x.json));
      refused++;
      await sleep(100);
    }
    await c.agree();
    return `node_b took over after ${took} ms; the thawed owner was refused ${refused} of ${refused} times`;
  },

  async storage(c) {
    c.store.faults.loseReply = true;
    const lost = await c.order("ada");
    assert.ok(lost.ok && !c.store.faults.loseReply);
    // While the store is down nothing is accepted, or shown.
    c.store.faults.offline = true;
    let settled = false;
    const pending = c.order("ada", { vendor: "Sent while storage was down" }).then((r) => ((settled = true), r));
    await sleep(3000);
    assert.equal(settled, false);
    const seen = await c.orders("ada");
    assert.equal(seen.answer.length, 1);
    c.store.faults.offline = false;
    const r = await pending;
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal((await c.orders("ada", { atLeast: r.slot })).answer.length, 2);
    await c.agree();
  },
};

const wanted = process.argv.slice(2);
let failed = 0;
await Promise.all(Object.entries(scenarios).filter(([n]) => !wanted.length || wanted.includes(n)).map(async ([name, run]) => {
  let c;
  try {
    c = await cluster(name);
    const note = await run(c);
    await c.stop();
    console.log(`ok    ${name}${note ? `: ${note}` : ""}`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}: ${e.stack}`);
    for (const n of Object.values(c?.nodes ?? {})) n.child.kill("SIGKILL");
    if (c) letGo(c.dir);
  }
}));
process.exit(failed ? 1 : 0);
