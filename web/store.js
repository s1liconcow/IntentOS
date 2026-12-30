// The object store stand-in: the few S3 operations the nodes use, kept in IndexedDB.
// It answers a write only once the browser has committed it.

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Objects in memory. Used by tests, and where the browser has no IndexedDB. */
export class MemoryObjects {
  #all = new Map();
  durable = false;
  async get(key) { return this.#all.get(key); }
  async list() { return [...this.#all.values()].sort((a, b) => (a.key < b.key ? -1 : 1)); }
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
      return { status: 200, headers: { etag: found.etag, "last-modified": new Date(found.at).toUTCString() }, body: found.body };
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
    if (f.loseReply && key.includes("/log/")) {
      f.loseReply = false;
      this.changed(key);
      return null;
    }
    return { status: 200, headers: { etag }, body: "" };
  }
}
