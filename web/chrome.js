import { el, icon, whois } from "./ui.js";
import { ORG, P, browserKernel, ended, health, onChange } from "./platform.js";
import { COMPANY } from "./seed.js";
import { openWindow } from "./os.js";
import { openChromePolicy } from "./graph.js";
import { review } from "./checks.js";
import { allowedSites, managedPolicy } from "./chromium.js";

async function browserIndex() {
  const response = await fetch(new URL("./vendor/browser/index.json", import.meta.url));
  if (!response.ok) throw Error("Could not load the browser configuration.");
  const index = await response.json();
  if (!index.wisp && location.origin === "https://intentos.challoner.dev") {
    const gateway = await fetch("/wisp/", { cache: "no-store" });
    if (gateway.ok) {
      const { sites } = await gateway.json();
      if (Array.isArray(sites)) {
        index.wisp = "wss://intentos.challoner.dev/wisp/";
        index.wispSites = sites;
      }
    }
  }
  return index;
}

const policy = () => ended(P.person) ? null : P.chrome;
export const chromeKey = () => [P.person, P.viewer, policy()?.version, ended(P.person), P.ready, P.failed];
const waiting = () => ended(P.person) ? "Access ended." : P.ready ? "Waiting for Chrome policy…" : health();

export function chromePolicy(w) {
  const current = policy();
  if (!current) return el("p", { className: "empty" }, waiting());
  const { sites, version } = current;
  const gateway = el("p", {}, "Checking web gateway configuration…");
  const machine = el("pre");
  browserIndex().then((index) => {
    const effective = allowedSites(current, index);
    const excluded = sites.filter((host) => !effective.includes(host));
    gateway.textContent = !index.wisp ? "Offline · No web gateway configured." :
      excluded.length ? "The web gateway also blocks " + excluded.join(", ") + "." :
      "Wisp gateway configured · HTTPS only on port 443.";
    machine.textContent = JSON.stringify(managedPolicy(effective, COMPANY, index.wispCA), null, 2);
  }).catch((error) => { gateway.textContent = error.message; });
  const field = el("textarea", { rows: 5, maxLength: 4096, spellcheck: false, autocapitalize: "none", value: sites.join("\n") });
  const change = () => review({ cell: ORG, name: "org.set_chrome", body: { version, sites: field.value },
    what: "Update Chrome policy", place: w.id, label: "Apply policy" });
  return [
    el("section", { className: "rule" }, el("h3", {}, "Managed by ", COMPANY, " · Version ", version),
      el("p", {}, "Sites must be approved here and by the web gateway. Subdomains need their own entry."),
      gateway, el("small", {}, "Changes restart the browser and clear its temporary profile.")),
    whois(P.person).team === "it" ? el("div", { className: "content" },
      el("label", { className: "field" }, "Allowed sites", field, el("i", {}, "One domain per line. Leave blank to block all external sites.")),
      el("div", { className: "row" }, el("button", { type: "button", className: "primary", onclick: change }, "Review changes"),
        el("button", { type: "button", onclick: () => { field.value = sites.join("\n"); } }, "Reset"))) :
      el("section", {}, el("h3", {}, "Allowed sites"), el("ul", { className: "given" }, ...sites.map((host) => el("li", {}, host))),
        !sites.length && el("p", {}, "All external sites blocked."), el("small", {}, "Only IT in the office can change this list.")),
    el("details", { className: "chrome-config" }, el("summary", {}, "Chromium machine policy"), machine),
    el("div", { className: "row" }, el("button", { type: "button", onclick: openChrome }, icon("chrome"), "Open Chrome")),
  ];
}

export function openChrome() {
  return openWindow("chrome", { title: "Chrome", glyph: "chrome", accent: "#8cb7ff", wide: 2 }, make);
}

function make(w) {
  const screen = el("div", { className: "chrome-screen" }), notice = el("p", { aria: { role: "status" } });
  const retry = el("button", { type: "button", hidden: true, onclick: start }, "Restart Chromium");
  const progress = el("div", { className: "chrome-progress" }, icon("chrome", 48), notice, retry);
  const body = el("div", { className: "body chrome" }, screen, progress);
  w.tools.append(el("button", { type: "button", className: "wbtn", onclick: openChromePolicy }, icon("shield", 16), "Policy"));
  let worker, rfb, key, reveal;
  function stop() {
    clearTimeout(reveal);
    w.foot.replaceChildren();
    worker?.terminate();
    worker = null;
    rfb?.disconnect();
    rfb = null;
    screen.replaceChildren();
    delete screen.dataset.ready;
    progress.hidden = false;
  }
  function failed(error) {
    stop();
    notice.textContent = error.message || String(error);
    retry.hidden = false;
  }
  async function start() {
    stop();
    retry.hidden = true;
    const current = policy();
    if (!current) { notice.textContent = waiting(); return; }
    w.foot.replaceChildren(icon("shield", 15), `Managed by ${COMPANY} · Policy v${current.version} · Temporary profile`);
    notice.textContent = "Starting Debian…";
    const guest = worker = new Worker(new URL("./chrome-worker.js", import.meta.url), { type: "module" });
    guest.onerror = (e) => { if (guest === worker) failed(e.message); };
    try {
      const [{ default: RFB }, index] = await Promise.all([import("./vendor/novnc/core/rfb.js"), browserIndex()]);
      if (worker !== guest) return;
      // noVNC's raw channel uses the worker message port, never a public VNC listener.
      const channel = { readyState: "open", binaryType: "arraybuffer", protocol: "",
        onmessage: null, onopen: null, onerror: null, onclose: null,
        send: (bytes) => guest.postMessage(bytes), close() { this.readyState = "closed"; } };
      guest.onmessage = ({ data }) => {
        if (worker !== guest) return;
        if (data.error) return failed(data.error);
        if (data.status) notice.textContent = data.status;
        if (data.ready) {
          screen.dataset.ready = "true";
          progress.hidden = true;
        } else if (data.connected) {
          rfb = new RFB(screen, channel);
          rfb.scaleViewport = true;
          rfb.addEventListener("disconnect", () => { if (worker === guest) failed("The display disconnected."); });
          rfb.addEventListener("connect", () => {
            // Reveal the display even if Chromium stops at a dialog before it requests the start page.
            reveal = setTimeout(() => { progress.hidden = true; }, 60000);
          });
        } else if (data instanceof Uint8Array) channel.onmessage({ data });
      };
      const size = [Math.max(720, screen.clientWidth), Math.max(500, screen.clientHeight)];
      guest.postMessage({ kernel: browserKernel(), policy: current, company: COMPANY, size, index });
    } catch (e) { if (guest === worker) failed(e); }
  }
  // Even a minimized guest must lose access on an identity or policy change.
  function update() {
    const next = JSON.stringify(chromeKey());
    if (key !== next) { key = next; start(); }
  }
  const unsubscribe = onChange(update);
  return { body, update, dispose() { unsubscribe(); stop(); } };
}
