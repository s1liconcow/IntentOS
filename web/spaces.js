// The building. Each department has a floor with its own apps, and the executive floor looks over all of them.
// A floor is a place to work, not a wall: what someone sees there is still up to the rules.
import { receiptOf } from "./parts.js";
import { agentOn, choose, handOver, isWorking } from "./benches.js";
import { P, appOf, kindOf } from "./platform.js";
import { PEOPLE, SPECIALISTS } from "./seed.js";
import { openWindow, room, enter } from "./os.js";
import { openApp, steps } from "./thin.js";
import { draw, el, face, icon, nameOf } from "./ui.js";

/** `lead` is what opens the first time someone goes there. `own` are apps that aren't thin apps. */
export const SPACES = [
  { id: "exec", floor: 52, name: "Executive", lead: "building", channel: "chan_leadership" },
  { id: "finance", floor: 47, name: "Finance", lead: "app_match", channel: "chan_finance" },
  { id: "sales", floor: 45, name: "Sales", lead: "app_quote", channel: "chan_sales" },
  { id: "people", floor: 41, name: "People", lead: "app_planner", channel: "chan_people" },
  { id: "marketing", floor: 38, name: "Marketing", lead: "app_copy", channel: "chan_marketing" },
  { id: "platform", floor: 34, name: "Engineering", lead: "app_hunt", channel: "chan_engineering" },
];
export const spaceNow = () => SPACES.find((s) => s.id === room.at);
/** The floor an app is on. One that doesn't say is on the executive floor. */
export const spaceOf = (m) => (SPACES.some((s) => s.id === m?.team) ? m.team : "exec");

const waitsOn = (r) => kindOf(r)?.steps?.find((s) => s.approve && s.from === r.stage);
/** What the person acting now could sign off on a floor. */
export const waitingAt = (id) => P.records.filter((r) => spaceOf(appOf(r.app)?.live) === id && waitsOn(r) && r.may["desk.approve"].allow).length;

const been = new Set(["exec"]);
/** Takes the lift. The first time on a floor, its main app is open. */
export function visit(id) {
  enter(id);
  const s = spaceNow();
  if (been.has(id) || !P.ready) return;
  been.add(id);
  s.lead.startsWith("app_") ? openApp(s.lead) : openBuilding();
}

// ---------- the whole building, from the top

export const openBuilding = () => openWindow("building", { title: "Across the building", glyph: "view", accent: "#e8925a", wide: 1, space: "exec" }, (w) => {
  const box = el("div", { className: "body building" });
  return { body: box, update() {
    receiptOf(w);
    const cases = P.cases.map((c) => ({ c, r: P.records.find((r) => r.id === c.id) })).filter((x) => x.r && kindOf(x.r)), open = cases.filter(({ r }) => waitsOn(r));
    const todo = open.filter(({ c, r }) => c.findings && agentOn(r)), ready = open.filter(({ c }) => !c.findings), busy = cases.filter(({ r }) => isWorking(r.id));
    draw(box, [P.person, P.ready, cases.map(({ c, r }) => [c.version, r.stage, r.may, isWorking(r.id)]), SPACES.map((s) => waitingAt(s.id))], () => {
      if (!cases.length) return el("p", { className: "empty" }, P.ready ? `${nameOf(P.person)} can't see any department's work.` : "The departments' work appears when the first node is up.");
      const n = (k, one, many) => `${k} ${k === 1 ? one : many}`;
      return [
        el("div", { className: "row" }, el("p", {}, el("b", {}, `${n(todo.length, "case", "cases")} with something to fix, ${ready.length} ready to sign off.`), el("br"), el("span", { className: "soft" }, "Agents try things and engines check them. A person decides.")),
          todo.length > 0 && el("button", { type: "button", className: "primary", disabled: todo.length === busy.length, data: { key: "all" }, onclick: () => todo.forEach(({ r }) => handOver(r, kindOf(r).engine)) }, icon("spark", 16), busy.length ? `${busy.length} being worked on` : "Hand everything to the agents")),
        ...SPACES.slice(1).map((s) => {
          const mine = cases.filter(({ r }) => spaceOf(appOf(r.app).live) === s.id), head = PEOPLE.filter((p) => p.cost_center === s.id).sort((a, b) => b.approval_limit - a.approval_limit)[0];
          return el("section", {}, el("header", {}, el("button", { type: "button", className: "storey", data: { key: `go-${s.id}` }, onclick: () => visit(s.id) }, el("b", {}, String(s.floor)), el("span", {}, s.name)), el("span", { className: "soft" }, `${head.name} and ${nameOf(SPECIALISTS[s.id].id)}`)),
            el("ul", {}, ...mine.map(({ c, r }) => {
              const m = appOf(r.app).live, kind = kindOf(r), done = !waitsOn(r);
              return el("li", {}, el("button", { type: "button", className: "line", data: { key: `case-${r.id}` }, onclick: () => { choose(r.app, r.id); openApp(r.app); } }, el("span", { className: "glyph", style: { "--app": m.accent } }, icon(m.icon, 20)), el("span", {}, el("b", {}, r.title), el("small", {}, `${m.name}. ${c.steps[0].said.replace(/\b(person|agent)_\w+/g, nameOf)}`))),
                isWorking(r.id) ? el("span", { className: "busy" }, face(agentOn(r), "tiny"), "Working") : done ? el("span", { className: "soft" }, r.stage) : c.findings ? el("span", { className: "todo" }, `${c.findings} to fix`) : steps(r, kind, m, "building", true));
            })));
        }),
      ];
    });
  } };
});
