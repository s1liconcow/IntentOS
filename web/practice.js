import { el, icon } from "./ui.js";
import { P, onChange } from "./platform.js";
import { simulate, journeys, procedures } from "./rehearsal.js";

// No desktop controls, scheduler, persistent keys or storage in this mode.
export function showPractice() {
  const n = journeys.length;
  const status = el("p", { role: "status" }, "Starting the temporary company");
  const count = el("b", { id: "verified" }, "0 / " + n);
  const bar = el("progress", { max: n, value: 0, aria: { label: "Journeys verified" } });
  const run = el("button", { className: "primary", disabled: true }, "Run all " + n);
  const controls = el("div", { className: "acts" }, run);
  const cards = new Map();
  const sections = [...new Set(journeys.map((j) => j.area))].map((area) =>
    el("section", {}, el("h2", {}, area), journeys.filter((j) => j.area === area).map((j) => {
      const detail = el("details", {}, el("summary", {}, el("small", {}, String(j.id).padStart(2, "0")), j.name),
        el("p", { className: "soft" }, procedures[j.id] ? "Department simulation · " + procedures[j.id].label : "App workflow"),
        el("p", {}, "Evidence to look for in production"), el("p", { className: "soft" }, j.proof));
      cards.set(j.id, detail);
      return detail;
    })));
  const shell = el("div", { id: "practice" }, el("div", {},
    el("div", { className: "world-heading" }, el("b", { className: "acts" }, icon("world", 22), "IntentOS  /  Halden Rowe"),
      el("span", { className: "world-state" }, "Temporary company")),
    el("h1", {}, "Company rehearsal"),
    el("p", {}, "Follow a hire through their last day, settle invoices, release an app and check every department’s work. Each step uses a signed demo identity, including the people who approve decisions."),
    el("p", { className: "soft" }, "External responses are simulated. No money, messages or company data leave this tab. Keep it open for a few minutes. Reloading discards the run."),
    el("div", { className: "practice-status" }, el("div", { className: "world-heading" }, count, controls), bar, status),
    el("div", { className: "practice-grid" }, sections)));
  document.body.classList.add("practicing");
  document.body.append(shell);
  let started = false;
  onChange(() => {
    if (started) return;
    run.disabled = !P.ready || !!P.failed;
    status.textContent = P.failed || (P.ready ? "Ready to run against two Linux nodes" : P.boot.text);
  });
  run.onclick = async () => {
    if (started || !P.ready) return;
    started = true;
    run.disabled = true;
    run.textContent = "Running…";
    status.textContent = "Opening a role and checking pre-hire restrictions…";
    const who = Object.fromEntries(Object.entries(P.who).filter(([key]) => !key.includes("@")).map(([key, value]) => [key.split("_")[1], value]));
    try {
      const report = await simulate({ client: P.client, who }, (r) => {
        const card = cards.get(r.id);
        const { actor, name, cell, slot, id } = r.receipt;
        card.dataset.verified = "yes";
        card.prepend(el("p", {}, r.evidence), el("code", {}, [r.object, actor + " · " + name, cell + " · slot " + slot, id].join("\n")));
        count.textContent = ++bar.value + " / " + n;
        status.textContent = r.name + " · " + r.evidence;
      });
      const href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }));
      controls.replaceChildren(el("a", { href, download: "intentos-receipts.json" }, "Download receipts"));
      status.textContent = "All journeys verified. Expand a row to inspect its evidence.";
      shell.dataset.result = "passed";
    } catch (e) {
      status.textContent = "Stopped after " + bar.value + " checks. " + e.message;
      shell.dataset.result = "failed";
    }
    controls.append(el("button", { onclick: () => location.reload() }, "Start over"));
  };
}
