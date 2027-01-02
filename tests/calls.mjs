// A three-way call with real media streams. Chromium supplies a synthetic camera and mic.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { newId } from "../web/client.js";
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url)("playwright");
const url = process.env.URL ?? "http://localhost:8787/";
const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
try {
  const room = `${url}#call_${newId()}`;
  const errors = [];
  // Static hosting only supports multiple tabs in the same browser context.
  const host = process.env.STATIC ? await browser.newContext() : browser;
  const guests = await Promise.all(["Alex", "Jo", "Kim"].map(async (name, index) => {
    const page = await host.newPage();
    if (process.env.RESTART) await page.addInitScript(() => {
      // Discard trickled candidates from the first negotiation only. The
      // clients must restart ICE without reloading the page or rejoining.
      window.restarts = 0;
      window.RTCPeerConnection = class extends RTCPeerConnection {
        descriptions = 0;
        async setRemoteDescription(desc) {
          await super.setRemoteDescription(desc);
          if (++this.descriptions === 2) window.restarts++;
        }
        async addIceCandidate(candidate) {
          if (this.descriptions > 1) await super.addIceCandidate(candidate);
        }
      };
    });
    if (index === 2) await page.setViewportSize({ width: 375, height: 740 });
    if (process.env.STATIC) await page.route("**/gvc/ping", (route) => route.fulfill({ status: 404 }));
    page.on("pageerror", (e) => { errors.push(String(e)); console.error(name, e); });
    page.setDefaultTimeout(18000);
    await page.route("https://fonts.googleapis.com/**", (route) => route.abort());
    await page.goto(room, { waitUntil: "domcontentloaded" });
    await page.getByLabel("Display name").fill(name);
    assert.equal(await page.evaluate(() => desk.P.store), null);
    return page;
  }));
  const [a, b, c] = guests;
  if (process.env.STATIC) {
    // Supply the static-site ICE fixture without writing credentials to disk.
    const ice = await a.evaluate(() => new Promise((resolve, reject) => {
      const ws = new WebSocket(new URL("./gvc/" + location.hash.slice(1), location.href));
      ws.onmessage = (e) => { resolve(JSON.parse(e.data).ice); ws.close(); };
      ws.onerror = reject;
    }));
    await host.route("**/gvc/ice.json", (route) => route.fulfill({ json: ice }));
  }
  const click = (p, name) => p.getByRole("button", { name, exact: true }).click();
  const snapshot = async (p, name) => {
    if (process.argv[2]) await p.screenshot({ path: process.argv[2] + "/" + name + ".png" });
  };
  await snapshot(a, "call-preview");
  await click(a, "Camera off");
  await click(a, "Mic off");
  await a.getByText("Mic on").waitFor();
  await a.getByText("Camera on").waitFor();
  await click(a, "Join call");
  await a.getByText("Waiting for others", { exact: true }).waitFor();
  for (const p of [b, c]) await click(p, "Join call");
  const connected = (p, n) => p.waitForFunction((n) =>
    document.querySelectorAll('.participant[data-state="connected"]').length === n, n, { polling: 100 })
    .catch(async (e) => {
      console.error(JSON.stringify(await Promise.all(guests.map((g) => g.evaluate(() => ({
        name: document.querySelector("#gvc-name")?.value,
        status: document.querySelector(".gvc-feedback")?.textContent,
        tiles: Array.from(document.querySelectorAll(".participant"), (t) => [t.textContent, t.dataset.state]),
      }))))));
      throw e;
    });
  await Promise.all(guests.map((p) => connected(p, 3)));
  if (process.env.RESTART) {
    for (const p of guests) assert.equal(await p.evaluate(() => window.restarts), 2);
    console.log("ok    WebRTC recovered from lost connection candidates for all three pairs");
  }
  const video = (p, label) => p.waitForFunction((label) =>
    [...document.querySelectorAll(".participant")].some((t) => {
      const v = t.querySelector("video");
      return t.textContent.includes(label) && v.videoWidth > 0 && v.currentTime > 0 && v.getVideoPlaybackQuality().totalVideoFrames > 2 &&
        v.srcObject instanceof MediaStream && v.srcObject.getAudioTracks().some((t) => !t.muted);
    }), label);
  await Promise.all([video(b, "Alex"), video(c, "Alex")]);
  await click(b, "Camera off");
  await click(b, "Mic off");
  await video(a, "Jo");
  for (const p of guests) assert.ok(await p.locator(".participant").evaluateAll((tiles) =>
    tiles.every((tile, i) => tiles.slice(i + 1).every((other) => {
      const a = tile.getBoundingClientRect(), b = other.getBoundingClientRect();
      return a.bottom <= b.top || a.right <= b.left;
    }))));
  await snapshot(a, "group-call");
  await snapshot(c, "call-phone");
  await a.bringToFront();
  await click(a, "Full screen");
  await click(a, "Exit full screen");
  await click(a, "Pin Jo");
  await a.locator(".participant[data-main]", { hasText: "Jo" }).waitFor();
  await click(a, "Pin Jo");
  await click(a, "Gallery");
  await a.locator(".participant[data-main]").waitFor();
  await click(a, "Speaker");
  await a.locator(".gvc-stage:not([data-focus])").waitFor();
  await click(c, "Raise hand");
  await a.locator(".participant", { hasText: "Kim" }).locator(".gvc-hand").waitFor();
  await click(a, "People");
  const row = (name) => a.locator("#gvc-people .gvc-person", { hasText: name });
  await snapshot(a, "call-people");
  await click(row("Kim"), "Lower hand");
  await c.getByRole("button", { name: "Raise hand" }).waitFor();
  await click(row("Jo"), "Mute");
  await click(b, "Mic off");
  await b.getByRole("button", { name: "Mic on" }).waitFor();
  await click(a, "Close panel");
  await click(c, "React");
  await click(c, "👏");
  await a.locator(".gvc-pop", { hasText: "👏" }).waitFor();
  await click(b, "Chat");
  const message = "Milestone <b>review</b>";
  await b.getByLabel("Message everyone").fill(message);
  await click(b, "Send message");
  await a.locator("[data-act=chat] b").waitFor();
  await click(a, "Chat");
  await a.getByText(message, { exact: true }).waitFor();
  assert.equal(await a.locator("#gvc-chat ol b").count(), 0);
  await click(b, "Close panel");
  await click(a, "Close panel");
  console.log("ok    gallery, pin, full screen, host mute, hands, reactions and chat");

  // Chrome's fake device also supplies a simulated display for getDisplayMedia.
  await a.bringToFront();
  await click(a, "Share screen");
  await a.locator(".gvc-share[data-self]:visible").waitFor();
  await a.evaluate(() => { window.display = document.querySelector(".gvc-share[data-self] video").srcObject.getVideoTracks()[0]; });
  await b.waitForFunction(() => {
    const v = document.querySelector(".gvc-share:not([hidden])[data-main] video");
    return v && v.videoWidth > 0 && v.currentTime > 0 && v.getVideoPlaybackQuality().totalVideoFrames > 4;
  });
  await video(b, "Alex");
  await snapshot(b, "call-presenting");
  await click(a, "Stop sharing");
  await b.locator(".gvc-share:not([hidden])").waitFor({ state: "hidden" });
  assert.equal(await a.evaluate(() => window.display.readyState), "ended");
  console.log("ok    simultaneous WebRTC presentation, camera and audio");
  await click(a, "Mic on");
  await click(a, "Camera on");
  assert.equal(await a.locator(".participant video").first().evaluate((v) => v.srcObject.getTracks().length), 0);
  await b.evaluate(() => { window.localTracks = document.querySelector(".participant video").srcObject.getTracks(); });
  await click(b, "Leave");
  assert.equal(await b.evaluate(() => window.localTracks.every((t) => t.readyState === "ended")), true);
  await Promise.all([connected(a, 2), connected(c, 2)]);
  await click(a, "People");
  await click(a, "Enable waiting room");
  await click(a, "Lock meeting");
  await a.getByRole("button", { name: "Unlock meeting" }).waitFor();
  const rejoin = async () => {
    await click(b, "Rejoin");
    await b.getByLabel("Display name").fill("Jo");
    await click(b, "Join call");
  };
  await rejoin();
  await b.getByText("The host has locked this meeting.").waitFor();
  await click(a, "Unlock meeting");
  await a.getByRole("button", { name: "Lock meeting", exact: true }).waitFor();
  await rejoin();
  await b.getByText("Waiting for the host").waitFor();
  assert.equal(await b.locator(".participant:not([data-self])").count(), 0);
  await click(row("Jo"), "Admit");
  await Promise.all(guests.map((p) => connected(p, 3)));
  assert.equal(await b.locator("#gvc-chat li").count(), 0);
  await click(a, "End for everyone");
  await click(a.locator(".gvc-confirm"), "End for everyone");
  await Promise.all(guests.map((p) => p.getByText("The host ended the meeting.").waitFor()));
  assert.deepEqual(errors, []);
  console.log("ok    media cleanup, rejoin, lock, waiting room, admission and end for all");
} finally { await browser.close(); }
