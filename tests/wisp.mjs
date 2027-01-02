// Test the actual Wisp handshake and a controlled upstream without public network access.
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { deskServer } from "../serve.mjs";
import { settings, publicAddress } from "../tools/wisp.mjs";
import { browserNetwork } from "../web/chromium.js";

test("server accepts exact domains and filters DNS results", async () => {
  for (const name of ["*", "127.0.0.1", "foo.localhost", "bad.example:80", "evil.example/"]) {
    assert.throws(() => settings({ INTENTOS_WISP_SITES: name }));
  }
  for (const address of ["127.0.0.1", "169.254.169.254", "10.0.0.1", "192.168.1.1", "172.31.0.1", "0.0.0.0", "100.64.0.1", "224.0.0.1"]) {
    await assert.rejects(publicAddress("example.org", async () => ({ address })));
  }
  assert.equal(await publicAddress("example.org", async () => ({ address: "1.1.1.1" })), "1.1.1.1");
});

test("the desk and gateway must both approve each TLS host", () => {
  let check;
  const sdk = { wispBackend() {}, policyBackend(_, f) { check = f; }, fetchRoutes() {} };
  const { sites } = browserNetwork(sdk, { sites: ["example.org", "a.example.org"] },
    { wisp: "ws://localhost/wisp/", wispSites: ["example.org", "b.example.org"] });
  assert.deepEqual(sites, ["example.org"]);
  const ok = { transport: "tcp", port: 443, name: "example.org" };
  assert.ok(check(ok));
  for (const change of [{ name: "a.example.org" }, { name: "b.example.org" }, { name: undefined }, { port: 80 }, { transport: "udp" }]) {
    assert.equal(check({ ...ok, ...change }), false);
  }
});

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}

test("an empty gateway list disables WebSocket access", async (t) => {
  const server = deskServer(settings({ INTENTOS_WISP_SITES: "" }));
  t.after(() => server.close());
  const origin = await listen(server);
  const ws = new WebSocket(origin.replace("http:", "ws:") + "/wisp/", { origin });
  const [err] = await once(ws, "error");
  assert.match(err.message, /403/);
});

test("Wisp v1 restricts origins, destinations and ports and carries allowed data", { timeout: 8000 }, async (t) => {
  const upstream = createServer(), requests = [];
  upstream.on("connect", (req, socket) => {
    requests.push(req.url);
    if (req.url === "denied.test:443") return socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    socket.write("HTTP/1.1 200 Connection established\r\n\r\n");
    socket.pipe(socket);
  });
  const server = deskServer(settings({ HTTPS_PROXY: await listen(upstream), INTENTOS_WISP_SITES: "example.org,denied.test" }));
  const origin = await listen(server), url = origin.replace("http:", "ws:") + "/wisp/";
  t.after(() => { upstream.close(); server.close(); });
  for (const options of [{}, { origin: "https://untrusted.test" }, { origin, headers: { Host: "untrusted.test" } }]) {
    const denied = new WebSocket(url, options);
    const [err] = await once(denied, "error");
    assert.match(err.message, /403/);
  }
  const ws = new WebSocket(url, { origin });
  t.after(() => ws.terminate());
  const next = async () => (await once(ws, "message"))[0];
  assert.deepEqual([...(await next())], [3, 0, 0, 0, 0, 0, 0, 0, 0]);
  const open = (id, host, port = 443, type = 1) => ws.send(Buffer.from([1, id, 0, 0, 0, type, port & 255, port >> 8, ...Buffer.from(host)]));
  for (const args of [["127.0.0.1"], ["other.test"], ["fake.example.org"], ["example.org", 80], ["example.org", 443, 2]]) {
    open(1, ...args);
    assert.deepEqual([...(await next())], [4, 1, 0, 0, 0, 0x48]);
  }
  assert.deepEqual(requests, []);
  open(1, "denied.test");
  assert.deepEqual([...(await next())], [4, 1, 0, 0, 0, 3]);
  open(2, "example.org");
  assert.deepEqual([...(await next())], [3, 2, 0, 0, 0, 1, 0, 0, 0]);
  assert.deepEqual(requests, ["denied.test:443", "example.org:443"]);
  const data = Buffer.from([2, 2, 0, 0, 0, 42]);
  const returned = new Promise((ok) => ws.on("message", (frame) => { if (frame[0] === 2) ok(frame); }));
  ws.send(data);
  assert.deepEqual(await returned, data);
  ws.send(Buffer.from([4, 2, 0, 0, 0, 2]));
});
