// Run after ./build.sh, with Playwright. Add --online to test HTTPS via the local gateway.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { Duplex } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { gunzipSync } from "node:zlib";
import * as sdk from "../dist/npm/node_modules/unkernel/dist/node.mjs";
import { browserNetwork, managedPolicy, provision, START } from "../web/chromium.js";
import { deskServer } from "../serve.mjs";

const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url)("playwright");
const path = (name) => new URL("../dist/browser/" + name, import.meta.url);
const data = sdk.decodeKwsparse(gunzipSync(await readFile(path("chromium.gz"))));
const desk = process.argv.includes("--online") && deskServer();
let config = {}, origin;
if (desk) {
  await new Promise((ok) => desk.listen(0, "127.0.0.1", ok));
  origin = "http://127.0.0.1:" + desk.address().port;
  const version = (await readdir(path("../web"))).find((name) => name.startsWith("v-"));
  config = await (await fetch(origin + "/" + version + "/vendor/browser/index.json")).json();
  assert.equal(config.wisp, origin.replace("http:", "ws:") + "/wisp/");
}
const { net, sites } = browserNetwork(sdk, { sites: ["example.org"], version: 1 }, config, null, { Origin: origin });
const vm = await sdk.createKernel({ distro: path("debian.erofs"), disks: [new sdk.CowDisk(sdk.SparseBase.fromKwsparse(data))], memoryMiB: 1536, net });

// Only this test launches Chromium with DevTools. Forward the test guest's socket on loopback.
const server = createServer(async (client) => {
  try {
    const guest = Duplex.fromWeb(await vm.connect(9364));
    guest.on("error", () => client.destroy());
    client.on("error", () => guest.destroy());
    client.pipe(guest).pipe(client);
  } catch { client.destroy(); }
});
let browser;
try {
  await provision(vm, managedPolicy(sites, "IntentOS", config.wispCA));
  const proc = await vm.spawn("chromium", ["--headless", "--no-first-run", "--user-data-dir=/tmp/check", "--remote-debugging-port=9364",
    "--disable-gpu", "--disable-background-networking", START], { user: "browser", pty: false });
  const drain = async (stream) => { for await (const chunk of stream) process.stderr.write(chunk); };
  drain(proc.stdout);
  drain(proc.stderr);
  for (let i = 0; ; i++) {
    if (i > 90) throw Error("Guest Chromium did not start");
    if (await vm.fetch("http://localhost:9364/json/version").then((r) => r.ok, () => false)) break;
    await sleep(1000);
  }
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  browser = await chromium.connectOverCDP("http://127.0.0.1:" + server.address().port, { timeout: 90000 });
  const page = browser.contexts()[0].pages()[0];
  await page.waitForFunction(() => document.title.includes("Work bookmarks"));
  const session = await page.context().newCDPSession(page);
  const navigate = async (url) => (await session.send("Page.navigate", { url })).errorText;
  assert.equal(await navigate("http://blocked.example.test/"), "net::ERR_BLOCKED_BY_ADMINISTRATOR");
  assert.equal(await navigate("https://blocked.example.org/"), "net::ERR_BLOCKED_BY_ADMINISTRATOR");
  if (desk) {
    const response = page.waitForResponse("https://example.org/", { timeout: 90000 });
    assert.equal(await navigate("https://example.org/"), undefined);
    assert.equal((await response).status(), 200);
    await page.waitForURL("https://example.org/", { timeout: 90000 });
    assert.equal(await page.title(), "Example Domain");
    console.log("ok    Chromium loaded https://example.org/ via Wisp");
  } else {
    assert.equal(await navigate("https://example.org/"), "net::ERR_NAME_NOT_RESOLVED");
  }
  console.log("ok    Chromium enforced the machine URL policy");
} finally {
  await browser?.close();
  server.close();
  net.close();
  if (desk) desk.close();
  await vm.stop();
}
