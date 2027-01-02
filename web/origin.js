// The small icon beside most things: who or what made it, and everything that has happened to it since.
import { $, clock, draw, el, face, icon, isAgent, nameOf, whois } from "./ui.js";
import { P, past, say } from "./platform.js";

const made = (id) => (id === "policy" ? ["rule", "shield", "Decided by a rule"] : id === "service_setup" ? ["setup", "box", "Came with the demo"]
  : isAgent(id) ? ["agent", "spark", `Made by an agent, ${nameOf(id)}`] : ["person", "person", `Made by a person, ${nameOf(id)}`]);

/** `by` made `object`. `part` narrows an artifact's history to one of its blocks. */
export function origin(object, by, { part, what = "this", cell } = {}) {
  const [kind, glyph, title] = made(by);
  return el("button", { type: "button", className: `origin ${kind}`, title: `${title}. See its history.`, data: { key: `origin-${object}${part ?? ""}` }, aria: { label: `${title}. See the history of ${what}.` },
    onclick: (e) => { e.stopPropagation(); show(e.currentTarget, object, by, part, cell); } }, icon(glyph, 12));
}

const when = (micros) => { const d = new Date(micros / 1000); return `${d.toDateString() === new Date().toDateString() ? "" : `${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, `}${clock(micros)}`; };

async function show(at, object, by, part, cell) {
  const box = $("origin"), r = at.getBoundingClientRect(), agent = isAgent(by);
  box._key = null;
  const head = [
    el("header", {}, face(by, "small"), el("div", {}, el("h3", {}, agent ? `${part ? "Last written" : "Made"} by ${nameOf(by)}, an agent` : by === "policy" ? "Decided by a rule" : by === "service_setup" ? "Came with the demo" : `${part ? "Last written" : "Made"} by ${nameOf(by)}`),
      agent && el("p", { className: "soft" }, `It acts for ${nameOf(whois(by).represents ?? whois(by).owner)} within its delegated permissions.`))),
  ];
  box.replaceChildren(...head, el("p", { className: "soft" }, "Reading its history…"));
  if (!box.matches(":popover-open")) box.showPopover();
  const place = () => {
    const w = box.offsetWidth, h = box.offsetHeight;
    box.style.left = `${Math.max(10, Math.min(r.left - 12, innerWidth - w - 10))}px`;
    box.style.top = `${r.bottom + 8 + h < innerHeight ? r.bottom + 8 : Math.max(10, r.top - h - 8)}px`;
  };
  place();
  const ask = (box._ask = Symbol()), got = await past(object, cell);
  if (box._ask !== ask) return;
  const list = (got.answer ?? []).filter((e) => !part || e.payload?.block === part || e.type === "desk.artifact_made");
  draw(box, [object, part, list.length, P.person], () => [
    ...head,
    !got.ok ? el("p", { className: "error" }, got.code === "not_found" ? `${nameOf(P.person)} can't see its history.` : "No node could read its history just now.")
      : el("ol", { className: "past" }, ...list.map((e) => {
        const seeded = e.actor === "service_setup", who = seeded ? e.payload?.by ?? e.payload?.author ?? e.payload?.drafted_by ?? e.actor : e.actor;
        return el("li", {}, face(e.type === "desk.record_auto_approved" ? "policy" : who, "tiny"), el("div", {}, el("b", {}, seeded ? (who === e.actor ? "Set up with the demo" : `Set up with the demo, as ${nameOf(who)}'s`) : say(e)),
          el("span", { className: "soft" }, `${when(e.at)}${e.for ? `, for ${nameOf(e.for)}` : ""}. Log slot ${e.slot}, rules version ${e.policy}.`),
          el("details", {}, el("summary", {}, "Log entry"), el("pre", {}, JSON.stringify({ command: e.command, type: e.type, actor: e.actor, payload: e.payload }, null, 1)))));
      })),
  ]);
  place();
}
