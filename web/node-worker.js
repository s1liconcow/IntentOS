// One node: a Linux kernel in this worker, running the `noded` binary. Ending the worker is a power cut.

import { createKernel } from "./vendor/unkernel/web.mjs";
import { serveS3 } from "./s3-http.js";

const STORE = "10.9.9.9"; // the only address the guest can reach
let vm, up, calls = 0;
const booted = new Promise((ok) => { up = ok; });
const waiting = new Map();
const log = (line) => postMessage({ type: "log", line });

/** The guest's network: TCP to the object store on port 80, and nothing else. */
const network = {
  lookup: () => Promise.reject(Object.assign(new Error("no DNS here"), { code: "ENOTFOUND" })),
  connect({ host, port }, events) {
    let open = true;
    const close = (error) => { if (open) { open = false; events.onClose(error); } };
    if (host !== STORE || port !== 80) {
      queueMicrotask(() => close(Object.assign(new Error("refused"), { code: "ECONNREFUSED" })));
      return { write() {}, end() {}, destroy() { open = false; }, pause() {}, resume() {}, buffered: 0 };
    }
    const feed = serveS3("stack", (req) => new Promise((done) => {
      waiting.set(++calls, done);
      postMessage({ type: "s3", n: calls, req });
    }), { write: (b) => open && events.onData(b), drop: () => close(Object.assign(new Error("dropped"), { code: "ECONNRESET" })) });
    queueMicrotask(() => open && events.onConnect());
    return {
      write: (b) => feed(new Uint8Array(b)),
      end: () => close(null),
      destroy: () => { open = false; },
      pause() {}, resume() {}, buffered: 0,
    };
  },
};

async function boot({ id, kernel, files }) {
  vm = await createKernel({ kernel, memoryMiB: 256, net: network, mounts: { "/stack": files }, log: (l) => log(String(l)) });
  up(vm);
  vm.exited.then((e) => postMessage({ type: "exited", reason: e.reason ?? e.kind }));
  const start = `cp /stack/noded /tmp/noded && chmod +x /tmp/noded && exec /tmp/noded --node ${id} --store http://${STORE} \
    --listen 127.0.0.1:8080 --data /tmp/cells --enroll /stack/enroll.json --app /stack --legacy /legacy`;
  const run = await vm.spawn("sh", ["-c", start], { pty: false, user: "root" });
  const lines = async (stream) => {
    let rest = "";
    for await (const text of stream.pipeThrough(new TextDecoderStream())) {
      const all = (rest + text).split("\n");
      rest = all.pop();
      all.forEach(log);
    }
  };
  const [end] = await Promise.all([run.ended, lines(run.stdout), lines(run.stderr)]);
  postMessage({ type: "exited", reason: `noded stopped (${JSON.stringify(end)})` });
}

onmessage = async ({ data: m }) => {
  if (m.type === "boot") {
    boot(m).catch((e) => postMessage({ type: "exited", reason: String(e?.message ?? e) }));
  } else if (m.type === "mount") {
    // Files that arrive after the node has started.
    await (await booted).mount(m.path, m.files).catch((e) => log(`mounting ${m.path}: ${e?.message ?? e}`));
  } else if (m.type === "s3") {
    waiting.get(m.n)?.(m.answer);
    waiting.delete(m.n);
  } else if (m.type === "request") {
    try {
      const r = await vm.fetch(`http://localhost:8080${m.path}`, { method: m.method, headers: m.headers, body: m.body });
      postMessage({ type: "answer", n: m.n, status: r.status, json: await r.json() });
    } catch (e) {
      postMessage({ type: "answer", n: m.n, error: String(e?.message ?? e) });
    }
  } else if (m.type === "signal") {
    await vm.exec("killall", [`-${m.signal}`, "noded"], { user: "root" });
    postMessage({ type: "signalled", signal: m.signal });
  }
};
