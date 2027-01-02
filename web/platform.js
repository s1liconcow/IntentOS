// The one way in. Every window, the chat and the agents go through `run` and `read` here, and the
// nodes behind them decide. Nothing in this file grants anything.
import { Client, newId, newSession } from "./client.js";
import { MemoryObjects, ObjectStore, SavedObjects, isSlot } from "./store.js";
import { PageNode } from "./node.js";
import { checkChain, readSlot } from "./slot.js";
import { ACCOUNTS, AGENTS, PEOPLE, desk } from "./seed.js";
import { amount, dollars, isAgent, nameOf, syncDirectory } from "./ui.js";
import { RULES, learn } from "./rules.js";
import { decompress } from "./vendor/fzstd.mjs";

export const BOOKS = "books/us", ORG = "org", DESK = "desk/us", TICKETS = "legacy/tickets";
export const CELLS = [ORG, BOOKS, DESK, TICKETS];
// A database holds the rules and the identities it was set up with, so new ones need a new database.
export const practice = new URLSearchParams(location.search).has("practice");
const NAME = "intentos-desk-7";

export const P = {
  person: "person_victoria",
  ready: false, boot: { total: 0, got: 0, text: "Starting" }, failed: null,
  nodes: [], store: null, objects: null, client: null, who: null,
  exchanges: [], transfers: [], bank: null,
  prompts: [], jobs: [], forge: [], board: [],
  apps: [], records: [], cases: [], messages: [], orders: [], ledger: null, principals: [], projects: [], channels: [], artifacts: [], rules: [], tickets: [], disk: null,
  moving: { total: 0, got: 0, failed: null }, volume: { objects: 0, bytes: 0 },
  away: new Set(), hits: {},
  slots: new Map(), commands: new Set(), objectsCount: 0, bytes: 0, problems: [],
  pending: new Map(), receipts: new Map(), refused: 0, accepted: 0, seen: Object.fromEntries(CELLS.map((c) => [c, 0])),
};

const hearers = new Set();
export const onChange = (f) => (hearers.add(f), () => hearers.delete(f));
let queued = false;
/** Tells every window that something changed, once per frame at most. */
export function changed() {
  if (queued) return;
  queued = true;
  setTimeout(() => { queued = false; for (const f of [...hearers]) f(); }, 16);
}

// ---------- starting up

async function load(path, size, packed, gauge = P.boot) {
  gauge.total += size;
  const r = await fetch(new URL(path, import.meta.url));
  if (!r.ok) throw new Error(`${path} didn't load (${r.status})`);
  const count = new TransformStream({
    transform(chunk, out) {
      gauge.got += chunk.length;
      gauge.text = `Loading ${Math.round(gauge.got / 1e6)} of ${Math.round(gauge.total / 1e6)} MB`;
      changed();
      out.enqueue(chunk);
    },
  });
  let body = r.body.pipeThrough(count);
  if (packed) body = body.pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(body).arrayBuffer());
}

/** Session keys for every person and agent, kept so that a reload doesn't sign in again. The private halves can't be read. */
async function sessions(keys) {
  const saved = await keys.get("sessions");
  if (saved && Date.now() - saved.at < 11 * 3600_000) return saved.all;
  // A session belongs to the place it was started in, so each person has one for the office and one for a trip.
  const all = Object.fromEntries(await Promise.all([
    ...[...PEOPLE, ...AGENTS].map(async (p) => [p.id, await newSession(p.id)]),
    ...PEOPLE.map(async (p) => [abroad(p.id), await newSession(p.id, "abroad")]),
  ]));
  await keys.write({ key: "sessions", at: Date.now(), all }, () => null);
  return all;
}
const abroad = (id) => `${id}@abroad`;
const session = (id) => P.who[P.away.has(id) ? abroad(id) : id];
/** Moves whoever is acting now between the office and a trip abroad. */
export function travel(away) {
  away ? P.away.add(P.person) : P.away.delete(P.person);
  P.receipts.clear();
  refresh();
  changed();
}
async function open(name) {
  if (practice) return new MemoryObjects();
  try { return await SavedObjects.open(name); } catch { return new MemoryObjects(); }
}

let keys, kernel, files;
export async function start() {
  if (typeof WebAssembly.Suspending !== "function") {
    throw new Error("This browser can't pause WebAssembly (JSPI), which the kernel needs. Chrome or Edge 137, Firefox 153 and Safari 27 or later can.");
  }
  // Two tabs would run two copies of the same nodes against one store.
  if (!practice && navigator.locks) {
    const alone = await new Promise((ok) => navigator.locks.request(NAME, { ifAvailable: true }, (lock) => {
      ok(!!lock);
      return lock && new Promise(() => {});
    }).catch(() => ok(true)));
    if (!alone) throw new Error("This is already open in another tab. Close that one, then reload.");
  }
  // Leave older databases intact. Their logs have a different policy and schema.
  [P.objects, keys] = await Promise.all([open(NAME), open(`${NAME}-keys`)]);
  P.store = new ObjectStore(P.objects, (key) => !practice && isSlot(key) && logChanged());
  P.nodes = [["node_a", "Node A"], ["node_b", "Node B"]].map(([id, name]) => new PageNode(id, name, P.store, nodeChanged));
  P.client = new Client((cell) => P.nodes.filter((n) => n.state === "running" || n.state === "frozen").sort((a, b) => rank(b, cell) - rank(a, cell)));
  P.who = await sessions(keys);
  logChanged();
  const [wasm, noded, books, deskApp, ...text] = await Promise.all([
    load("./vendor/unkernel/unkernel.wasm", 13_400_000), load("./noded.bin", 8_400_000, true), load("./books.bin", 390_000, true), load("./desk.bin", 580_000, true),
    ...["app.toml", "schema.sql", "desk.toml", "desk.sql", "tickets.toml", "tickets.sql"].map((f) => load(`./${f}`, 3_000)),
  ]);
  P.boot.text = "Compiling the kernel";
  changed();
  kernel = await WebAssembly.compile(wasm);
  const enroll = {
    people: PEOPLE, agents: AGENTS, accounts: ACCOUNTS, desk: desk(),
    sessions: Object.values(P.who).map(({ person, session, public_key, place }) => ({ person, session, public_key, place })),
  };
  files = {
    noded, "books.cwasm": books, "desk.cwasm": deskApp, "app.toml": text[0], "schema.sql": text[1], "desk.toml": text[2], "desk.sql": text[3], "tickets.toml": text[4], "tickets.sql": text[5],
    "enroll.json": JSON.stringify(enroll),
  };
  P.boot.text = "Booting two Linux nodes";
  P.nodes.forEach(power);
  changed();
}
export function power(n) {
  n.failed = null;
  n.boot(kernel, files);
  if (oldServer) n.give("/legacy", oldServer);
}
let oldServer, moving;
/** Fetches the old service desk and its disk, and hands them to both nodes. The cell's owner starts it. */
export function moveIn() {
  P.moving.failed = null;
  return (moving ??= (async () => {
    const get = (path, size, packed) => load(path, size, packed, P.moving);
    const [volumed, root, disk, items] = await Promise.all([get("./volumed.bin", 5_750_000, true), get("./legacy-root.bin", 2_380_000), get("./legacy-disk.bin", 44_000), get("./legacy-items.json", 2_000)]);
    oldServer = { volumed, "root.tar.gz": root, "disk.img.gz": disk, "items.json": items, ready: "" };
    for (const n of P.nodes) if (n.state !== "off") n.give("/legacy", oldServer);
  })().catch((e) => {
    Object.assign(P.moving, { total: 0, got: 0, failed: e.message });
    moving = null;
  }).finally(changed));
}
export const arrived = () => !!oldServer;
export const canPower = () => !!kernel;

/** Nodes to try first: the owner, then whoever is running. */
const rank = (n, cell) => (n.state === "running") * 2 + (n.cell(cell)?.fresh ? 4 : 0);
export const ownerOf = (cell) => P.nodes.find((n) => n.cell(cell)?.fresh);

function nodeChanged() {
  // The old service desk's cell stays empty until someone opens it.
  if (!P.ready && CELLS.every((c) => (ownerOf(c)?.cell(c).slot ?? 0) >= 2 || c === TICKETS)) {
    P.ready = true;
    if (!practice) refresh();
  }
  if (!P.ready && P.nodes.every((n) => n.state === "off" && n.failed)) P.failed = `The nodes stopped: ${P.nodes[0].failed}`;
  if (P.ready) for (const c of CELLS) if (ownerOf(c) && stale[c].size) refresh(c, true);
  changed();
}
/** One line on how the platform is doing. */
export function health() {
  if (P.failed) return P.failed;
  if (!P.ready) return P.boot.text;
  if (P.store.faults.offline) return "Storage is offline, so nothing can be saved";
  if (P.nodes.every((n) => n.state === "off")) return "Both nodes are off";
  if (CELLS.every(ownerOf)) return P.nodes.every((n) => n.state === "running") ? "All systems normal" : "Running on one node";
  return "A node is taking over";
}

// ---------- reading

const READS = {
  [ORG]: { principals: "org.people", rules: "org.policies" },
  [BOOKS]: { bank: "books.bank", transfers: "books.transfers", orders: "books.orders", ledger: "books.ledger" },
  [DESK]: { exchanges: "desk.exchanges", prompts: "desk.prompts", jobs: "desk.jobs", forge: "desk.forge", board: "desk.board", apps: "desk.apps", records: "desk.records", cases: "desk.cases", messages: "desk.chat", projects: "desk.projects", channels: "desk.channels", artifacts: "desk.artifacts" },
  [TICKETS]: { tickets: "tickets.items", disk: "tickets.disk" },
};
/** The lists an event can change, so that a message doesn't cause six queries. */
const TOUCHES = [[/^desk\.exchange_/, ["exchanges"]], [/^books\.(bank_|transfer_)/, ["transfers","bank","ledger"]], [/^desk\.prompt_/, ["prompts"]], [/^desk\.job_/, ["jobs"]], [/^desk\.git_/, ["forge"]], [/^desk\.record_(released|moved|approved|edited)/, ["records", "cases", "board", "projects", "prompts"]], [/^desk\.message/, ["messages"]], [/^desk\.(resource|cap|project)/, ["projects", "records"]], [/^desk\.app/, ["apps"]], [/^desk\.(artifact|block)/, ["artifacts"]],
  [/^desk\.channel/, ["channels"]], [/^desk\.work/, ["cases", "records"]], [/^desk\.record_(created|moved)/, ["records", "cases"]], [/^desk\.record/, ["records", "cases", "projects"]], [/^org\.policy/, ["rules"]], [/^org\./, ["principals"]], [/^books\./, ["orders", "ledger"]], [/^legacy\./, ["tickets", "disk"]]];
const stale = Object.fromEntries(CELLS.map((c) => [c, new Set()]));
const READ = {
  principals: syncDirectory,
  apps: (a) => a.map(readApp), records: (a) => a.map((x) => ({ ...x, fields: JSON.parse(x.fields) })), channels: (a) => a.map((c) => ({ ...c, members: JSON.parse(c.members) })),
  rules: (a) => { learn(a.rules); P.version = a.version; return a.rules; },
};
const reading = new Map();
/** Reads a cell's lists as whoever is acting now, from its owner if it has one. `some` reads only what's out of date. */
export function refresh(cell, some = false) {
  if (!cell) return CELLS.forEach((c) => refresh(c));
  if (!some) for (const key of Object.keys(READS[cell])) stale[cell].add(key);
  const now = reading.get(cell);
  if (now) { now.again = true; return; }
  const job = { again: false }, person = P.person, keys = [...stale[cell]];
  if (!keys.length) return;
  reading.set(cell, job);
  stale[cell].clear();
  let missed = false;
  Promise.all(keys.map(async (key) => {
    const r = await P.client.query(session(person), cell, READS[cell][key], { atLeast: P.seen[cell] });
    if (person !== P.person) { stale[cell].add(key); return; }
    if (r.ok) {
      P.seen[cell] = Math.max(P.seen[cell], r.slot);
      P[key] = READ[key]?.(r.answer) ?? r.answer;
    } else if (r.code === "denied" || r.code === "unauthenticated") P[key] = ["ledger", "disk", "bank"].includes(key) ? null : ["principals", "apps", "rules"].includes(key) ? P[key] : [];
    else { stale[cell].add(key); missed = true; }
  })).finally(() => {
    reading.delete(cell);
    // The other cells hear that someone's access has ended within 5 seconds, so ask them again after that.
    if (cell === ORG && keys.includes("principals") && ended(P.person)) setTimeout(() => { refresh(BOOKS); refresh(DESK); }, 5500);
    changed();
    if (missed) setTimeout(() => refresh(cell, true), 700);
    else if (job.again || stale[cell].size) refresh(cell, true);
  });
}
const readApp = (a) => ({ ...a, draft: JSON.parse(a.draft), live: a.live && JSON.parse(a.live) });
export const appOf = (id) => P.apps.find((a) => a.id === id);
export const channelOf = (id) => P.channels.find((c) => c.id === id);
export const kindOf = (record) => appOf(record.app)?.live?.kinds.find((k) => k.id === record.kind);
export const ended = (id) => P.principals.some((p) => p.id === id && p.state === "ended");
export function actAs(person) {
  P.person = person;
  P.exchanges = P.transfers = P.prompts = P.jobs = P.forge = P.board = P.records = P.cases = P.orders = P.channels = P.messages = P.projects = P.artifacts = P.tickets = [];
  P.bank = P.ledger = null;
  P.pending.clear();
  P.receipts.clear();
  refresh();
  changed();
}

// ---------- changing

const WAITING = {
  not_owner: "waiting for a node to take over",
  unreachable: "that node isn't answering, trying the other",
  stale: "the node can't confirm its rules are current",
  unknown: "storage never confirmed it, so the same command is going again",
  slow_down: "the node is busy",
  starting: "the old app is still starting",
};
/** Sends one signed command and waits until it's in the object store or refused. `place` is the window that shows the receipt. */
export async function run(cell, name, body, { what = name, as = P.person, id = `cmd_${newId()}`, place } = {}) {
  const t = performance.now(), viewer = P.person;
  const show = (why) => { if (place && viewer === P.person) P.pending.set(id, { what, why, place, as }); changed(); };
  show("Not saved yet");
  const r = await P.client.command(session(as), cell, name, body, { id, waiting: (last) => show(`Not saved yet: ${WAITING[last.code] ?? last.message}`) });
  P.pending.delete(id);
  if (r.ok) { P.accepted++; P.seen[cell] = Math.max(P.seen[cell], r.slot); } else {
    P.refused++;
    for (const b of r.detail?.because ?? []) P.hits[b] = (P.hits[b] ?? 0) + 1;
  }
  const receipt = { ok: r.ok, what, as, cell, slot: r.slot, ms: Math.round(performance.now() - t), node: r.node?.name, why: r.ok ? null : refusal(as, r), rule: r.detail?.because?.[0] };
  if (place && viewer === P.person) P.receipts.set(place, receipt);
  if (!r.ok) changed();
  return { ...r, receipt };
}
/** Asks a node what would happen, without doing it. */
export const check = (cell, name, body, as = P.person) => P.client.check(session(as), cell, name, body);
export const cellOf = (object) => (/^(po|pay)_/.test(object) ? BOOKS : /^(tkt|job|disk)_/.test(object) ? TICKETS : DESK);
/** Reads until a node has caught up with what this page has already seen, or gives up after a few seconds. */
async function settledRead(cell, go, most = 9) {
  for (let tries = 0; ; tries++) {
    const r = await go({ atLeast: P.seen[cell] });
    if (r.ok || tries > most || !["behind", "stale", "starting", "not_owner", "unreachable", "slow_down"].includes(r.code)) return r;
    await new Promise((ok) => setTimeout(ok, 400));
  }
}
// Desk assignments and the legacy wrapper both use job_ IDs. Callers with a known cell can disambiguate them.
export const past = (object, cell = cellOf(object)) => settledRead(cell, (o) => P.client.history(session(P.person), cell, object, o));
/** A page of the old service desk, as the person acting now. It can take a while when a node has to start the app first. */
export const page = (target) => settledRead(TICKETS, (o) => P.client.page(session(P.person), TICKETS, target, o), 150);
/** Reads a list as someone else, such as an assistant, who sees only what the rules let them see. Null if no node could answer. */
export async function readAs(who, name) {
  const r = await settledRead(DESK, (o) => P.client.query(session(who), DESK, name, o));
  return r.ok ? r.answer : null;
}
export function refusal(as, r) {
  if (r.code === "unauthenticated") return `${nameOf(as)} can't do that: ${r.message}`;
  const could = r.detail?.could;
  const names = could?.map(nameOf);
  const list = names?.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names.at(-1)}` : names?.[0];
  const rule = r.detail?.because?.[0];
  if (r.code === "denied" && !/couldn't decide/.test(r.message)) return `${rule ? `${RULES[rule] ?? r.message} (${rule})` : "No rule allows it"}.${list ? ` ${list} could.` : ""}`;
  return `${r.message[0].toUpperCase()}${r.message.slice(1)}.`;
}

// ---------- the log, read straight from storage

let reloading = false, dirty = false;
const sizes = new Map(); // of the objects that make up volumes
export async function logChanged() {
  if (reloading) { dirty = true; return; }
  reloading = true;
  do {
    dirty = false;
    const all = await P.objects.records();
    P.objectsCount = all.length;
    P.bytes = all.reduce((n, o) => n + (o.body.length ?? o.body.byteLength ?? 0), 0);
    for (const key of await P.objects.volumeKeys()) if (!sizes.has(key)) sizes.set(key, (await P.objects.get(key))?.body.length ?? 0);
    P.volume = { objects: sizes.size, bytes: [...sizes.values()].reduce((a, b) => a + b, 0) };
    for (const o of all) if (isSlot(o.key) && !P.slots.has(o.key)) {
      const s = { at: o.at, bytes: o.body.length, ...(await readSlot(o, decompress)) };
      P.slots.set(o.key, s);
      P.seen[s.header.cell] = Math.max(P.seen[s.header.cell], s.header.slot);
      for (const e of s.events) {
        P.commands.add(e.envelope.command);
        for (const key of TOUCHES.find(([t]) => t.test(e.envelope.type))?.[1] ?? []) stale[s.header.cell]?.add(key);
      }
    }
    const slots = [...P.slots.values()];
    P.problems = CELLS.flatMap((cell) => checkChain(slots.filter((s) => s.header.cell === cell).sort((a, b) => a.header.slot - b.header.slot)));
    changed();
    if (P.ready) for (const c of CELLS) refresh(c, true);
  } while (dirty);
  reloading = false;
}
const by = (e) => nameOf(e.actor);
const SAID = {
  "desk.exchange_sent": (p, e) => `${by(e)} opened a simulated ${p.channel} exchange`,
  "desk.exchange_updated": (p, e) => `${by(e)} recorded a simulated result · ${p.status}`,
  "books.transfer_prepared": (p, e) => `${by(e)} prepared ${p.reference}`,
  "books.transfer_updated": (p, e) => `${by(e)} · ${p.status} · ${p.detail}`,
  "books.bank_posted": (p) => `Bank posted ${p.reference}`,
  "books.bank_reversed": (p) => `Bank reversed ${p.reference}`,
  "org.policy_published": () => "Rules published", "org.person_added": (p) => `${p.name} joined`, "org.agent_added": (p) => `${p.name} given an identity`,
  "org.access_granted": (p,e) => `${by(e)} granted Engineering access to ${nameOf(p.person)}`,
  "org.person_promoted": (p,e) => `${by(e)} promoted ${nameOf(p.person)} to Engineering lead`,
  "org.session_started": (p) => `${nameOf(p.person)} signed in`, "org.person_ended": (p, e) => `${by(e)} ended ${nameOf(p.person)}'s access`,
  "org.agent_ended": (p, e) => `${by(e)} stopped ${nameOf(p.agent)}`, "books.entity_opened": () => "Books opened",
  "books.po_requested": (p, e) => `${by(e)} requested ${(p.amount / 100).toLocaleString("en-US")} USD from ${p.vendor}`,
  "books.invoice_matched": (_, e) => `${by(e)} matched an invoice`, "books.po_received": (_, e) => `${by(e)} confirmed delivery`,
  "books.po_withdrawn": (_, e) => `${by(e)} withdrew an order`, "books.po_declined": (_, e) => `${by(e)} declined an order`,
  "books.po_approved": (p, e) => `${by(e)} approved a purchase order`,
  "desk.prompt_sent": (_, e) => `${by(e)} requested feedback`, "desk.prompt_answered": (_, e) => `${by(e)} supplied feedback`,
  "desk.job_signed": (_, e) => `${by(e)} signed an assignment`, "desk.job_ran": (_, e) => `${by(e)} ran a scheduled action`,
  "desk.job_cancelled": (_, e) => `${by(e)} stopped a schedule`,
  "desk.git_committed": (p, e) => `${by(e)} committed ${p.oid.slice(0, 8)} on ${p.branch}`,
  "desk.git_built": (p, e) => `${by(e)} ran ${p.oid.slice(0, 8)} · ${p.failure ? "failed" : "passed"}`,
  "desk.git_reviewed": (_, e) => `${by(e)} reviewed a commit`, "desk.git_merged": (_, e) => `${by(e)} merged to main`,
  "desk.record_edited": (_, e) => `${by(e)} edited a record`,
  "desk.record_released": (p, e) => `${by(e)} ${p.projection ? "listed" : "withdrew"} a public entry`,
  "desk.app_drafted": (p, e) => `${by(e)} drafted ${p.name}, version ${p.version}`, "desk.app_published": (p, e) => `${by(e)} published ${p.name}`,
  "desk.record_created": (p, e) => `${by(e)} added ${nameOf(p.title)}`, "desk.record_moved": (p, e) => `${by(e)} moved ${nameOf(p.title)} to ${p.to}`,
  "desk.work_run": (p, e) => (e.actor === "service_setup" ? `First worked out: ${p.said}` : `${by(e)}: ${p.note} ${p.said}`).replace(/\b(person|agent)_\w+/g, nameOf),
  "desk.record_approved": (p, e) => `${by(e)} moved ${nameOf(p.title)} to ${p.to}`, "desk.record_auto_approved": (p, e) => `Approved by rule: ${nameOf(p.title)}, at ${by(e)}'s request`,
  "desk.message_posted": (_, e) => `${by(e)} wrote a message`, "desk.channel_opened": (p, e) => (e.actor === "service_setup" ? "Channel set up" : `${by(e)} started a conversation`),
  "desk.resource_used": (p, e) => `${by(e)} used ${amount(p.resource, p.amount)}, for ${dollars(p.cost)}`, "desk.cap_set": (p, e) => `${by(e)} set a budget to ${dollars(p.amount)}`, "desk.price_set": (p) => `Price set for ${p.resource}`,
  "desk.artifact_made": (p, e) => (e.actor === "service_setup" ? `${p.title} set up` : `${by(e)} made ${p.title}`),
  "desk.block_edited": (p, e) => `${by(e)} ${p.content === "" ? "took out a part" : "changed a part"}`, "desk.block_suggested": (_, e) => `${by(e)} suggested a change`,
  "desk.block_settled": (p, e) => `${by(e)} ${p.accept ? "accepted" : "turned down"} ${nameOf(p.by)}'s suggestion`,
  "legacy.disk_imported": (p) => `The old service desk's disk moved in, ${Math.round(p.bytes / 1e6)} MB`, "legacy.item_imported": (p) => `${p.attrs.title} moved in`,
  "legacy.sent": (p, e) => `${by(e)} ${{ "tickets.file": "filed a ticket", "tickets.change": "changed a ticket", "tickets.close": "closed a ticket" }[p.command]}: sent to the old app`,
  "legacy.done": (p) => `The old app did it${p.disk ? `, and wrote ${Math.round(p.disk.bytes / 1024)} KB to its disk` : ""}`, "legacy.failed": (p) => `It didn't happen: ${p.why}`,
  "legacy.outcome_unknown": () => "Nobody knows if the old app did it, so look first",
  "desk.app_imported": (p) => `${p.manifest.name} set up`, "desk.record_imported": (p) => `${nameOf(p.title)} set up`, "desk.message_imported": () => "Earlier message set up", "desk.project_imported": (p) => `${p.name} budget set up`,
};
/** Every event the page has read, newest first. */
export const events = () => [...P.slots.values()].sort((a, b) => b.at - a.at || b.header.slot - a.header.slot)
  .flatMap((s) => [...s.events].reverse().map((e) => ({ ...e.envelope, time: e.envelope.at, payload: e.payload, at: s.at, cell: s.header.cell, slot: s.header.slot })));
export const say = (e) => e.object?.startsWith("rec_") && !P.records.some((r) => r.id === e.object)
  ? `${by(e)} changed a private record` : SAID[e.type ?? e.envelope?.type]?.(e.payload, e.envelope ?? e) ?? e.type;
export const sayActor = (id) => (isAgent(id) ? "agent" : id === "service_setup" ? "setup" : "person");

export async function eraseAll() {
  P.nodes.forEach((n) => n.cutPower());
  await Promise.all([P.objects?.clear(), keys?.clear()]);
  try { delete localStorage.toured2; delete localStorage.read; } catch { /* no storage */ }
  location.reload();
}
