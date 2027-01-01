// The object store stand-in: the few S3 operations the nodes use, kept in IndexedDB.
// It answers a write only once the browser has committed it.

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Whether this is a slot of a cell's log. The old app's disk keeps a log of its own, under volumes/. */
export const isSlot = (key) => key.includes("/log/") && !key.startsWith(VOLUMES);
const VOLUMES = "volumes/", AFTER = "volumes0"; // the next key after everything in volumes/

/** Objects in memory. Used by tests, and where the browser has no IndexedDB. */
export class MemoryObjects {
  #all = new Map();
  durable = false;
  async get(key) { return this.#all.get(key); }
  async list() { return [...this.#all.values()].sort((a, b) => (a.key < b.key ? -1 : 1)); }
  /** Everything but the volumes, which would be a lot to read each time. */
  async records() { return (await this.list()).filter((o) => !o.key.startsWith(VOLUMES)); }
  async volumeKeys() { return [...this.#all.keys()].filter((k) => k.startsWith(VOLUMES)); }
  async clear() { this.#all.clear(); }
  /** Writes `object` if `allow(old)` is null; otherwise returns what `allow` returned. */
  async write(object, allow) {
    const refused = allow(this.#all.get(object.key));
    if (!refused) this.#all.set(object.key, object);
    return refused;
  }
}

/** Objects in IndexedDB. One read-write transaction covers each check and write, so both are atomic. */
export class SavedObjects {
  durable = true;
  static open(name) {
    return new Promise((ok, no) => {
      const ask = indexedDB.open(name, 1);
      ask.onupgradeneeded = () => ask.result.createObjectStore("objects", { keyPath: "key" });
      ask.onsuccess = () => ok(new SavedObjects(ask.result));
      ask.onerror = () => no(ask.error);
      ask.onblocked = () => no(new Error("the store is in use"));
    });
  }
  constructor(db) { this.db = db; }
  #run(mode, work) {
    return new Promise((ok, no) => {
      const tx = this.db.transaction("objects", mode, { durability: "strict" });
      let out;
      work(tx.objectStore("objects"), (v) => { out = v; });
      tx.oncomplete = () => ok(out);
      tx.onerror = tx.onabort = () => no(tx.error);
    });
  }
  get(key) { return this.#run("readonly", (s, done) => { s.get(key).onsuccess = (e) => done(e.target.result); }); }
  list() { return this.#run("readonly", (s, done) => { s.getAll().onsuccess = (e) => done(e.target.result); }); }
  records() {
    return this.#run("readonly", (s, done) => {
      s.getAll(IDBKeyRange.upperBound(VOLUMES, true)).onsuccess = ({ target: { result: before } }) => {
        s.getAll(IDBKeyRange.lowerBound(AFTER)).onsuccess = (e) => done([...before, ...e.target.result]);
      };
    });
  }
  volumeKeys() { return this.#run("readonly", (s, done) => { s.getAllKeys(IDBKeyRange.bound(VOLUMES, AFTER, false, true)).onsuccess = (e) => done(e.target.result); }); }
  clear() { return this.#run("readwrite", (s) => { s.clear(); }); }
  write(object, allow) {
    return this.#run("readwrite", (s, done) => {
      s.get(object.key).onsuccess = (e) => {
        const refused = allow(e.target.result);
        done(refused);
        if (!refused) s.put(object);
      };
    });
  }
}

export class ObjectStore {
  /** Set these to make trouble. `loseReply` applies to the next slot written. */
  faults = { offline: false, delay: 0, loseReply: false };
  constructor(objects, changed = () => {}) {
    this.objects = objects;
    this.changed = changed;
  }

  /** One request. Returns null when the caller should see its connection drop. */
  async handle({ method, key, headers, body }) {
    const f = this.faults;
    if (f.delay) await new Promise((r) => setTimeout(r, f.delay));
    if (f.offline) return null;
    if (method === "GET") {
      const found = await this.objects.get(key);
      if (!found) return { status: 404, headers: {}, body: "<Error><Code>NoSuchKey</Code></Error>" };
      const about = { etag: found.etag, "last-modified": new Date(found.at).toUTCString() };
      const range = /^bytes=(\d+)-(\d*)$/.exec(headers.range ?? "");
      if (!range) return { status: 200, headers: about, body: found.body };
      const size = found.body.length, from = Number(range[1]), to = range[2] ? Math.min(Number(range[2]) + 1, size) : size;
      if (from >= size || to <= from) return { status: 416, headers: { "content-range": `bytes */${size}` }, body: "" };
      return { status: 206, headers: { ...about, "content-range": `bytes ${from}-${to - 1}/${size}` }, body: found.body.subarray(from, to) };
    }
    if (method !== "PUT") return { status: 405, headers: {}, body: "" };
    const create = headers["if-none-match"], match = headers["if-match"];
    // Everything the nodes write is conditional, so a plain overwrite is a bug (CELL-2, CELL-3).
    if (create !== "*" && !match) return { status: 403, headers: {}, body: "<Error><Code>AccessDenied</Code></Error>" };
    const etag = `"${hex(await crypto.subtle.digest("SHA-256", body)).slice(0, 32)}"`;
    const refused = await this.objects.write({ key, body, etag, at: Date.now() }, (old) => {
      if (create === "*") return old ? 412 : null;
      return !old ? 404 : old.etag !== match ? 412 : null;
    });
    if (refused) return { status: refused, headers: {}, body: "<Error><Code>PreconditionFailed</Code></Error>" };
    this.changed(key);
    if (f.loseReply && isSlot(key)) {
      f.loseReply = false;
      this.changed(key);
      return null;
    }
    return { status: 200, headers: { etag }, body: "" };
  }
}
