// The benches: apps where something gets worked out. A person or an agent tries something, the engine says what it
// makes of it, and nothing can be signed off while it still finds a problem. Every try is a signed command.
import { chart } from "./charts.js";
import { CASES } from "./cases.js";
import { nextMove } from "./crew.js";
import { SPECIALISTS, chanOf, helperOf } from "./seed.js";
import { charge } from "./assist.js";
import { DESK, P, changed, ended, readAs, run } from "./platform.js";
import { clock, el, face, icon, isAgent, nameOf, svg, whois } from "./ui.js";

const usd = (n) => `${n < 0 ? "-" : ""}$${Math.abs(Math.round(n)).toLocaleString("en-US")}`, cash = (c) => `${c < 0 ? "-" : ""}$${(Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
const pct = (bps) => `${Number((bps / 100).toFixed(1))}%`;
const swap = (list, i, v) => list.map((x, n) => (n === i ? v : x));
/** The engine names people by ID. */
const plain = (s) => s.replace(/\b(person|agent)_\w+/g, (id) => nameOf(id));

const chosen = new Map(), jobs = new Map(), typed = new Map(); // by app, by record, and by record and box
export const benchKey = (id) => [chosen.get(id), P.cases.filter((c) => c.app === id).map((c) => [c.id, c.version, c.may]), [...jobs].map(([k, j]) => [k, j.on, j.said]), [...typed].filter(([k]) => /-(on|text)$/.test(k)).map(([k, v]) => (k.endsWith("-text") ? k : [k, v]))];
export const isWorking = (record) => !!jobs.get(record)?.on;
export const choose = (app, record) => chosen.set(app, record);

// ---------- handing a case to an agent

const CHANNEL = { platform: "engineering", people: "people", marketing: "marketing", finance: "finance", sales: "sales" };
/** The department's specialist if the case belongs to its person, and otherwise the owner's own assistant. */
export function agentOn(r) {
  const s = SPECIALISTS[r.cost_center];
  return s?.owner === r.owner && !ended(s.id) ? s.id : ended(helperOf(r.owner)) ? null : helperOf(r.owner);
}
/** Works a case until nothing's left to fix, the agent gives up, or someone stops it. */
export async function handOver(r, engine) {
  const as = agentOn(r), job = { on: true, as, said: null }, memo = {}, asked = P.person;
  if (!as || jobs.get(r.id)?.on) return;
  jobs.set(r.id, job);
  changed();
  const tell = (text) => run(DESK, "desk.post", { channel: whois(as).assists ? chanOf(as) : `chan_${CHANNEL[r.cost_center]}`, text, about: r.id }, { as });
  const go = async () => {
    for (let n = 0; n < 24 && job.on; n++) {
      await new Promise((ok) => setTimeout(ok, n ? 1100 : 500));
      const w = (await readAs(as, "desk.cases"))?.find((c) => c.id === r.id);
      if (!w) return "I can't reach this case.";
      const input = JSON.parse(w.input), output = JSON.parse(w.output);
      if (!w.findings) {
        if (!n) return "There's nothing left to fix. It's waiting for someone to sign it off.";
        await tell(`${r.title}: ${plain(w.steps[0].said)}. I'm done, and it needs a person to sign it off.`);
        return `Done in ${n} ${n === 1 ? "try" : "tries"}. Someone other than ${nameOf(r.owner).split(" ")[0]} has to sign it off.`;
      }
      // Whether a repair was signed off is something this agent has to look up for itself.
      const repaired = engine === "release" && !!(await readAs(as, "desk.records"))?.some((x) => x.app === "app_hunt" && x.stage === "Merged");
      const m = nextMove(engine, input, output, memo, { repaired });
      if (m.stop) return m.stop;
      const stuck = await charge(as, 18_000 + JSON.stringify(input).length * 6);
      if (stuck) return stuck;
      if (!job.on) return "Stopped.";
      const note = `${!n && asked !== r.owner ? `${nameOf(asked).split(" ")[0]} asked me to look at this. ` : ""}${m.note.replace("{name}", nameOf(input.people?.[m.move?.person]?.id))}`;
      const done = await run(DESK, "desk.work", { record: r.id, base: w.version, input: JSON.stringify(m.input), note }, { as });
      if (!done.ok && !/someone changed/.test(done.message)) return `I had to stop. ${done.receipt.why}`;
    }
    return job.on ? "I've tried enough for one go." : "Stopped.";
  };
  job.said = await go();
  job.on = false;
  changed();
}

// ---------- the bench

export function bench(rows, kind, m, id, { steps, origin, nothing }) {
  if (!rows.length) return nothing(kind);
  const r = rows.find((x) => x.id === chosen.get(id)) ?? rows[0], w = P.cases.find((c) => c.id === r.id), job = jobs.get(r.id);
  const open = kind.steps.some((s) => s.approve && s.from === r.stage), may = open && w?.may["desk.work"].allow && !job?.on;
  const send = (base, input, note) => run(DESK, "desk.work", { record: r.id, base, input: JSON.stringify(input), note }, { what: note.replace(/\.$/, ""), place: id });
  const others = rows.length > 1 && el("div", { className: "pick cases", aria: { role: "group", label: `Choose a ${kind.name.toLowerCase()}` } }, ...rows.map((x) => el("button", { type: "button", data: { key: `case-${x.id}` }, aria: { pressed: String(x === r) }, onclick: () => { chosen.set(id, x.id); changed(); } }, x.title)));
  const title = el("div", { className: "subject" }, el("h3", {}, r.title, " ", origin(r.id, r.made_by, { what: r.title })), el("p", { className: "by" }, face(r.owner, "tiny"), `${nameOf(r.owner)}'s ${kind.name.toLowerCase()}. ${r.stage}${r.approved_by ? `, signed off by ${nameOf(r.approved_by)}` : ""}`));
  if (!w) return [others, title, el("p", { className: "empty" }, "There's nothing to work on yet. A real one would bring in its own numbers. Here you can start from the made-up ones."),
    el("button", { type: "button", className: "primary start", data: { key: "start" }, onclick: () => send(0, CASES[kind.engine], "Started from the example") }, "Start from the example")];
  const input = JSON.parse(w.input), output = JSON.parse(w.output), found = output.findings;
  const edit = (change, note) => send(w.version, { ...input, ...change }, note);
  const agent = agentOn(r), key = (k) => `${r.id}-${k}`;
  const view = VIEWS[kind.engine]({ input, output, edit, may, key, r, w });
  const last = w.steps[0];
  return [others, el("div", { className: "bench" },
    el("div", { className: "work" }, title,
      el("div", { className: `status ${w.findings ? "" : "clear"}`, aria: { role: "status" } }, icon(w.findings ? "alert" : "yes", 20), el("b", {}, plain(last.said))),
      found.length > 0 && kind.engine !== "copy" && el("ul", { className: "found" }, ...found.slice(0, 5).map((f) => el("li", {}, plain(f.text))), found.length > 5 && el("li", {}, `And ${found.length - 5} more`)),
      view),
    el("aside", { className: "trail" },
      el("div", { className: "hand" },
        job && (job.on || job.said) && el("div", { className: "says" }, face(job.as, "small"), el("p", { aria: { role: "status" } }, job.on ? `${nameOf(job.as)} is working on it` : job.said)),
        open && (job?.on ? el("button", { type: "button", data: { key: key("stop") }, onclick: () => { job.on = false; changed(); } }, "Stop")
          : w.findings > 0 && agent && el("button", { type: "button", className: "primary", data: { key: key("hand") }, onclick: () => handOver(r, kind.engine) }, icon("spark", 16), `Hand it to ${nameOf(agent)}`)),
        el("div", { className: "acts" }, ...steps(r, kind, m, id))),
      open && !may && !job?.on && el("p", { className: "soft" }, "You can look at this one but not change it."),
      el("h4", {}, "How it got here"),
      el("ol", {}, ...w.steps.map((s, i) => el("li", { className: i ? "" : "now" }, face(s.actor, "tiny"), el("div", {},
        el("p", {}, plain(s.note)), el("p", { className: "ruling" }, icon(s.findings ? "alert" : "yes", 13), plain(s.said)),
        el("small", {}, `${nameOf(s.actor)}${isAgent(s.actor) ? `, for ${nameOf(s.for).split(" ")[0]}` : ""}, ${clock(s.at)}`))))),
      w.version > w.steps.length && el("p", { className: "soft" }, `The latest ${w.steps.length} of ${w.version}.`)))];
}

// ---------- pieces

const figure = (label, value, note, bad) => el("div", { className: bad ? "bad" : "" }, el("span", {}, label), el("strong", {}, value), note && el("small", {}, note));
const figures = (...list) => el("div", { className: "figures" }, ...list.filter(Boolean));
/** A choice that takes effect when it's made. */
const pick = (label, options, now, may, key, go) => el("div", { className: "choice" }, el("span", {}, label), el("div", { className: "pick", aria: { role: "group", label } }, ...options.map(([v, text]) => el("button", { type: "button", disabled: !may, data: { key: `${key}-${v}` }, aria: { pressed: String(v === now) }, onclick: () => v !== now && go(v) }, text))));
/** A number that's sent once the person leaves the box or presses Enter. */
const number = (label, value, may, key, go, unit = "") => {
  const box = el("input", { type: "text", inputMode: "decimal", value, disabled: !may, data: { key }, aria: { label }, onchange: () => { const n = Number(box.value.replace(/[$,%\s]/g, "")); if (Number.isFinite(n) && n >= 0) go(n); else box.value = value; } });
  return el("label", { className: "num-in" }, box, unit);
};
const tick = (label, on, may, key, go, note) => el("label", { className: "tickbox" }, el("input", { type: "checkbox", checked: on, disabled: !may, data: { key }, onchange: (e) => go(e.target.checked) }), el("span", {}, label, note && el("small", {}, note)));
const bar = (share, className = "") => el("span", { className: `meter ${className}` }, el("i", { style: { width: `${Math.max(0, Math.min(100, share * 100))}%` } }));

const VIEWS = {
  // ---------- engineering

  hunt({ input: c, output: o, edit, may, key }) {
    const ran = new Map(o.runs.map((x) => [x.at, x.ok])), change = o.culprit && c.changes[o.culprit - 1], line = c.repair?.line ?? change?.line;
    const state = (n) => (n === o.culprit ? "culprit" : ran.has(n) ? (ran.get(n) ? "fine" : "broken") : n <= o.low ? "clear" : n > o.high ? "after" : "maybe");
    const words = { culprit: "broke it", fine: "ran, and it's fine", broken: "ran, and it's broken", clear: "must be fine", after: "came after the break", maybe: "not ruled out" };
    const fix = el("input", { value: typed.get(key("fix")) ?? c.repair?.text ?? o.source[line] ?? "", disabled: !may, maxLength: 200, data: { key: key("fix") }, aria: { label: `Line ${line + 1}` }, oninput: (e) => typed.set(key("fix"), e.target.value) });
    const tryFix = () => { typed.delete(key("fix")); edit({ at: null, repair: { line, text: fix.value } }, `Changed line ${line + 1}, and ran every test.`); };
    return [
      el("section", {}, el("h4", {}, `${c.changes.length} builds since it last worked`), el("div", { className: "builds" }, ...c.changes.map((x, i) => el("button", { type: "button", className: state(i + 1), disabled: !may, title: `Build ${i + 1}: ${x.says}, by ${nameOf(x.by)}. It ${words[state(i + 1)]}.`, aria: { label: `Run build ${i + 1}, ${words[state(i + 1)]}` }, data: { key: key(`b${i + 1}`) }, onclick: () => edit({ at: i + 1, repair: null }, `Ran build ${i + 1}.`) }, String(i + 1)))),
        el("p", { className: "soft" }, change ? [el("b", {}, `Build ${o.culprit}`), ` by ${nameOf(change.by)}: "${change.says}"`] : "Run any build to see if it has the bug.")),
      el("section", {}, el("h4", {}, o.at === o.head ? "The code now" : `The code in build ${o.at}`), el("ol", { className: "source" }, ...o.source.map((l, i) => el("li", { className: change && i === line ? "hit" : "" }, change && i === line && may ? el("form", { onsubmit: (e) => { e.preventDefault(); tryFix(); } }, fix, el("button", { className: "primary", data: { key: key("run") } }, "Run every test")) : el("code", {}, l))))),
      el("section", {}, el("h4", {}, "Tests"), el("ul", { className: "tests" }, ...o.results.map((t) => el("li", { className: !t.counts ? "off" : t.ok ? "good" : "bad" }, icon(!t.counts ? "none" : t.ok ? "yes" : "close", 15), el("span", {}, t.name), el("small", {}, !t.counts ? "Written later" : t.ok ? "" : t.error ?? `Got ${cash(t.got)}, should be ${cash(t.want)}`))))),
    ];
  },

  release({ input: c, output: o, edit, may, key }) {
    const at = [1, 10, 50], passed = (s) => o.passed.some((p) => p.build === o.build && p.share === s), rate = (n) => `${(n / 10_000).toFixed(n ? 1 : 0)}%`;
    return [
      el("ol", { className: "ladder" }, ...at.map((s, i) => el("li", { className: passed(s) ? "good" : s === c.share && o.verdict === "stop" ? "bad" : s === c.share ? "now" : "" }, el("button", { type: "button", disabled: !may || (i > 0 && !passed(at[i - 1])), data: { key: key(`s${s}`) }, onclick: () => edit({ share: s, minutes: Math.max(5, s === 1 ? 10 : 5) }, `Gave ${o.build} ${s}% of the traffic.`) }, el("strong", {}, `${s}%`), el("span", {}, passed(s) ? "Passed" : s === c.share ? { stop: "Stopped", wait: "Too soon to say", go: "Running" }[o.verdict] : "Not yet"))))),
      el("div", { className: "row" }, pick("Build", c.new.map((b, i) => [i, b.id]), c.trying, may, key("build"), (i) => edit({ trying: i, share: 1, minutes: 10 }, `Switched to ${c.new[i].id}.`)),
        pick("Watch for", [5, 10, 20, 30].map((n) => [n, `${n} min`]), c.minutes, may, key("min"), (n) => edit({ minutes: n }, `Watched for ${n} minutes.`))),
      chart({ title: "Requests that fail", value: rate(o.points.at(-1).new.errors), note: `${o.build} beside ${c.old.id}, which carries the rest. The traffic is pretend.`, rows: o.points.map((p) => ({ label: `${p.minute} min`, new: p.new.errors, old: p.old.errors })), series: [{ name: o.build, key: "new" }, { name: c.old.id, key: "old" }], unit: rate, type: "lines" }),
      figures(figure("Requests it served", o.requests[1].toLocaleString("en-US"), `${o.failed[1].toLocaleString("en-US")} failed`), figure("Worst it could be", `+${pct(Math.max(0, o.most))}`, `The limit is +${pct(c.errors)}`, o.most > c.errors), figure("Slowest requests", `${o.slower > 0 ? "+" : ""}${o.slower}%`, `The limit is +${c.slower}%`, o.slower > c.slower)),
      el("p", { className: "soft" }, `${o.build}: ${c.new[c.trying].says}.`),
    ];
  },

  // ---------- people

  planner({ input: c, output: o, edit, may, key }) {
    const H = c.hours.length, at = (slot) => o.plan.filter((p) => p.slot === slot), who = (i) => c.people[i].id;
    const holds = c.people.flatMap((p, i) => p.holds.map((h) => ({ ...h, person: i, moved: c.moved.some(([a, b]) => a === i && b === h.slot) }))).sort((a, b) => b.moved - a.moved || a.mind - b.mind);
    const helps = (h) => o.fixes.find((f) => f.person === h.person && f.slot === h.slot) ?? o.helps.find((f) => f.person === h.person && f.slot === h.slot);
    const first = (n) => c.candidates[n].name.split(" ")[0];
    return [
      el("div", { className: "scroll" }, el("table", { className: "week" }, el("thead", {}, el("tr", {}, el("th", {}), ...c.days.map((d) => el("th", {}, d)))),
        el("tbody", {}, ...c.hours.map((h, i) => el("tr", {}, el("th", {}, h), ...c.days.map((_, d) => el("td", {}, ...at(d * H + i).map((p) => el("span", { className: `meet c${p.candidate}`, title: `${nameOf(p.id)} asks ${c.candidates[p.candidate].name} about ${p.ask}` }, face(p.id, "tiny"), el("b", {}, first(p.candidate)), el("small", {}, p.ask)))))))))),
      el("section", {}, el("h4", {}, "What could move"), el("ul", { className: "holds" }, ...holds.map((h) => el("li", {}, face(who(h.person), "tiny"), el("span", {}, el("b", {}, h.what), el("small", {}, `${nameOf(who(h.person))}, ${c.days[Math.floor(h.slot / H)]} at ${c.hours[h.slot % H]}. ${["", "Wouldn't mind", "Would mind a little", "Would mind", "Would mind a lot", "Would really rather not"][h.mind]}.`)),
        helps(h) && el("em", {}, o.fixes.length ? "Would fix it" : "Would help"),
        el("button", { type: "button", disabled: !may, aria: { pressed: String(h.moved) }, data: { key: key(`h${h.person}-${h.slot}`) }, onclick: () => edit({ moved: h.moved ? c.moved.filter(([a, b]) => a !== h.person || b !== h.slot) : [...c.moved, [h.person, h.slot]] }, `${h.moved ? "Put back" : "Moved"} ${nameOf(who(h.person))}'s ${h.what.replace(/^[A-Z](?=[a-z])/, (x) => x.toLowerCase())}.`) }, h.moved ? "Moved" : "Ask to move"))))),
      el("p", { className: "soft" }, `${c.rooms} rooms. ${c.candidates.map((x) => `${x.name} is here ${x.days.map((d) => c.days[d]).join(" or ")}`).join(". ")}.`),
    ];
  },

  pay({ input: c, output: o, edit, may, key }) {
    const bad = new Set(o.findings.flatMap((f) => f.who ?? [])), levels = Object.keys(c.bands), rating = ["", "Learning", "Strong", "Outstanding"];
    return [
      el("div", { className: "pool" }, el("span", {}, `${usd(o.cost)} of ${usd(c.pool)}`), bar(o.cost / c.pool, o.cost > c.pool ? "over" : "")),
      el("div", { className: "scroll" }, el("table", { className: "raises" }, el("thead", {}, el("tr", {}, ...["Person", "Rating", "Now", "Raise", "New", "Place in the band"].map((t, i) => el("th", { className: [2, 4].includes(i) ? "num" : "" }, t)))),
        el("tbody", {}, ...levels.flatMap((l) => [el("tr", { className: "group" }, el("th", { colSpan: 6 }, `${l}, ${usd(c.bands[l][0])} to ${usd(c.bands[l][1])}`)), ...c.people.map((p, i) => [p, i]).filter(([p]) => p.level === l).map(([p, i]) => {
          const [low, high] = c.bands[l], spot = (n) => `${Math.max(0, Math.min(100, ((n - low) / (high - low)) * 100))}%`;
          return el("tr", { className: bad.has(i) ? "bad" : "" }, el("td", {}, p.name), el("td", {}, rating[p.rating]), el("td", { className: "num" }, usd(p.salary)), el("td", {}, number(`Raise for ${p.name}, percent`, (c.raises[i] / 100).toString(), may, key(`r${i}`), (n) => edit({ raises: swap(c.raises, i, Math.round(n * 100)) }, `Set ${p.name}'s raise to ${n}%.`), "%")), el("td", { className: "num" }, usd(o.new[i])),
            el("td", {}, el("span", { className: "band", aria: { hidden: "true" } }, el("i", { style: { left: spot(p.salary) } }), el("b", { style: { left: spot(o.new[i]) } }))));
        })])))),
      el("p", { className: "soft" }, `People at the same level with the same rating should be within ${pct(c.apart)} of each other. It compares level and rating, and nothing else about anyone.`),
    ];
  },

  // ---------- marketing

  copy({ input: c, output: o, edit, may, key }) {
    const marks = [...o.findings.filter((f) => f.to > f.from), ...o.proved.map((p) => ({ ...p, kind: "proved", text: `${c.facts[p.fact].says}. ${c.facts[p.fact].source}` }))].sort((a, b) => a.from - b.from || b.to - a.to);
    const words = []; // plain text and marks, in order; a mark inside a long sentence wins over the sentence
    const inner = marks.filter((x) => !(x.kind === "long" && marks.some((y) => y !== x && y.from >= x.from && y.to <= x.to)));
    let at = 0;
    for (const x of inner) { if (x.from < at) continue; words.push(c.text.slice(at, x.from), el("mark", { className: x.kind, title: x.text }, c.text.slice(x.from, x.to))); at = x.to; }
    words.push(c.text.slice(at));
    const writing = typed.has(key("text")), fix = (f) => edit({ text: c.text.slice(0, f.from) + f.fix + c.text.slice(f.to) }, `Changed "${f.says}" to "${f.fix}".`);
    const area = writing && el("textarea", { rows: 12, maxLength: 4000, value: typed.get(key("text")), data: { key: key("text") }, aria: { label: "The copy" }, oninput: (e) => typed.set(key("text"), e.target.value) });
    const stop = () => { typed.delete(key("text")); changed(); };
    return [
      writing ? el("div", { className: "writing" }, area, el("div", { className: "send" }, el("button", { type: "button", className: "primary", data: { key: key("check") }, onclick: () => { const text = area.value; stop(); edit({ text }, "Rewrote it."); } }, "Check it"), el("button", { type: "button", data: { key: key("drop") }, onclick: stop }, "Cancel")))
        : el("div", { className: "page" }, el("p", {}, ...words), may && el("button", { type: "button", data: { key: key("write") }, onclick: () => { typed.set(key("text"), c.text); changed(); } }, icon("pen", 15), "Edit")),
      o.findings.length > 0 && el("ul", { className: "found fixes" }, ...o.findings.map((f, i) => el("li", {}, el("span", {}, f.text), f.fix && may && el("button", { type: "button", data: { key: key(`f${i}`) }, onclick: () => fix(f) }, `Use "${f.fix}"`)))),
      el("section", {}, el("h4", {}, "What we can prove"), el("ul", { className: "facts" }, ...c.facts.map((f, i) => el("li", { className: o.proved.some((p) => p.fact === i) ? "used" : "" }, el("strong", {}, `${(f.value / 100).toLocaleString("en-US")}${f.unit === "percent" ? "%" : ""}`), el("span", {}, f.says, el("small", {}, f.source))))),
        el("p", { className: "soft" }, c.names.map((n) => `${n.name} ${n.agreed ? "has agreed" : "hasn't agreed"} to be named`).join(". "), ".")),
    ];
  },

  mix({ input: c, output: o, edit, may, key }) {
    const most = Math.max(...o.channels.map((x) => x.limit));
    return [
      figures(figure("Spoken for", usd(o.spent), `of ${usd(c.total)}`, o.spent !== c.total), figure("Leads we'd expect", String(o.leads), `The best split brings ${o.most}`, o.leads < o.most * 0.98)),
      el("div", { className: "scroll" }, el("table", { className: "channels" }, el("thead", {}, el("tr", {}, ...["Channel", "What it brought before", "This month", "Leads", "Next lead costs"].map((t, i) => el("th", { className: i > 2 ? "num" : "" }, t)))),
        el("tbody", {}, ...c.channels.map((x, i) => {
          const k = o.channels[i], W = 170, H = 52, lead = (s) => k.a / 1000 * Math.log(1 + s / k.b), top = Math.max(...o.channels.map((y) => y.a / 1000 * Math.log(1 + y.limit / y.b)), ...c.channels.flatMap((y) => y.past.map((p) => p[1]))) * 1.08, X = (s) => 4 + (s / most) * (W - 8), Y = (l) => H - 4 - (l / top) * (H - 8);
          return el("tr", {}, el("td", {}, x.name), el("td", {}, svg("svg", { class: "curve", viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img", "aria-label": `${x.name}: ${x.past.map(([s, l]) => `${usd(s)} brought ${l}`).join(", ")}` }, svg("path", { class: "l1", d: Array.from({ length: 31 }, (_, n) => `${n ? "L" : "M"}${X((k.limit * n) / 30).toFixed(1)} ${Y(lead((k.limit * n) / 30)).toFixed(1)}`).join("") }), ...x.past.map(([s, l]) => svg("circle", { cx: X(s), cy: Y(l), r: 2.2, class: "was" })), svg("circle", { cx: X(c.plan[i]), cy: Y(lead(c.plan[i])), r: 5, class: "here" }))),
            el("td", {}, number(`Budget for ${x.name}`, c.plan[i].toLocaleString("en-US"), may, key(`p${i}`), (n) => edit({ plan: swap(c.plan, i, Math.round(n)) }, `Set ${x.name} to ${usd(n)}.`))), el("td", { className: "num" }, String(k.leads)), el("td", { className: "num" }, usd(k.next)));
        })))),
      el("p", { className: "soft" }, "Small dots are past months. The line is a curve fitted to them, and it stops where the evidence does. The large dot is this plan."),
    ];
  },

  // ---------- finance

  matching({ input: c, output: o, edit, may, key }) {
    const line = (id) => c.bank.find((e) => e.id === id) ?? c.books.find((e) => e.id === id), on = typed.get(key("on")) ?? [], has = (id) => on.includes(id);
    const flip = (id) => { typed.set(key("on"), has(id) ? on.filter((x) => x !== id) : [...on, id]); changed(); };
    const side = (name, ids) => el("div", {}, el("h4", {}, name), ids.length ? el("ul", { className: "entries" }, ...ids.map(line).map((e) => el("li", {}, el("button", { type: "button", disabled: !may, aria: { pressed: String(has(e.id)) }, data: { key: key(e.id) }, onclick: () => flip(e.id) }, el("small", {}, `${e.day}`), el("span", {}, e.text), el("b", {}, cash(e.cents)))))) : el("p", { className: "soft" }, "Nothing left here."));
    const bank = on.filter((id) => o.left.bank.includes(id)), books = on.filter((id) => o.left.books.includes(id));
    const why = { fee: "A bank fee on the way", typo: "Digits swapped", twice: "Paid twice", charge: "The bank's own charge", later: "Still on its way" }, fits = bank.length && books.length ? ["fee", "typo"] : bank.length ? ["twice", "charge"] : books.length ? ["later"] : [];
    const say = (kind) => { typed.delete(key("on")); edit({ claims: [...c.claims.filter((x) => ![...x.bank, ...x.books].some((id) => on.includes(id))), { kind, bank, books }] }, `${[...bank, ...books].map((id) => line(id).text).join(" and ")}: ${why[kind].replace(/^[A-Z](?=[a-z])/, (x) => x.toLowerCase())}.`); };
    return [
      figures(figure("Bank", cash(o.bank)), figure("Books", cash(o.books)), figure("Still unexplained", cash(o.off), null, o.off !== 0)),
      (o.left.bank.length > 0 || o.left.books.length > 0) && el("div", { className: "sides" }, side("On the bank statement, not in the books", o.left.bank), side("In the books, not on the statement", o.left.books)),
      may && o.left.bank.length + o.left.books.length > 0 && el("div", { className: "explain" }, fits.length ? el("span", {}, "What happened?") : el("span", { className: "soft" }, "Choose a line, or one from each side, to explain it."), ...fits.map((k) => el("button", { type: "button", data: { key: key(`why-${k}`) }, onclick: () => say(k) }, why[k]))),
      o.entries.length > 0 && el("section", {}, el("h4", {}, "Entries this adds to the books"), el("ul", { className: "entries done" }, ...o.entries.map((e) => el("li", {}, el("span", {}, [...e.bank, ...e.books].map((id) => line(id).text).join(" and "), el("small", {}, `${why[e.kind]}. Goes to ${e.account}.`)), el("b", {}, cash(e.cents)), may && el("button", { type: "button", className: "quiet", data: { key: key(`undo-${[...e.bank, ...e.books][0]}`) }, onclick: () => edit({ claims: c.claims.filter((x) => String([x.bank, x.books]) !== String([e.bank, e.books])) }, `Took back the explanation for ${line([...e.bank, ...e.books][0]).text}.`) }, "Undo"))))),
      el("details", {}, el("summary", {}, `${o.pairs.length} lines it matched by itself`), el("ul", { className: "entries done" }, ...o.pairs.map((p) => el("li", {}, el("span", {}, line(p.bank).text, el("small", {}, p.books.map((id) => line(id).text).join(" and "))), el("b", {}, cash(line(p.bank).cents)))))),
    ];
  },

  cash({ input: c, output: o, edit, may, key }) {
    return [
      figures(figure(`Chance of going under ${usd(c.floor)}`, pct(o.risk), `The most we accept is ${pct(c.risk)}`, o.risk > c.risk), figure("Tightest week", `Week ${o.worst + 1}`, `${usd(o.low[o.worst])} if things go badly`), figure("Cost of these choices", usd(o.cost))),
      chart({ title: "Money in the bank", value: usd(o.middle.at(-1)), note: `The line is the middle of ${o.plays} runs, and the band holds eight in ten of them. Customers pay as late as they usually do.`, rows: o.middle.map((m, i) => ({ label: `Week ${i + 1}`, middle: m, low: o.low[i], high: o.high[i] })), series: [{ name: "Middle", key: "middle" }], band: ["low", "high"], mark: { at: c.floor, name: "The floor" }, unit: (n, short) => (short ? (n >= 1e6 ? `$${+(n / 1e6).toFixed(1)}M` : `$${Math.round(n / 1000)}K`) : usd(n)), type: "lines" }),
      el("section", {}, el("h4", {}, "What we could do"), el("div", { className: "ticks" }, ...c.levers.map((l, i) => tick(l.says, c.pulled.includes(i), may, key(`l${i}`), (on) => edit({ pulled: on ? [...c.pulled, i] : c.pulled.filter((x) => x !== i) }, `${on ? "Added" : "Took out"} "${l.says}".`), l.cost ? `Costs ${usd(l.cost)}` : "Costs nothing")))),
    ];
  },

  // ---------- sales

  quote({ input: c, output: o, edit, may, key }) {
    const top = o.steps[0].price;
    return [
      figures(figure("They'd pay a year", usd(o.price), `They can spend ${usd(c.budget)}`, o.price > c.budget), figure("We'd keep", pct(o.keeps), `The least we accept is ${pct(c.keep)}`, o.keeps < c.keep)),
      el("ul", { className: "fall" }, ...o.steps.filter((s, i) => !i || s.change).map((s, i) => el("li", {}, el("span", {}, s.name), el("span", { className: "track2" }, el("i", { className: i ? "off" : "", style: { left: `${i ? (s.price / top) * 100 : 0}%`, width: `${((i ? -s.change : s.price) / top) * 100}%` } })), el("b", {}, i ? usd(s.change) : usd(s.price)))),
        el("li", { className: "total" }, el("span", {}, "The quote"), el("span", { className: "track2" }, el("i", { style: { left: 0, width: `${(o.price / top) * 100}%` } })), el("b", {}, usd(o.price)))),
      el("section", {}, el("h4", {}, `What they get, for ${c.sites} sites`), el("div", { className: "ticks" }, ...c.items.map((x, i) => tick(x.name, !c.without.includes(i), may, key(`i${i}`), (on) => edit({ without: on ? c.without.filter((n) => n !== i) : [...c.without, i] }, `${on ? "Put" : "Took"} ${x.name} ${on ? "back in" : "out"}.`), `${usd(x.price)} a site. We keep ${pct(Math.round((1 - x.cost / x.price) * 10_000))}${x.must ? ". They won't sign without it" : ""}`)))),
      el("section", {}, el("h4", {}, "What we ask for, and what we give"), el("div", { className: "row" }, pick("Years", [1, 2, 3].map((n) => [n, String(n)]), c.years, may, key("y"), (n) => edit({ years: n }, `Offered ${n} ${n === 1 ? "year" : "years"}.`)), el("div", { className: "choice" }, el("span", {}, "Extra discount"), number("Extra discount, percent", String(c.extra / 100), may, key("x"), (n) => edit({ extra: Math.round(n * 100) }, `Set the extra discount to ${n}%.`), `% of ${pct(o.earned)} earned`))),
        el("div", { className: "ticks" }, tick("They pay the year in advance", c.advance, may, key("adv"), (on) => edit({ advance: on }, on ? "Asked them to pay in advance." : "Dropped paying in advance."), "3% off, and earns 2% more"), tick("They let us name them", c.reference, may, key("ref"), (on) => edit({ reference: on }, on ? "Asked if we may name them." : "Dropped naming them."), "Earns 3% more"))),
    ];
  },
};
