// Shared by the windows: action buttons, receipts, and the look inside an app.
import { $, draw, el, icon, nameOf } from "./ui.js";
import { P, appOf, run } from "./platform.js";
import { review } from "./checks.js";
import { RULES } from "./rules.js";

// Signing something off is worth a look first. Moving a card along isn't.
const WEIGHTY = new Set(["books.release", "books.file_tax", "desk.exchange", "desk.authorize", "desk.release", "desk.merge", "desk.approve", "desk.publish_app", "books.approve_po"]);
/** A button for a command that policy has already judged. If it's locked, or it signs something off, the checks open first. */
export function commandButton({ label, may, key, ...ask }) {
  const yes = may?.allow, why = may?.because?.map((b) => RULES[b] ?? b).join(". ");
  return el("button", { type: "button", className: yes ? "primary" : "locked", title: yes ? "" : why || "No rule allows this. See why, and who could.", data: { key }, onclick: async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    if (yes && !WEIGHTY.has(ask.name)) await run(ask.cell, ask.name, ask.body, ask);
    else await review({ label, ...ask });
    b.disabled = false;
  } }, !yes && icon("lock", 14), label);
}

/** The strip at the foot of every app window: who you are, and what the platform said last. */
export function receiptOf(w, place = w.id) {
  const r = P.receipts.get(place), waiting = [...P.pending.values()].find((p) => p.place === place);
  draw(w.foot, [P.person, r, waiting?.why, waiting?.what], () => {
    if (waiting) return [el("span", { className: "dot wait" }), el("span", {}, `${waiting.what}. ${waiting.why}`)];
    if (!r) return [el("span", { className: "dot" }), el("span", {}, `Acting as ${nameOf(P.person)}. Every change is signed, judged and logged.`)];
    if (r.ok) return [el("span", { className: "dot good" }), el("span", {}, el("b", {}, r.what), ` by ${nameOf(r.as)}. Saved in ${r.cell} slot ${r.slot} by ${r.node}, ${r.ms} ms.`)];
    return [el("span", { className: "dot bad" }), el("span", { aria: { role: "alert" } }, el("b", {}, "Refused. "), r.why)];
  });
}

export function inspect(id, preview) {
  const a = appOf(id), m = preview || !a.live ? a.draft : a.live, text = JSON.stringify(m, null, 2), lines = text.split("\n").length;
  const fields = m.kinds.reduce((n, k) => n + k.fields.length, 0), money = m.kinds.some((k) => k.amount);
  const engine = m.kinds.find((k) => k.engine)?.engine;
  const uses = ["record.create", "record.view", "record.move", ...(engine ? ["work.run", "work.checked", "work.second_look"] : []), ...(m.kinds.some((k) => k.steps?.some((s) => s.approve)) ? ["record.approve", "record.no_self_approval"] : []), ...(id === "app_crm" ? ["crm.view", "crm.sales_only"] : []), ...(id === "app_hr" ? ["hr.view"] : []), ...(id === "app_fleet" ? ["fleet.view"] : [])];
  sheet(`Inside ${m.name}`, [
    el("div", { className: "split" },
      el("section", {}, el("h3", {}, "What the agent wrote"), el("p", { className: "soft" }, `${lines} lines describing ${fields} fields. Drafted by ${nameOf(a.drafted_by)} for ${nameOf(a.owner)}${a.published_by ? `, published by ${nameOf(a.published_by)}` : ", not published"}.`), el("pre", {}, text)),
      el("section", {}, el("h3", {}, "What it didn't have to write"),
        el("ul", { className: "given" }, ...["Sign-in, and a signature on every request", "Storage, with a second node ready to take over", "A log that shows if anything was altered", ...(engine ? [`The ${engine} engine, a fixed program that works out every case the same way`] : []), ...uses.map((u) => RULES[u])].map((t) => el("li", {}, t))),
        el("p", { className: "soft" }, `The app holds no code and can't add a rule of its own.${money ? " Because it handles money, the platform would refuse it without an approval step." : ""}`))),
  ]);
}
export function sheet(title, content) {
  const d = $("sheet");
  d.replaceChildren(el("header", {}, el("h2", {}, title), el("button", { type: "button", className: "wbtn", aria: { label: "Close" }, onclick: () => d.close() }, "✕")), ...content);
  d.onclick = (e) => { if (e.target === d) d.close(); };
  d.showModal();
}
