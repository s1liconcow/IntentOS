// The made-up company: its people, its agents, and what its shared desk starts with.
import { CASES } from "./cases.js";
import { DRAFTS, LIVE } from "./manifests.js";

export const COMPANY = "Halden Rowe";
const person = (id, name, title, team, cost_center, limit) => ({ id: `person_${id}`, name, title, cost_center, approval_limit: limit * 100, team });
export const PEOPLE = [
  person("victoria", "Victoria Hale", "Chief executive", "exec", "exec", 1_000_000),
  person("ada", "Ada Okafor", "Platform engineer", "eng", "platform", 0),
  person("grace", "Grace Lindqvist", "Platform lead", "eng", "platform", 10_000),
  person("ravi", "Ravi Menon", "VP Engineering", "eng", "platform", 100_000),
  person("mei", "Mei Tanaka", "Controller", "finance", "finance", 50_000),
  person("nadia", "Nadia Haddad", "Head of People", "people", "people", 20_000),
  person("tomas", "Tomas Varga", "Head of Sales", "sales", "sales", 250_000),
  person("lena", "Lena Brandt", "Account executive", "sales", "sales", 0),
  person("imogen", "Imogen Ashby", "Head of Marketing", "marketing", "marketing", 75_000),
  person("theo", "Theo Marsh", "Campaign manager", "marketing", "marketing", 0),
  person("sam", "Sam Idowu", "IT", "it", "it", 0),
];

const reads = ["view_app", "view_tickets", "view_ticket", "view_channel", "view_record", "view_project", "view_policy"];
const works = [...reads, "post_message", "create_record", "move_record", "draft_app", "use_resource", "make_artifact", "suggest_edit"];
const agent = (id, name, title, per_second, scope = works, owner = "nadia") => ({ id: `agent_${id}`, name, title, owner: `person_${owner}`, scope, per_second });
const FLEET = [
  agent("atlas", "Atlas", "Coordinator", 8),
  agent("forge07", "forge-07", "Drafts apps", 6),
  agent("warden03", "warden-03", "Checks drafts against the rules", 6),
  agent("probe21", "probe-21", "Tries to break drafts", 4),
  agent("scribe12", "scribe-12", "Notes, summaries and slides", 6, [...reads, "post_message", "use_resource", "make_artifact", "suggest_edit"]),
];
// One specialist in each department works its cases. It acts for one person there, and it can't add or approve anything.
const tries = [...reads, "post_message", "use_resource", "work_record"];
export const SPECIALISTS = {
  platform: agent("tracer09", "tracer-09", "Hunts bugs, watches releases", 6, tries, "ada"),
  people: agent("planner15", "planner-15", "Plans interviews and raises", 6, tries, "nadia"),
  marketing: agent("quill22", "quill-22", "Checks copy, moves campaign money", 6, tries, "theo"),
  finance: agent("ledger04", "ledger-04", "Matches the bank, watches the cash", 6, tries, "mei"),
  sales: agent("broker18", "broker-18", "Prices deals", 6, tries, "lena"),
};
// Everyone has an assistant of their own. It acts for that person, and nobody else can read what they say to each other.
const helps = [...reads, "post_message", "file_ticket", "auto_approve", "work_record", "use_resource", "make_artifact", "suggest_edit"];
export const HELPERS = [["wren", "victoria"], ["pip", "ada"], ["fern", "grace"], ["otto", "ravi"], ["juno", "mei"], ["iris", "nadia"], ["rook", "tomas"], ["dot", "lena"], ["bee", "imogen"], ["sol", "theo"], ["hex", "sam"]]
  .map(([id, owner]) => ({ id: `agent_${id}`, name: id[0].toUpperCase() + id.slice(1), title: owner === "victoria" ? "Chief of staff" : "Assistant", owner: `person_${owner}`, scope: helps, per_second: 6, assists: true }));
export const AGENTS = [...FLEET, ...Object.values(SPECIALISTS), ...HELPERS];
export const helperOf = (who) => HELPERS.find((h) => h.owner === who)?.id;

export const ACCOUNTS = [
  { id: "9100", name: "Open commitments", book: "commitment", kind: "memo" },
  { id: "9900", name: "Reserve for commitments", book: "commitment", kind: "memo" },
];
export const TEAMS = { exec: "Executive", platform: "Engineering", finance: "Finance", people: "People", marketing: "Marketing", sales: "Sales", it: "IT" };
/** What the platform counts, in the units it counts in: cents, tokens, MB-hours, core-seconds and MB. */
const project = (id, name, cost_center, app, dollars, tokens, memory, compute, storage, earns = 0) => {
  const meter = ([cap, used], unit) => ({ cap: Math.round(cap * unit), used: Math.round(used * unit) });
  return { id: `proj_${id}`, name, cost_center, app: app && `app_${app}`, earns, meters: { dollars: meter(dollars, 100), tokens: meter(tokens, 1e6), memory: meter(memory, 1024), compute: meter(compute, 3600), storage: meter(storage, 1024) } };
};
// Each pair is the month's budget and what's been used: dollars, millions of tokens, GB-hours, processor hours, GB.
export const PROJECTS = [
  project("exec", "Executive office", "exec", null, [60_000, 21_400], [260, 118], [900, 310], [120, 44], [40, 22]),
  project("platform", "Engineering general", "platform", null, [180_000, 96_300], [900, 512], [26_000, 17_900], [3_400, 2_310], [420, 351]),
  project("search", "Search rebuild", "platform", null, [90_000, 38_700], [1_400, 1_322], [14_000, 9_800], [2_600, 1_490], [260, 148]),
  project("finance", "Finance general", "finance", null, [45_000, 17_200], [180, 74], [1_800, 720], [260, 101], [90, 63]),
  project("contracts", "Contract tracker", "finance", "contracts", [120_000, 74_000], [90, 31], [400, 120], [60, 18], [30, 12]),
  project("people", "People general", "people", null, [70_000, 33_900], [240, 97], [1_400, 610], [180, 77], [60, 34]),
  project("kits", "Starter kits", "people", "kits", [40_000, 9_600], [60, 11], [300, 42], [50, 9], [12, 3]),
  project("sales", "Sales general", "sales", null, [85_000, 52_800], [420, 268], [2_600, 1_450], [340, 188], [110, 71]),
  project("deals", "Deals", "sales", "crm", [0, 0], [160, 83], [700, 260], [90, 35], [36, 21], 1),
  project("quotes", "Quotes", "sales", "quote", [0, 0], [120, 46], [500, 160], [70, 22], [24, 9], 1),
  project("marketing", "Marketing general", "marketing", null, [95_000, 51_300], [300, 142], [1_500, 690], [210, 96], [140, 88]),
  project("campaigns", "Campaigns", "marketing", "mix", [240_000, 118_000], [110, 37], [600, 190], [80, 27], [60, 21]),
  project("it", "IT general", "it", null, [55_000, 24_100], [200, 88], [3_200, 2_050], [420, 266], [180, 139]),
];

const members = (teams = [], people = [], agents = []) => ({ teams, people: people.map((p) => `person_${p}`), agents: agents.map((a) => `agent_${a}`) });
const open = (id, name, topic) => ({ id: `chan_${id}`, name, topic, kind: "open", members: members() });
const team = (id, name, topic, teams, people, agents) => ({ id: `chan_${id}`, name, topic, kind: "team", members: members(teams, people, agents) });
export const dmOf = (a, b) => `chan_dm${[a, b].sort().map((p) => p.slice(7)).join("")}`;
const dm = (a, b) => ({ id: dmOf(`person_${a}`, `person_${b}`), name: "", topic: "", kind: "direct", members: members([], [a, b].sort()) });
export const chanOf = (helper) => `chan_${helper.slice(6)}`;
export const CHANNELS = [
  open("everyone", "everyone", "The whole company"),
  open("requests", "app-requests", "Ask for an app, and watch the agents make it"),
  team("leadership", "leadership", "Victoria and the heads of each team", ["exec"], ["ravi", "mei", "nadia", "tomas", "imogen"], ["wren", "juno"]),
  team("engineering", "engineering", "Platform and search", ["eng", "exec"], [], ["otto", "tracer09"]),
  team("finance", "finance", "Budgets, orders and the close", ["finance", "exec"], [], ["juno", "ledger04"]),
  team("people", "people-team", "Hiring, leave and new starters", ["people", "exec"], [], ["atlas", "scribe12", "planner15"]),
  team("sales", "sales", "Deals and who's chasing them", ["sales", "exec"], [], ["rook", "broker18"]),
  team("marketing", "marketing", "Campaigns, and what we can say", ["marketing", "exec"], [], ["bee", "quill22"]),
  dm("victoria", "ravi"), dm("victoria", "mei"), dm("tomas", "lena"), dm("ada", "grace"),
  ...HELPERS.map((h) => ({ id: chanOf(h.id), name: h.name, topic: "Only the two of you can read this", kind: "assistant", members: members([], [h.owner.slice(7)], [h.id.slice(6)]) })),
];

/** A date `n` days from now, as 2027-01-11. */
export const day = (n) => {
  const d = new Date(Date.now() + n * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const ownerOf = (id) => (id.startsWith("agent_") ? AGENTS.find((a) => a.id === id).owner : null);
/** A block and who wrote it. `[text, author, suggestion, suggester]` */
const block = ([content, by, suggestion, suggested_by], i) => ({ id: `b${i + 1}`, content, by: by ?? suggested_by, for: ownerOf(by ?? suggested_by), suggestion: suggestion ?? null, suggested_by: suggested_by ?? null });
const artifact = (id, kind, channel, owner, title, blocks) => ({ id: `art_${id}`, kind, channel: `chan_${channel}`, owner, by: owner, title, blocks: blocks.map(block) });
const row = (...cells) => JSON.stringify(cells);
const V = "person_victoria", N = "person_nadia", M = "person_mei", R = "person_ravi", SCRIBE = "agent_scribe12", WREN = "agent_wren", JUNO = "agent_juno", ATLAS = "agent_atlas";
const ARTIFACTS = [
  artifact("onboarding", "doc", "people", N, "Welcoming January's new starters", [
    ["# Welcoming January's new starters", N],
    ["Three people join us on **11 January**. This page is the plan for their first week, and who's looking after what.", N],
    ["## Before they arrive", SCRIBE],
    ["- Starter kit ordered and on the desk by the Friday before\n- Accounts made, with a security key each\n- A buddy from another team", SCRIBE],
    ["## The first day", N],
    ["Coffee on the 52nd floor at 10, then a morning with their team. Nobody should spend their first day filling in forms.", N, "Coffee on the 52nd floor at 10, then a morning with their team. The paperwork is done before they arrive, so the first day is about people.", SCRIBE],
    ["## The first week", N],
    ["1. Ship something small\n2. Meet every head of team\n3. Tell us one thing we should fix", N],
    [null, null, "## How we'll know it worked\n\nAsk each of them the same three questions on day 5 and day 30, and share the answers in #people-team.", SCRIBE],
  ]),
  artifact("board", "slides", "leadership", V, "First quarter, in five slides", [
    ["# First quarter\n\nWhat we promised, what we did, and what we need from the board", V],
    ["## Three things went right\n\n- Isola Hotels signed at $96,000\n- Twenty-one small apps built by agents, eight of them still in use\n- Search rebuild on schedule", WREN],
    ["## One thing didn't\n\n- Kits for new starters kept landing a week late\n- An app now tracks them from request to desk", V],
    ["## Where the money went\n\n- Engineering took over a third\n- Search is close to its token budget", WREN, "## Where the money went\n\n- Engineering took over a third\n- Search has used 94% of its token budget, and it's the only project near its limit", WREN],
    ["## What we're asking for\n\n- Agreement to hire a second reliability engineer\n- A view on opening in Lisbon", V],
  ]),
  artifact("hiring", "sheet", "leadership", M, "Hiring plan, first half", [
    [row("Role", "Team", "Salary", "Start month", "Cost this half"), M],
    [row("Site reliability engineer", "Engineering", "145000", "2", "=C2/12*(7-D2)"), M],
    [row("Machine learning engineer", "Engineering", "182000", "1", "=C3/12*(7-D3)"), M],
    [row("Payroll analyst", "Finance", "78000", "3", "=C4/12*(7-D4)"), JUNO],
    [row("Customer engineer", "Sales", "118000", "2", "=C5/12*(7-D5)"), M],
    [null, null, row("Total", "", "=SUM(C2:C5)", "", "=SUM(E2:E5)"), JUNO],
  ]),
  artifact("agents", "dashboard", "everyone", N, "What the agents did", [
    [JSON.stringify({ show: "stat", of: "agent_changes", title: "Changes made by agents here" }), ATLAS],
    [JSON.stringify({ show: "stat", of: "refused", title: "Requests the rules refused" }), ATLAS],
    [JSON.stringify({ show: "bars", of: "changes_by_agent", title: "Changes, by agent" }), ATLAS],
    [JSON.stringify({ show: "bars", of: "tokens_by_project", title: "Token budget used, by project" }), N],
    [null, null, JSON.stringify({ show: "bars", of: "apps_by_state", title: "Apps, by state" }), SCRIBE],
  ]),
];

/** Everything a new store starts with. The nodes write it as imported events, in the first real slot. */
export function desk() {
  const apps = [
    ...LIVE.map(({ id, owner, by, published_by, version, manifest }) => ({ app: id, owner, drafted_by: by, version, published_by, manifest })),
    ...DRAFTS.map(({ id, owner, by, version, manifest }) => ({ app: id, owner, drafted_by: by, version, manifest })),
  ];
  let n = 0;
  const record = (app, kind, owner, stage, title, fields, amount = 0, approved_by, by) => ({
    id: `rec_seed${String(++n).padStart(3, "0")}`, app, kind, title, stage, amount, fields, approved_by,
    owner: `person_${owner}`, by: by ?? `person_${owner}`, cost_center: PEOPLE.find((p) => p.id === `person_${owner}`).cost_center,
  });
  const leave = (owner, stage, what, from, to, by) => record("app_hr", "leave", owner, stage, what, { what, from: day(from), to: day(to) }, 0, by);
  const role = (stage, title, team, level, start) => record("app_hr", "role", "nadia", stage, title, { title, team, level, start: day(start) });
  const deal = (owner, stage, company, contact, value, close, next, by) =>
    record("app_crm", "deal", owner, stage, company, { company, contact, value: value * 100, close: day(close), next }, value * 100, by);
  const task = (stage, what, agent, app) => record("app_fleet", "task", "nadia", stage, what, { what, agent, app }, 0, undefined, ATLAS);
  const records = [
    leave("ada", "Asked", "Climbing in Wadi Rum", 24, 32),
    leave("grace", "Approved", "Family visit", 3, 9, "person_ravi"),
    leave("lena", "Asked", "Long weekend", 12, 14),
    leave("mei", "Approved", "After year-end close", 17, 27, "person_victoria"),
    role("Interviewing", "Site reliability engineer", "Engineering", "Senior", 45),
    role("Offer", "Machine learning engineer", "Engineering", "Staff", 13),
    role("Open", "Payroll analyst", "Finance", "Mid", 60),
    role("Interviewing", "Customer engineer", "Sales", "Senior", 38),
    deal("tomas", "Proposal", "Northgate Rail", "Imran Sethi", 184_000, 16, "Redlines back from their counsel"),
    deal("lena", "Qualified", "Oriel Shipping", "Marta Lindgren", 62_500, 41, "Security questionnaire"),
    deal("lena", "Lead", "Calder Foods", "Joel Amadi", 28_000, 70, "First call on Thursday"),
    deal("tomas", "Qualified", "Vantage Clinics", "Dr. Hana Weiss", 240_000, 55, "Site visit"),
    deal("lena", "Proposal", "Pell & Harrow", "Sofia Marchetti", 47_000, 9, "Waiting for a signature"),
    deal("tomas", "Lead", "Brightwater Energy", "Owen Pryce", 310_000, 90, "Intro through Ravi"),
    deal("lena", "Won", "Isola Hotels", "Bruno Keller", 96_000, -6, "Kickoff booked", "person_tomas"),
    task("Done", "Draft the incident log", "forge-07", "Incident log"),
    task("Done", "Check contract tracker against the rules", "warden-03", "Contract tracker"),
  ];
  const works = [];
  const bench = (app, kind, owner, stage, engine, title, fields, amount) => {
    records.push(record(app, kind, owner, stage, title, fields, amount));
    works.push({ id: records.at(-1).id, by: `person_${owner}`, input: CASES[engine] });
  };
  bench("app_hunt", "bug", "ada", "Open", "hunt", "Rail customers charged a late fee on their last free day", { what: "Rail customers charged a late fee on their last free day", severity: "Major" });
  bench("app_release", "release", "ada", "Trying", "release", "Invoices, January release", { what: "Invoices, January release", service: "Invoices" });
  bench("app_planner", "round", "nadia", "Planning", "planner", "Ines, Kwame and Yuki", { what: "Ines, Kwame and Yuki", from: day(((8 - new Date().getDay()) % 7 || 7) + 7) });
  bench("app_pay", "review", "nadia", "Drafting", "pay", "Engineers and analysts", { what: "Engineers and analysts", from: day(30) });
  bench("app_copy", "page", "theo", "Drafting", "copy", "Planner launch page", { what: "Planner launch page", where: "Website" });
  bench("app_mix", "campaign", "theo", "Planning", "mix", "Planner launch, first month", { what: "Planner launch, first month", starts: day(18), total: CASES.mix.total * 100 }, CASES.mix.total * 100);
  bench("app_match", "month", "mei", "Matching", "matching", "December", { what: "December", account: "Operating account" });
  bench("app_cash", "forecast", "mei", "Working", "cash", "The next 13 weeks", { what: "The next 13 weeks", from: day(0) });
  bench("app_quote", "quote", "lena", "Pricing", "quote", "Pell & Harrow, 34 sites", { company: "Pell & Harrow, 34 sites", contact: "Sofia Marchetti", value: 8_413_600 }, 8_413_600);
  const at = (minutesAgo) => (Date.now() - minutesAgo * 60_000) * 1000;
  // [minutes ago, channel, author, text, what it replies to, what it's about]
  const said = [
    [1470, "everyone", "person_tomas", "Isola Hotels signed. Thanks to Lena, who did the hard part."],
    [1462, "everyone", "person_victoria", "Lovely news. Lena, bring them up to the 52nd floor when they're next in town.", 1],
    [1458, "everyone", "person_lena", "They've already asked about the view.", 1],
    [1210, "everyone", "agent_scribe12", "Yesterday in one line: 1 deal won, 2 leave requests approved, 3 app drafts waiting for someone to publish them."],
    [420, "engineering", "person_ravi", "Search has used 94% of its tokens for the month. I'd rather we finish the index than start on ranking."],
    [414, "engineering", "person_grace", "Agreed. If we need more, Mei can raise it, but she'll want to know why.", 5],
    [402, "engineering", "agent_otto", "At this week's pace it runs out in two days. Work on it stops there by itself.", 5],
    [380, "finance", "person_mei", "Contract renewals over $50,000 come to me before they're signed, please."],
    [361, "finance", "agent_juno", "Two renew in the next 60 days. I've listed them for Monday.", 8],
    [300, "sales", "person_tomas", "Pell & Harrow is Lena's to close. She can't sign off her own deal, so I will when it's back."],
    [240, "leadership", "person_victoria", "Board slides are in Artifacts. Please fix anything that's wrong, not anything that's plain.", null, "art_board"],
    [236, "leadership", "agent_wren", "I've suggested sharper wording on slide 4. It needs one of you to accept it.", 11],
    [215, "people", "person_nadia", "The January plan is written up. scribe-12 has two suggestions in it.", null, "art_onboarding"],
    [190, "requests", "person_ada", "The incident log draft looks right to me. I asked for it, so someone else has to publish it.", null, "app_incidents"],
    [184, "requests", "agent_atlas", "It's in the app store under Ready to publish. Sam or Victoria can do it.", 14],
    [170, "dmravivictoria", "person_ravi", "Can I have ten minutes about the reliability role before Thursday?"],
    [150, "dmmeivictoria", "person_mei", "The hiring sheet is ready for you. Juno added the totals, and I haven't accepted them yet.", null, "art_hiring"],
    [95, "dmlenatomas", "person_tomas", "Is Pell & Harrow really waiting on a signature, or on us?"],
    [90, "dmadagrace", "person_ada", "Could you look at my leave for Wadi Rum when you have a moment?"],
  ];
  const messages = said.map(([ago, channel, author, text, reply, about], i) => ({
    id: `msg_seed${i + 1}`, channel: `chan_${channel}`, author, text, at: at(ago), for: ownerOf(author), thread: reply ? `msg_seed${reply}` : null, about: about ?? null,
  }));
  for (const h of HELPERS) messages.push({ id: `msg_hello${h.id.slice(6)}`, channel: chanOf(h.id), author: h.id, at: at(60), for: h.owner, thread: null, about: null,
    text: `Morning, ${PEOPLE.find((p) => p.id === h.owner).name.split(" ")[0]}. I look after what needs you. Ask me what's waiting, who's near their budget, or to clear whatever the rules can approve without you.` });
  // A command for everything, and then one for each case, because its engine has to work it out first.
  return [{ apps, projects: PROJECTS, records, channels: CHANNELS, artifacts: ARTIFACTS, messages }, ...works.map((w) => ({ works: [w] }))];
}
