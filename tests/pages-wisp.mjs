// Exercise the deployed worker source with a local WebSocketPair and a recording dialer.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { connect } from "node:tls";
import { Duplex } from "node:stream";
import { runInNewContext } from "node:vm";

const origin = "https://intentos.challoner.dev";
const source = await readFile(new URL("../tools/pages-worker.js", import.meta.url), "utf8");
function harness() {
  const sent = [], dials = [], writes = [];
  const server = new EventTarget();
  Object.assign(server, { readyState: 1, accept() {}, send(bytes) { sent.push([...bytes]); } });
  const worker = runInNewContext(source.replace('import { connect } from "cloudflare:sockets";', "")
    .replace("export default {", "({").replace(/};\s*$/, "})"), {
    Uint8Array, DataView, ArrayBuffer, URL, TextDecoder, setTimeout, clearTimeout,
    WebSocketPair: class { 0 = {}; 1 = server; },
    Response: class { static json = Response.json; constructor(_, options) { this.status = options.status; } },
    connect(options) {
      dials.push(options);
      return { opened: Promise.resolve(), closed: new Promise(() => {}), close: async () => {},
        readable: new ReadableStream(), writable: new WritableStream({ write(bytes) { writes.push(Buffer.from(bytes)); } }) };
    },
  });
  const get = (headers) => worker.fetch(new Request(origin + "/wisp/", { headers }));
  const send = (type, bytes) => server.dispatchEvent(new MessageEvent("message", { data: Uint8Array.from([type, 1, 0, 0, 0, ...bytes]).buffer }));
  return { get, sent, dials, writes, send, close: () => server.dispatchEvent(new Event("close")) };
}

function hello(servername) {
  return new Promise((ok) => {
    const socket = new Duplex({ read() {}, write(bytes, _, done) { ok(bytes); done(); } });
    const client = connect({ socket, servername });
    client.once("error", () => {});
    socket.once("finish", () => client.destroy());
  });
}

test("Pages restricts upgrades to the production desk", async () => {
  const h = harness();
  assert.ok((await h.get().json()).sites.includes("www.debian.org"));
  assert.equal(h.get({ Upgrade: "websocket", Origin: "https://other.test" }).status, 403);
  assert.equal(h.get({ Upgrade: "websocket" }).status, 403);
});

test("Pages dials only when a TLS ClientHello matches the approved host", async (t) => {
  const h = harness();
  t.after(h.close);
  assert.equal(h.get({ Upgrade: "websocket", Origin: origin }).status, 101);
  const open = (host) => h.send(1, [1, 187, 1, ...Buffer.from(host)]);
  open("other.test");
  assert.equal(h.sent.at(-1)[5], 0x48);
  open("www.debian.org");
  h.send(2, await hello("other.test"));
  assert.equal(h.sent.at(-1)[5], 0x48);
  open("www.debian.org");
  const bytes = await hello("www.debian.org");
  h.send(2, bytes.subarray(0, 40));
  assert.equal(h.dials.length, 0);
  h.send(2, bytes.subarray(40));
  await new Promise((ok) => setImmediate(ok));
  assert.equal(h.dials.length, 1);
  assert.equal(h.dials[0].hostname, "www.debian.org");
  assert.equal(h.dials[0].port, 443);
  assert.deepEqual(h.writes, [bytes]);
});
