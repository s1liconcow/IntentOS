// The one way in. Every window, the chat and the agents go through `run` and `read` here, and the
// nodes behind them decide. Nothing in this file grants anything.
import { Client, newId, newSession } from "./client.js";
import { MemoryObjects, ObjectStore, SavedObjects, isSlot } from "./store.js";
import { PageNode } from "./node.js";
import { checkChain, readSlot } from "./slot.js";
import { ACCOUNTS, AGENTS, GROUPS, PEOPLE, desk } from "./seed.js";
import { amount, dollars, isAgent, nameOf, syncDirectory, whois } from "./ui.js";
import { RULES, learn } from "./rules.js";
import { decompress } from "./vendor/fzstd.mjs";
import assetParts from "./asset-parts.json" with { type: "json" };

export const BOOKS = "books/us", ORG = "org", DESK = "desk/us", TICKETS = "legacy/tickets";
export const CELLS = [ORG, BOOKS, DESK, TICKETS];
// A database holds the rules and the identities it was set up with, so new ones need a new database.
export const practice = new URLSearchParams(location.search).has("practice");
const NAME = "intentos-desk-8";
const FIRST = "person_victoria";

export const P = {
  person: FIRST, viewer: 0, directoryStatus: null,
  ready: false, boot: { total: 0, got: 0, text: "Starting" }, failed: null,
  nodes: [], store: null, objects: null, client: null, who: null,
  exchanges: [], transfers: [], bank: null,
  prompts: [], jobs: [], forge: [], board: [],
  organization: null, calendars: [], apps: [], records: [], cases: [], messages: [], orders: [], ledger: null, principals: [], groups: [], units: [], directorySessions: null, directoryAudit: null, projects: [], channels: [], routes: [], artifacts: [], rules: [], tickets: [], disk: null,
  moving: { total: 0, got: 0, failed: null }, volume: { objects: 0, bytes: 0 },
  away: new Set(), hits: {}, chrome: null,
  slots: new Map(), commands: new Set(), objectsCount: 0, bytes: 0, problems: [],
  pending: new Map(), receipts: new Map(), refused: 0, accepted: 0, seen: Object.fromEntries(CELLS.map((c) => [c, 0])),
};

const hearers = new Set();
export const onChange = (f) => (hearers.add(f), () => hearers.delete(f));
const identities = new Set();
export const onIdentityChange = (f) => (identities.add(f), () => identities.delete(f));
let queued = false;
/** Tells every window that something changed, once per frame at most. */
export function changed() {
  if (queued) return;
  queued = true;
  setTimeout(() => { queued = false; for (const f of [...hearers]) f(); }, 16);
}

// ---------- starting up

async function streamAsset(path, gauge) {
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
  return r.body.pipeThrough(count);
}

async function load(path, size, packed, gauge = P.boot) {
  gauge.total += size;
  // Parts are fetched in parallel but must be decoded in build order.
  const parts = assetParts[path];
  let body;
  if (parts) {
    const chunks = await Promise.all(parts.map(async name=>new Response(await streamAsset(name,gauge)).blob()));
    body = new Blob(chunks).stream();
  } else body = await streamAsset(path,gauge);
  if (packed) body = body.pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(body).arrayBuffer());
}

/** Keep the original demo enrollment distinct from the keys issued through signed directory commands. */
async function sessions(keys) {
  const saved = await keys.get("sessions");
  if (saved) return saved.all;
  // A session belongs to the place it was started in, so each person has one for the office and one for a trip.
  const all = Object.fromEntries(await Promise.all([
    ...[...PEOPLE, ...AGENTS].map(async (p) => [p.id, await newSession(p.id)]),
    ...PEOPLE.map(async (p) => [localId(p.id, "abroad"), await newSession(p.id, "abroad")]),
  ]));
  await keys.write({ key: "sessions", at: Date.now(), all }, () => null);
  return all;
}
const localId = (id, place) => place === "abroad" ? `${id}@abroad` : id;
const session = (id) => P.who?.[localId(id, P.away.has(id) ? "abroad" : "office")];
const deviceKeys = new Map(), expiredAt = new Map(), revoked = new Set(), accountState = new Map();
const foundingOffice = new Set();
let expiry;
const noSession = () => ({ ok: false, code: "unauthenticated", message: "there is no enrolled session for this location" });
const changedViewer = () => ({ ok: false, code: "unauthenticated", message: "the acting account changed" });
export const hasDevice = (person) => !!(P.who?.[person] || P.who?.[localId(person, "abroad")]);
export function hasSession(person, place = "office") {
  const key = P.who?.[localId(person, place)];
  return !!key && !revoked.has(key.session) && (expiredAt.get(key.session) ?? Infinity) > Date.now() * 1000;
}
function timeSession() {
  clearTimeout(expiry);
  const remaining = expiredAt.get(session(P.person)?.session) / 1000 - Date.now();
  if (remaining > 0) expiry = setTimeout(resetView, Math.ceil(remaining));
}

function accountEvent({ envelope, payload: p }) {
  if (!p) return;
  if (envelope.type === "org.session_started") {
    expiredAt.set(p.session, envelope.at + 12 * 3600_000_000);
    if (p.person === FIRST && p.place === "office") foundingOffice.add(p.session);
    const key = deviceKeys.get(p.session);
    if (key) P.who[localId(key.person, key.place)] = key;
  } else if (envelope.type === "org.session_revoked") {
    revoked.add(p.session);
    const old = deviceKeys.get(p.session);
    const id = old && localId(old.person, old.place);
    if (id && P.who[id]?.session === p.session) {
      const alternate = [...deviceKeys.values()].filter((key) => localId(key.person, key.place) === id &&
        !revoked.has(key.session) && expiredAt.get(key.session) > Date.now() * 1000)
        .sort((a, b) => expiredAt.get(b.session) - expiredAt.get(a.session))[0];
      if (alternate) P.who[id] = alternate;
    }
  }
  else if (envelope.type === "org.person_restored") accountState.set(p.person, "active");
  else if (p.rekey || envelope.type === "org.person_suspended" || envelope.type === "org.person_ended" || envelope.type === "org.agent_ended") {
    const id = p.person ?? p.agent;
    if (!p.rekey) accountState.set(id, envelope.type === "org.person_suspended" ? "suspended" : "ended");
    for (const key of deviceKeys.values()) {
      if (expiredAt.has(key.session) && (key.person === id || AGENTS.some((a) => a.id === key.person && a.owner === id))) revoked.add(key.session);
    }
  }
}

/** Stage the local key before writing the identity event, so it can be recovered after a reload. */
export async function enrollDevice(person, place, replace, windowId) {
  const viewer = P.viewer, actor = P.person;
  const key = await newSession(person, place);
  const { name, title } = whois(person) ?? {};
  await keys.write({ key: `device/${key.session}`, device: key, profile: name && { id: person, name, title } }, () => null);
  deviceKeys.set(key.session, key);
  if (viewer !== P.viewer) return { ...changedViewer(), receipt: { why: "The acting account changed." } };
  const { session, public_key } = key;
  const what = `${replace ? "Rotate" : "Enroll"} ${nameOf(person)}’s ${place === "abroad" ? "travel" : place} session`;
  return run(ORG, "org.issue_session", { person, session, public_key, place, ...(replace && { replace }) }, { as: actor, what, place: windowId });
}

/** Moves whoever is acting now between the office and a trip abroad. */
export function travel(away) {
  if (P.away.has(P.person) === away || !hasSession(P.person, away ? "abroad" : "office")) return;
  away ? P.away.add(P.person) : P.away.delete(P.person);
  rememberAccount();
  resetView();
}
async function open(name) {
  if (practice) return new MemoryObjects();
  try { return await SavedObjects.open(name); } catch { return new MemoryObjects(); }
}

let keys, kernel, files;
export const browserKernel = () => kernel;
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
  const seeded = await sessions(keys);
  P.who = { ...seeded };
  for (const key of Object.values(seeded)) deviceKeys.set(key.session, key);
  for (const { device, profile } of await keys.list()) if (device) {
    deviceKeys.set(device.session, device);
    if (profile) syncDirectory([profile]);
  }
  await logChanged();
  // Only the founding office account has bootstrap recovery after every office session expires.
  if (foundingOffice.has(seeded[FIRST].session) && ![...foundingOffice].some((id) => !revoked.has(id) && expiredAt.get(id) > Date.now() * 1000)) {
    const key = await newSession(FIRST);
    seeded[FIRST] = key;
    deviceKeys.set(key.session, key);
    P.who[FIRST] = key;
    await keys.write({ key: "sessions", at: Date.now(), all: seeded }, () => null);
  }
  if (!practice) try {
    const pick = JSON.parse(sessionStorage.getItem(NAME + "-person"));
    if (pick && (P.who[pick.person] || P.who[localId(pick.person, "abroad")])) {
      P.person = pick.person;
      if (pick.away) P.away.add(pick.person);
    }
  } catch { /* no storage */ }
  timeSession();
  const [wasm, noded, books, deskApp, ...text] = await Promise.all([
    load("./vendor/unkernel/unkernel.wasm", 13_400_000), load("./noded.bin", 8_400_000, true), load("./books.bin", 390_000, true), load("./desk.bin", 580_000, true),
    ...["app.toml", "schema.sql", "desk.toml", "desk.sql", "tickets.toml", "tickets.sql"].map((f) => load(`./${f}`, 3_000)),
  ]);
  P.boot.text = "Compiling the kernel";
  changed();
  kernel = await WebAssembly.compile(wasm);
  const enroll = {
    people: PEOPLE, agents: AGENTS, groups: GROUPS, accounts: ACCOUNTS, desk: desk(),
    sessions: Object.values(seeded).map(({ person, session, public_key, place }) => ({ person, session, public_key, place })),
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
    timeSession();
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
  [ORG]: { organization: "org.organization", principals: "org.people", rules: "org.policies", chrome: "org.chrome", groups: "org.groups", units: "org.units", directorySessions: "org.sessions", directoryAudit: "org.audit" },
  [BOOKS]: { bank: "books.bank", transfers: "books.transfers", orders: "books.orders", ledger: "books.ledger" },
  [DESK]: { calendars: "desk.calendars", exchanges: "desk.exchanges", prompts: "desk.prompts", jobs: "desk.jobs", forge: "desk.forge", board: "desk.board", apps: "desk.apps", records: "desk.records", cases: "desk.cases", messages: "desk.chat", projects: "desk.projects", channels: "desk.channels", routes: "desk.routes", artifacts: "desk.artifacts" },
  [TICKETS]: { tickets: "tickets.items", disk: "tickets.disk" },
};
/** The lists an event can change, so that a message doesn't cause six queries. */
const TOUCHES = [[/^desk\.exchange_updated$/, ["exchanges", "messages"]], [/^desk\.exchange_/, ["exchanges"]], [/^books\.(bank_|transfer_)/, ["transfers","bank","ledger"]], [/^desk\.prompt_/, ["prompts"]], [/^desk\.job_/, ["jobs"]], [/^desk\.git_/, ["forge"]], [/^desk\.record_(released|moved|approved|edited)/, ["records", "cases", "board", "projects", "prompts"]], [/^desk\.message/, ["messages"]], [/^desk\.(resource|cap|project)/, ["projects", "records"]], [/^desk\.app/, ["apps"]], [/^desk\.(artifact|block)/, ["artifacts"]],
  [/^desk\.(calendar|meeting)_/, ["calendars"]], [/^desk\.channel/, ["channels", "routes"]], [/^desk\.work/, ["cases", "records"]], [/^desk\.record_(created|moved)/, ["records", "cases"]], [/^desk\.record/, ["records", "cases", "projects"]],
  [/^org\.chrome_set$/, ["chrome"]], [/^org\.policy/, ["rules", "directoryAudit"]], [/^org\.unit_/, ["organization", "units", "principals", "directoryAudit"]],
  [/^org\.person_ended$/, ["organization", "groups", "principals", "directorySessions", "directoryAudit"]],
  [/^org\.group_/, ["groups", "principals", "directoryAudit"]], [/^org\.session_/, ["directorySessions", "directoryAudit"]], [/^org\./, ["organization", "principals", "directorySessions", "directoryAudit"]], [/^books\./, ["orders", "ledger"]], [/^legacy\./, ["tickets", "disk"]]];
const stale = Object.fromEntries(CELLS.map((c) => [c, new Set()]));
const single = new Set(["organization", "chrome", "ledger", "disk", "bank", "directorySessions", "directoryAudit"]);
const READ = {
  principals: syncDirectory,
  apps: (a) => a.map(readApp), records: (a) => a.map((x) => ({ ...x, fields: JSON.parse(x.fields) })), channels: (a) => a.map((c) => ({ ...c, members: JSON.parse(c.members) })),
  rules: (a) => { learn(a.rules); P.version = a.version; return a.rules; },
};
const reading = new Map();
/** Reads a cell's lists as whoever is acting now, from its owner if it has one. `some` reads only what's out of date. */
export function refresh(cell, some = false) {
  if (!P.ready) return;
  if (!cell) return CELLS.forEach((c) => refresh(c));
  if (!some) for (const key of Object.keys(READS[cell])) stale[cell].add(key);
  const now = reading.get(cell);
  if (now) { now.again = true; return; }
  const job = { again: false }, viewer = P.viewer, who = session(P.person), keys = [...stale[cell]];
  if (!keys.length) return;
  reading.set(cell, job);
  stale[cell].clear();
  let missed = false;
  Promise.all(keys.map(async (key) => {
    const r = who ? await P.client.query(who, cell, READS[cell][key], { atLeast: P.seen[cell] }) : noSession();
    if (viewer !== P.viewer) { stale[cell].add(key); return; }
    if (key === "principals" && (r.ok || r.code === "denied" || r.code === "unauthenticated")) P.directoryStatus = r.ok ? "active" : r.code;
    if (r.ok) {
      P.seen[cell] = Math.max(P.seen[cell], r.slot);
      P[key] = READ[key]?.(r.answer) ?? r.answer;
    } else if (r.code === "denied" || r.code === "unauthenticated") P[key] = single.has(key) ? null : [];
    else {
      if (r.code === "stale" && ["calendars","organization","channels","messages","artifacts","exchanges","routes","chrome","directorySessions","directoryAudit"].includes(key))
        P[key] = single.has(key) ? null : [];
      stale[cell].add(key);
      missed = true;
    }
  })).finally(() => {
    reading.delete(cell);
    changed();
    if (missed) setTimeout(() => refresh(cell, true), 700);
    else if (job.again || stale[cell].size) refresh(cell, true);
  });
}
const readApp = (a) => ({ ...a, draft: JSON.parse(a.draft), live: a.live && JSON.parse(a.live) });
export const appOf = (id) => P.apps.find((a) => a.id === id);
export const channelOf = (id) => P.channels.find((c) => c.id === id);
export const kindOf = (record) => appOf(record.app)?.live?.kinds.find((k) => k.id === record.kind);
export const directoryPeople = () => P.principals.filter((p) => p.id.startsWith("person_"));
/** Organizational units, from the company to the person's assigned unit. */
export function unitPath(id) {
  const unit = P.units.find((u) => u.id === id);
  return unit ? [...unitPath(unit.parent), unit] : [];
}
export function browserAccounts() {
  if (P.directoryStatus === "active") return directoryPeople();
  const ids = new Set(PEOPLE.map((p) => p.id));
  for (const key of Object.values(P.who ?? {})) if (key.person.startsWith("person_")) ids.add(key.person);
  return [...ids].map((id) => whois(id) ?? { id, name: id });
}
export const statusOf = (id) => accountState.get(id) ?? P.principals.find((p) => p.id === id)?.state ?? "active";
export const ended = (id) => statusOf(id) === "ended";
export const directoryAdmin = () => Array.isArray(P.directorySessions);
function rememberAccount() {
  if (!practice) try {
    sessionStorage.setItem(NAME + "-person", JSON.stringify({ person: P.person, away: P.away.has(P.person) }));
  } catch { /* no storage */ }
}
export function actAs(person) {
  if (P.person === person) return;
  P.person = person;
  if (!hasSession(person) && hasSession(person, "abroad")) P.away.add(person);
  if (!hasSession(person, "abroad")) P.away.delete(person);
  rememberAccount();
  resetView();
}

function resetView() {
  P.viewer++;
  P.directoryStatus = null;
  timeSession();
  for (const lists of Object.values(READS)) for (const key of Object.keys(lists)) P[key] = single.has(key) ? null : [];
  P.pending.clear();
  P.receipts.clear();
  for (const f of identities) f();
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
  const t = performance.now(), viewer = P.viewer, who = session(as);
  const show = (why) => { if (place && viewer === P.viewer) P.pending.set(id, { what, why, place, as }); changed(); };
  show("Not saved yet");
  const r = who ? await P.client.command(who, cell, name, body, { id, waiting: (last) => show(`Not saved yet: ${WAITING[last.code] ?? last.message}`) }) : noSession();
  if (viewer === P.viewer) P.pending.delete(id);
  if (r.ok) { P.accepted++; P.seen[cell] = Math.max(P.seen[cell], r.slot); } else {
    P.refused++;
    for (const b of r.detail?.because ?? []) P.hits[b] = (P.hits[b] ?? 0) + 1;
  }
  const receipt = { ok: r.ok, what, as, cell, slot: r.slot, ms: Math.round(performance.now() - t), node: r.node?.name, why: r.ok ? null : refusal(as, r), rule: r.detail?.because?.[0] };
  if (place && viewer === P.viewer) P.receipts.set(place, receipt);
  changed();
  return { ...r, receipt };
}
/** Asks a node what would happen, without doing it. */
export async function check(cell, name, body, as = P.person) {
  const viewer = P.viewer, who = session(as);
  if (!who) return noSession();
  const r = await P.client.check(who, cell, name, body);
  return viewer === P.viewer ? r : changedViewer();
}
export const cellOf = (object) => (/^(po|pay)_/.test(object) ? BOOKS : /^(tkt|job|disk)_/.test(object) ? TICKETS : DESK);
/** Reads until a node has caught up with what this page has already seen, or gives up after a few seconds. */
async function settledRead(cell, go, most = 9, as = P.person) {
  const viewer = P.viewer, who = session(as);
  if (!who) return noSession();
  for (let tries = 0; ; tries++) {
    if (viewer !== P.viewer) return changedViewer();
    const r = await go(who, { atLeast: P.seen[cell] });
    if (viewer !== P.viewer) return changedViewer();
    if (r.ok || tries > most || !["behind", "stale", "starting", "not_owner", "unreachable", "slow_down"].includes(r.code)) return r;
    await new Promise((ok) => setTimeout(ok, 400));
  }
}
// Desk assignments and the legacy wrapper both use job_ IDs. Callers with a known cell can disambiguate them.
export const past = (object, cell = cellOf(object)) => settledRead(cell, (who, o) => P.client.history(who, cell, object, o));
/** A page of the old service desk, as the person acting now. It can take a while when a node has to start the app first. */
export const page = (target) => settledRead(TICKETS, (who, o) => P.client.page(who, TICKETS, target, o), 150);
/** Reads a list as someone else, such as an assistant, who sees only what the rules let them see. Null if no node could answer. */
export async function readAs(who, name) {
  const r = await settledRead(DESK, (key, o) => P.client.query(key, DESK, name, o), 9, who);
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
    let accessChanged = false, viewerChanged = false;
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
        if (s.header.cell === ORG) {
          accountEvent(e);
          if (/^org\.(policy_|unit_|group_(member|updated)|person_(updated|suspended|restored|ended|security_changed|promoted)|session_(started|revoked)|access_granted)/.test(e.envelope.type)) {
            accessChanged = true;
            viewerChanged ||= e.envelope.type === "org.policy_published";
            if (e.envelope.type.startsWith("org.unit_")) {
              // A parent policy can invalidate a travel session. Drop cached data even if the directory is still loading.
              const path = unitPath(P.principals.find((p) => p.id === P.person)?.ou);
              viewerChanged ||= e.envelope.type === "org.unit_edited" && P.away.has(P.person) || !path.length || path.some((u) => u.id === e.payload?.unit);
            }
            viewerChanged ||= e.payload?.person === P.person && (e.envelope.type !== "org.group_member_added" || P.away.has(P.person));
            if (e.envelope.type === "org.group_updated") {
              const group = P.groups.find((g) => g.id === e.payload?.id);
              // Denied sessions have no membership list. Recheck them on a policy change as well.
              viewerChanged ||= !group || (group.members.includes(P.person) &&
                (group.mail_blocked !== e.payload.mail_blocked || group.office_only !== e.payload.office_only));
            }
          }
        }
      }
    }
    const slots = [...P.slots.values()];
    P.problems = CELLS.flatMap((cell) => checkChain(slots.filter((s) => s.header.cell === cell).sort((a, b) => a.header.slot - b.header.slot)));
    changed();
    if (P.ready) {
      if (viewerChanged) resetView();
      for (const c of CELLS) refresh(c, true);
      if (accessChanged) {
        refresh(DESK);
        // A standby can answer only after it hears about the Org write.
        setTimeout(() => { refresh(BOOKS); refresh(DESK); refresh(TICKETS); }, 5500);
      }
    }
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
  "org.chrome_set": (p, e) => `${by(e)} set Chrome policy version ${p.version}`,
  "org.policy_published": () => "Rules published", "org.person_added": (p) => `${p.name} joined`, "org.agent_added": (p) => `${p.name} given an identity`,
  "org.access_granted": (p,e) => `${by(e)} granted Engineering access to ${nameOf(p.person)}`,
  "org.person_promoted": (p,e) => `${by(e)} promoted ${nameOf(p.person)} to Engineering lead`,
  "org.session_started": (p) => `${nameOf(p.person)} signed in`, "org.person_ended": (p, e) => `${by(e)} ended ${nameOf(p.person)}'s access`,
  "org.person_updated": (p, e) => `${by(e)} updated ${nameOf(p.person)}’s profile`,
  "org.person_suspended": (p, e) => `${by(e)} suspended ${nameOf(p.person)}`,
  "org.person_restored": (p, e) => `${by(e)} restored ${nameOf(p.person)}`,
  "org.person_security_changed": (p, e) => `${by(e)} changed ${nameOf(p.person)}’s security settings`,
  "org.unit_edited": (p,e) => `${by(e)} updated the organization or an agent’s permissions`,
  "org.unit_security_changed": (p, e) => `${by(e)} changed the security policy for ${P.units.find((u) => u.id === p.unit)?.name ?? p.unit}`,
  "org.session_revoked": (p, e) => `${by(e)} revoked ${nameOf(p.person)}’s session`,
  "org.group_created": (p, e) => `${by(e)} created ${p.name}`,
  "org.group_updated": (p, e) => `${by(e)} updated ${p.name}`,
  "org.group_member_added": (p, e) => `${by(e)} added ${nameOf(p.person)} to ${P.groups.find((g) => g.id === p.group)?.name ?? p.group}`,
  "org.group_member_removed": (p, e) => `${by(e)} removed ${nameOf(p.person)} from ${P.groups.find((g) => g.id === p.group)?.name ?? p.group}`,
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
  "desk.message_posted": (p, e) => p.mail ? `${p.mail.direction === "in" ? "Incoming email from" : "Email to"} ${p.mail.endpoint}` : `${by(e)} wrote a message`,
  "desk.channel_opened": (p, e) => (e.actor === "service_setup" ? "Channel set up" : `${by(e)} started a conversation`),
  "desk.channel_mail_changed": (_, e) => `${by(e)} changed a channel’s email settings`,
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
  .flatMap((s) => [...s.events].reverse().map((e) => ({ ...e.envelope, time: e.envelope.at, payload: e.payload, at: s.at, cell: s.header.cell, slot: s.header.slot })))
  .filter((e) => e.cell !== ORG || directoryAdmin() || e.type === "org.policy_published");
export const say = (e) => e.object?.startsWith("rec_") && !P.records.some((r) => r.id === e.object)
  ? `${by(e)} changed a private record` : SAID[e.type ?? e.envelope?.type]?.(e.payload, e.envelope ?? e) ?? e.type;
export const sayActor = (id) => (isAgent(id) ? "agent" : id === "service_setup" ? "setup" : "person");

export async function eraseAll() {
  P.nodes.forEach((n) => n.cutPower());
  await Promise.all([P.objects?.clear(), keys?.clear()]);
  try { delete localStorage.toured2; delete localStorage.read; sessionStorage.removeItem(NAME + "-person"); } catch { /* no storage */ }
  location.reload();
}
