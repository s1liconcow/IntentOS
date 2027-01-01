// The page's handle on a node: start it, cut its power, freeze it, talk to it.

export class PageNode {
  /** off, booting, running or frozen */
  state = "off";
  status = null;
  log = [];
  #calls = 0;
  #waiting = new Map();

  constructor(id, name, store, changed) {
    Object.assign(this, { id, name, store, changed });
  }

  /** `kernel` is a compiled module, shared by both nodes. `files` is what the node finds in /stack. */
  boot(kernel, files) {
    this.log = [];
    const worker = (this.worker = new Worker(new URL("./node-worker.js", import.meta.url), { type: "module" }));
    worker.onmessage = ({ data }) => worker === this.worker && this.#hear(data);
    worker.onerror = (e) => worker === this.worker && this.#hear({ type: "exited", reason: e.message || "the worker failed to start" });
    worker.postMessage({ type: "boot", id: this.id, kernel, files });
    this.#set("booting");
    this.#watch(worker);
  }

  /** Puts more files where the node can read them. */
  give(path, files) { this.worker?.postMessage({ type: "mount", path, files }); }

  /** Everything the node held in memory and on disk is gone. */
  cutPower() {
    this.worker?.terminate();
    this.worker = null;
    for (const w of this.#waiting.values()) w({ error: "the node lost power" });
    this.#waiting.clear();
    this.#set("off");
  }

  freeze() { this.#signal("STOP", "frozen"); }
  thaw() { this.#signal("CONT", "running"); }
  #signal(signal, state) {
    this.worker.postMessage({ type: "signal", signal });
    this.#set(state);
  }

  request(method, path, headers, body, patience = 6000) {
    if (!this.worker || this.state === "booting" && path !== "/status") return Promise.reject(new Error("the node isn't running"));
    return new Promise((ok, no) => {
      const n = ++this.#calls;
      const done = (m) => {
        clearTimeout(timer);
        this.#waiting.delete(n);
        m.error ? no(new Error(m.error)) : ok(m);
      };
      const timer = setTimeout(() => done({ error: "the node didn't answer" }), patience);
      this.#waiting.set(n, done);
      this.worker.postMessage({ type: "request", n, method, path, headers, body });
    });
  }

  cell(id) { return this.status?.cells.find((c) => c.cell === id); }

  #set(state) {
    this.state = state;
    if (state !== "running") this.status = null;
    this.changed(this);
  }

  async #hear(m) {
    if (m.type === "answer") this.#waiting.get(m.n)?.(m);
    else if (m.type === "log") {
      this.log.push(m.line);
      if (this.log.length > 200) this.log.shift();
    } else if (m.type === "s3") {
      const worker = this.worker, answer = await this.store.handle(m.req).catch(() => null);
      if (worker === this.worker) worker.postMessage({ type: "s3", n: m.n, answer });
    } else if (m.type === "exited") {
      this.log.push(m.reason);
      this.failed = m.reason;
      this.cutPower();
    }
  }

  async #watch(worker) {
    while (worker === this.worker) {
      if (this.state !== "frozen") {
        const s = await this.request("GET", "/status", {}, undefined, 3000).then((r) => r.json, () => null);
        if (worker !== this.worker) return;
        if (s && this.state !== "frozen") {
          this.status = s;
          if (this.state === "booting") this.#set("running");
          else this.changed(this);
        }
      }
      await new Promise((r) => setTimeout(r, this.state === "booting" ? 150 : 700));
    }
  }
}
