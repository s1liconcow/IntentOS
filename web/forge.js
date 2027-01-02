import { draw, el, nameOf, whois } from "./ui.js";
import { P, DESK, appOf, run } from "./platform.js";
import { openWindow } from "./os.js";
import { commandButton, receiptOf } from "./parts.js";
import { openApp } from "./thin.js";
import { origin } from "./origin.js";
import { assignments, btn, choose, delegate, field, jobState, messageForm, schedule, workersFor } from "./jobs.js";
import { download } from "./public.js";
import { bundle } from "./git.js";

const project = () => "proj_" + whois(P.person).cost_center;
const history = (app) => P.forge.filter((c) => c.app === app);
const main = (app) => history(app).find((c) => c.merged_by);
const tip = (app, branch) => history(app).find((c) => c.branch === branch);
const input = (value, maxLength = 40) => el("input", { value, maxLength, required: true });
const details = (title, value, open = false) => el("details", { open }, el("summary", {}, title), el("pre", {}, value));
const pretty = (text) => JSON.stringify(JSON.parse(text), null, 2);
const status = (c) => c.merged_by ? "Merged" : c.blocked ? "Changes requested" : c.failure ? "Failed" : c.output ? "Passed" : "Awaiting build";
const build = (commit) => ({ project: project(), resource: "compute", amount: 1, commit });
const workers = () => choose(workersFor("commit_code").map((a) => [a.id, a.name]));

const example = `// Return an app manifest. Throw to fail the build.
let fields = [
  #{ id: "what", label: "Request", type: "text" },
  #{ id: "lead", label: "Lead", type: "person" },
  #{ id: "due", label: "Due", type: "date" }
];
if fields.len < 3 { throw "Missing fields"; }
#{
  name: "Requests", tagline: "From intake to delivery",
  icon: "box", accent: "#83b6ca",
  kinds: [#{
    id: "request", name: "Request", title: "what",
    fields: fields, stages: ["New", "Approved", "Done"],
    steps: [
      #{ from: "New", to: "Approved", label: "Approve", approve: true },
      #{ from: "Approved", to: "Done", label: "Deliver" }
    ]
  }],
  views: [#{ type: "board", kind: "request", title: "Queue" }]
}`;

function editor(state, go) {
  const owned = P.apps.filter((a) => a.owner === P.person);
  const select = choose([["", "New app"], ...owned.map((a) => [a.id, a.draft.name + " · v" + a.draft_version])]);
  const previous = state.previous;
  const app = input(previous?.app ?? "app_requests"), branch = input(previous?.branch ?? "intake");
  const message = input(previous ? "Revise proposal" : "Create an intake queue", 200);
  const source = el("textarea", { spellcheck: false, required: true, maxLength: 16000, rows: 13, value: previous?.source ?? example });
  const agent = workers(), note = el("p", { className: "error", aria: { role: "alert" } });
  const base = el("div");
  // Pin both app version and branch head when editing starts.
  const heads = P.forge.slice();
  const set = () => {
    const a = owned.find((a) => a.id === select.value);
    app.disabled = !!a;
    app.value = a?.id ?? previous?.app ?? "app_requests";
    base.replaceChildren(details("app.json · build input", JSON.stringify(a?.draft ?? {}, null, 2)));
    source.value = previous?.app === app.value ? previous.source : !a ? example : `// Extend the first record type without changing existing data.
let fields = app.kinds[0].fields;
for f in fields {
  if f.id == "reference" { throw "Reference already exists"; }
}
app.kinds[0].fields.push(#{ id: "reference", label: "Reference", type: "text", optional: true });
app`;
    message.value = previous?.app === app.value ? "Revise proposal" : a ? "Add a reference field" : "Create an intake queue";
  };
  select.value = owned.find((a) => a.id === (previous?.app ?? state.app))?.id ?? "";
  select.onchange = set;
  set();
  async function submit(e) {
    e.preventDefault();
    const repo = app.value.trim(), ref = branch.value.trim();
    const parent = heads.find((c) => c.app === repo && c.branch === ref) ?? heads.find((c) => c.app === repo && c.merged_by);
    const body = { app: repo, branch: ref, version: owned.find((a) => a.id === select.value)?.draft_version ?? 0,
      parent: parent?.oid ?? "", source: source.value, message: message.value.trim() };
    const result = e.submitter.value === "delegate"
      ? await delegate(agent.value, body.message, "desk.commit", body, { project: project() })
      : await run(DESK, "desk.commit", body, { what: "Commit to " + ref, place: "forge" });
    if (result?.ok) { state.app = repo; state.selected = null; go("changes"); }
    else note.textContent = result?.receipt?.why ?? "";
  }
  return el("form", { className: "content", onsubmit: submit },
    el("h3", {}, "Propose a change"), el("p", { className: "soft" }, "Code and reviews are visible to colleagues. Keep private data out of the repository."),
    el("div", { className: "form" }, field("Starting point", select), field("Repository", app), field("Feature branch", branch)),
    base, field("build.rhai", source),
    el("small", {}, "Return a manifest from the app object or build one from scratch. Each run has 25,000 operations, no I/O and costs one compute second."),
    field("Commit message", message), field("Delegate to", agent),
    el("div", { className: "acts" }, el("button", { className: "primary", value: "delegate", disabled: !agent.options.length }, "Delegate commit and build"),
      el("button", { value: "self" }, "Commit myself")), note);
}

// Compare structures by key so serialization order never looks like a change.
function diff(a, b, path = "app") {
  if (a === b) return [];
  if (a && b && typeof a === "object" && typeof b === "object") {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => diff(a[k], b[k], path + "." + k));
  }
  return [path + "\n" + (a === undefined ? "" : "- " + JSON.stringify(a) + "\n") + (b === undefined ? "" : "+ " + JSON.stringify(b))];
}

function summary(manifest) {
  return el("section", { className: "outcome" },
    el("h4", {}, manifest.name), el("p", { className: "soft" }, manifest.tagline),
    manifest.kinds.map((kind) => el("div", {},
      el("p", {}, el("b", {}, kind.name), " · ", kind.fields.map((f) => f.label).join(", ")),
      el("p", { className: "soft" }, kind.stages.join(" · ")),
      (kind.steps ?? []).filter((s) => s.approve).map((s) => el("p", {}, "Approval required · ", s.from, " → ", s.to)))));
}

function change(c, state, go) {
  const repo = history(c.app), live = appOf(c.app), owner = c.owner === P.person;
  const head = tip(c.app, c.branch)?.id === c.id;
  const note = el("textarea", { rows: 2, placeholder: "Leave a review", maxLength: 1000, aria: { label: "Review note" } });
  const review = (changes) => run(DESK, "desk.review", { commit: c.id, note: note.value, changes }, { what: "Review change", place: "forge" });
  const builds = schedule(), agent = workers();
  const output = c.output && JSON.parse(c.output);
  const patch = output && diff(JSON.parse(c.base), output).join("\n") || "No changes";
  const error = el("p", { className: "error" });
  return el("section", { className: "content revision" },
    el("div", { className: "acts" }, el("h3", {}, c.app), btn("Download Git bundle", async () => {
      try { download(c.app + ".bundle", await bundle(repo)); } catch (e) { error.textContent = e.message; }
    })), error,
    el("p", { className: "soft" }, `${c.branch} → main · ${main(c.app)?.oid.slice(0, 9) ?? "first proposal"}`),
    el("article", { className: "card" }, el("h3", {}, c.message, " ", origin(c.id, c.author, { what: c.message })),
      el("p", {}, `${nameOf(c.author)} for ${nameOf(c.owner)} · ${new Date(c.created * 1000).toLocaleString()}`),
      el("code", {}, c.oid), el("b", { className: c.failure ? "error" : "build-state" }, status(c), ` · ${c.builds} ${c.builds === 1 ? "build" : "builds"}`),
      c.failure && el("pre", { className: "error" }, c.failure),
      output && summary(output),
      details("build.rhai", c.source), details("app.json", pretty(c.base)),
      output && details("Generated changes", patch, c.version > 0),
      c.output && details("Build output", pretty(c.output))),
    owner && el("div", { className: "acts" },
      btn("Edit on branch", () => { state.previous = c; go("editor"); }),
      !c.merged_by && btn("Run build", () => run(DESK, "desk.build", build(c.id), { what: "Run build", place: "forge" }))),
    owner && !c.merged_by && el("details", {}, el("summary", {}, "Schedule this build"),
      el("form", { className: "form", onsubmit: async (e) => {
        e.preventDefault();
        if ((await delegate(agent.value, "Build " + c.oid.slice(0, 9), "desk.build", build(c.id), builds.read()))?.ok) go("jobs");
      } }, field("Agent", agent), builds.fields, el("button", {}, "Review schedule"))),
    c.reviews.map((r) => el("p", {}, el("b", {}, nameOf(r.author), r.changes ? " requested changes" : " commented"), " · ", r.note)),
    !c.merged_by && head && [note, el("div", { className: "acts" }, btn("Comment", () => review(0)), btn("Request changes", () => review(1)),
      c.output && !c.blocked && commandButton({ label: "Merge to main", may: c.may["desk.merge"], key: "merge",
        cell: DESK, name: "desk.merge", body: { commit: c.id, oid: c.oid }, what: "Merge " + c.message, place: "forge" }))],
    c.blocked === 1 && el("small", {}, "Push a new commit to address the review."),
    c.merged_by && el("p", {}, `Merged by ${nameOf(c.merged_by)}. `, live && btn(live.live_version === live.draft_version ? "Open app" : "Review draft", () => openApp(c.app, live.live_version !== live.draft_version))));
}

export function openForge(page = "changes", repo) {
  const w = openWindow("forge", { title: "Forge", glyph: "git", accent: "#86c2a6", wide: 2 }, () => {
    const tabs = el("div", { className: "tabs" }), content = el("div", { className: "content" }), state = {};
    const go = (tab) => {
      if (tab !== "editor") state.previous = null;
      state.tab = tab;
      content._key = null;
      w.update();
    };
    return { body: el("div", { className: "body forge" }, tabs, content), go, target(app) {
      state.person = P.person;
      state.app = app;
      state.previous = null;
    }, update() {
      // openWindow calls update before returning its window.
      if (!state.tab) return;
      if (P.person !== state.person) Object.assign(state, { person: P.person, previous: null, selected: null, app: null });
      receiptOf(w);
      draw(tabs, state.tab, () => [[["changes", "Changes"], ["editor", "New branch"], ["jobs", "Assignments"]].map(([id, label]) =>
        btn(label, () => go(id), "tab" + (state.tab === id ? " current" : ""))), btn("Issues", () => openApp("app_fleet").showKind("issue"), "tab")]);
      if (state.tab === "editor") return draw(content, ["editor", P.person], () => editor(state, go));
      if (state.tab === "jobs") {
        draw(content, ["jobs", P.person, P.channels.map((c) => c.id), P.principals.map((p) => p.state)], () => [
          messageForm(), el("h3", {}, "Your assignments"),
          el("small", {}, "The desk runs due work while open and resumes on reload. Missed intervals are coalesced. A refusal pauses retries for this session."),
          el("div", { className: "content queue" })]);
        draw(content.querySelector(".queue"), jobState(), () => P.jobs.length ? assignments() : el("p", { className: "empty" }, "No assignments yet. Delegate a build, a reminder or a new app record."));
        return;
      }
      draw(content, ["changes", state.selected, P.forge, P.person, P.jobs, P.apps.map((a) => [a.id, a.live_version, a.draft_version])], () => {
        const c = P.forge.find((r) => r.id === state.selected) ?? P.forge[0];
        const pending = P.jobs.find((j) => !j.cancelled && j.remaining && j.command === "desk.commit");
        return [pending && btn("Waiting for " + nameOf(pending.agent) + " · See assignment", () => go("jobs")),
          !c ? el("article", { className: "card" }, el("h3", {}, "Build an app from a branch"),
            el("p", {}, "Start a repository or extend an app you own. An agent can commit and test the change. IT or the chief executive reviews the result before publication."),
            el("div", { className: "acts" }, btn("Start a branch", () => go("editor"), "primary"))) :
            el("div", { className: "repo" }, el("nav", { aria: { label: "Commit history" } }, P.forge.map((r) =>
              el("button", { type: "button", aria: { pressed: String(r === c) }, onclick: () => { state.selected = r.id; go("changes"); } },
                el("small", {}, r.app, " / ", r.branch), el("b", {}, r.message), el("small", {}, r.oid.slice(0, 8), " · ", status(r))))), change(c, state, go))];
      });
    } };
  });
  if (repo) w.target(repo);
  w.go(page);
  return w;
}
