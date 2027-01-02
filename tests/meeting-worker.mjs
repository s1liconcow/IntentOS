// Exercise the actual Rust/Wasm module behind the production WebSocket adapter.
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import assert from "node:assert/strict";
import { HostedRoom, initSync } from "../dist/meeting/room.js";

initSync({ module: await readFile("dist/meeting/room_bg.wasm") });
const source = await readFile("tools/meeting-worker.js", "utf8");
class Socket extends EventTarget {
  sent = [];
  accept() {}
  close() { this.closed = true; }
  send(text) { this.sent.push(JSON.parse(text)); }
  receive(data) { this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(data) })); }
}
const worker = runInNewContext(source.replace(/^import .*|^initSync.*$/gm, "")
  .replace("export default", "const worker =").replace("export class", "class")
  + "\n({ worker, Meeting })", {
    HostedRoom, URL, setTimeout, clearTimeout, DurableObject: class {},
    WebSocketPair: class { 0 = this[1] = new Socket(); },
    Response: class { constructor(_, options) { Object.assign(this, options); } },
  });
const room = new worker.Meeting();
const origin = "https://intentos.challoner.dev";
const get = (path, from = origin) => worker.worker.fetch(new Request(origin + "/gvc/" + path, {
  headers: { Origin: from, Upgrade: "websocket" },
}), { ROOMS: { idFromName: (id) => id, get: () => room } });
const link = "call_" + "a".repeat(32);
assert.equal(get("ping").status, 204);
assert.equal(get("bad").status, 404);
assert.equal(get(link, "https://other.test").status, 403);
const join = (name) => {
  const { webSocket: peer, status } = get(link);
  assert.equal(status, 101);
  assert.equal(peer.sent[0].type, "welcome");
  peer.receive({ type: "join", name, devices: { audio: false, video: false } });
  return peer;
};
const a = join("A"), b = join("B");
assert.equal(a.sent.at(-1).room.members.length, 2);
b.receive({ type: "chat", text: "Hi" });
assert.equal(a.sent.at(-1).from, b.sent[0].id);
b.receive({ type: "control", action: "end" });
assert.equal(room.sockets.size, 2);
a.receive({ type: "control", action: "end" });
assert.ok(a.closed && b.closed);
assert.equal(b.sent.at(-1).type, "ended");
assert.equal(room.sockets.size, 0);
const c = join("C");
c.dispatchEvent(new Event("close"));
assert.equal(room.sockets.size, 0);
console.log("ok    Cloudflare room admission, authority, delivery and cleanup");
