// The People app's directory. Every change goes through the signed Org and Desk commands.
import { $, draw, el, face, icon, isAgent, money, nameOf, whois } from "./ui.js";
import { DESK, ORG, P, actAs, channelOf, directoryAdmin, directoryPeople, enrollDevice, hasDevice, hasSession, run, statusOf, unitPath } from "./platform.js";
import { memberships, orgMap, restrictions, restrictionSources, unitLabel } from "./org-map.js";
import { TEAMS } from "./seed.js";
import { choose, field } from "./jobs.js";
import { sheet } from "./parts.js";
import { review } from "./checks.js";
import { showChat } from "./chat.js";

const ROLE = { eng: "Engineering", finance: "Finance", people: "People", marketing: "Marketing", sales: "Sales", it: "IT administrator", exec: "Executive administrator" };
const STATES = { active: "Active", suspended: "Suspended", ended: "Access ended" };
const SECTIONS = [["users", "Users"], ["map", "Org map"], ["groups", "Groups"], ["sessions", "Sessions"], ["audit", "Audit log"]];
const privileged = (person) => ["exec", "it"].includes(person.team);
const shortPlace = (place) => place === "office" ? "Office" : place === "abroad" ? "Travel" : "Data center";
const when = (at) => new Date(at / 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const groupChannel = (id) => "chan_" + id;
const addressOf = (p) => p.email ?? (p.id.slice(7) + "@halden.test");
const muted = (text) => el("p", { className: "soft" }, text);
const empty = (text) => el("p", { className: "empty" }, text);
const textInput = (value = "", maxLength = 100, props = {}) => el("input", { required: true, value, maxLength, ...props });
const action = (label, onclick, key, className = "quiet", glyph) => el("button", { type: "button", className, data: { key }, onclick }, glyph && icon(glyph, 16), label);
const matches = (query, fields) => fields.filter(Boolean).join(" ").toLowerCase().includes(query.trim().toLowerCase());
const send = (name, body, what, place) => run(ORG, "org." + name, body, { what, place });
const activePeople = () => directoryPeople().filter((p) => statusOf(p.id) === "active" && p.team !== "pending");
const canManage = (p, me) => directoryAdmin() && p.id !== P.person && (me.team === "exec" || !privileged(p));

/** Forms stay open on a refusal, preserving the input for a retry. */
function editor(title, label, fields, submit, detail) {
  const save = el("button", { className: "primary" }, label);
  const error = el("p", { className: "error", aria: { role: "alert" } });
  const form = el("form", { className: "directory-editor", onsubmit: async (e) => {
    e.preventDefault();
    save.disabled = true;
    error.textContent = "";
    try {
      const result = await submit(error);
      if (!form.isConnected || !$("sheet").open) return;
      if (result?.ok) $("sheet").close();
      else if (result) error.textContent = result.receipt?.why ?? result.message;
    } catch (e) {
      error.textContent = e.message;
    } finally {
      save.disabled = false;
    }
  } }, detail && muted(detail), ...fields, el("div", { className: "acts" }, save), error);
  sheet(title, [form]);
}

function editUser(p, me, place) {
  const name = textInput(p?.name), title = textInput(p?.title);
  const slug = textInput("", 32, { pattern: "[a-z][a-z0-9]*", placeholder: "e.g. alex" });
  const address = el("output", { className: "soft" }, "@halden.test");
  slug.oninput = () => { address.value = slug.value + "@halden.test"; };
  const roles = Object.entries(ROLE).filter(([id]) => me.team === "exec" || !["exec", "it"].includes(id));
  if (p && !roles.some(([id]) => id === p.team)) roles.unshift([p.team, ROLE[p.team] ?? p.team]);
  const team = choose(roles), center = choose(Object.entries(TEAMS));
  team.value = p?.team ?? "eng";
  center.value = p?.cost_center ?? "platform";
  // Reorganizing a branch can make a person's current OU a parent.
  // Keep it available when editing an unrelated profile field.
  const leaves = P.units.filter((u) => u.id === p?.ou || (u.id !== "ou_pending" && !P.units.some((c) => c.parent === u.id)));
  const unit = choose(leaves.map((u) => [u.id, unitLabel(u.id)]), { required: true });
  unit.value = p?.ou ?? "ou_" + team.value;
  const hint = muted("");
  const explain = () => {
    const rules = restrictionSources(unitPath(unit.value));
    hint.textContent = rules ? "OU policy · " + rules : "The unit sets policy independently of the department and role.";
  };
  let automatic = !p;
  team.onchange = () => { if (automatic) unit.value = "ou_" + team.value; explain(); };
  unit.onchange = () => { automatic = false; explain(); };
  explain();
  const limit = el("input", { type: "number", min: 0, max: 100000000, step: 0.01, required: true, value: String((p?.approval_limit ?? 0) / 100) });
  editor(p ? "Edit " + p.name : "Add user", p ? "Save profile" : "Create user", [
    field("Full name", name), field("Job title", title), p ? muted("Email · " + addressOf(p)) : field("Username", el("span", { className: "directory-address" }, slug, address)),
    field("Department and role", team), field("Organizational unit (OU)", unit), hint,
    field("Cost center", center), field("Purchase approval limit in USD", limit),
  ], () => send(p ? "update_user" : "create_user", {
    ...(p ? { person: p.id } : { slug: slug.value }), name: name.value.trim(), title: title.value.trim(), team: team.value,
    ou: unit.value, cost_center: center.value, approval_limit: Math.round(Number(limit.value) * 100),
  }, p ? "Update " + p.name + "’s profile" : "Create " + name.value.trim(), place),
  p ? (me.team === "exec" ? "Changing someone’s role to IT or Executive revokes their sessions and their agents’ sessions. Enroll new keys after the change." : null)
    : "Enroll a session after creating the user so they can sign in from this browser.");
}

function protectAdminFlags(ids, mail, office) {
  if (whois(P.person)?.team === "exec") return;
  const peer = ids.some(id=>id!==P.person && statusOf(id)!=="ended" && privileged(whois(id) ?? {}));
  const self = ids.includes(P.person);
  mail.disabled = peer || (self && mail.checked);
  office.disabled = peer || (self && office.checked);
  if (peer || self) return muted(peer ? "An executive must change restrictions for other administrators."
    : "An executive must clear restrictions that apply to your account.");
}

function security(p, place, members) {
  const group = p.id.startsWith("group_");
  const mail = el("input", { type: "checkbox", checked: !!p.mail_blocked });
  const office = el("input", { type: "checkbox", checked: !!p.office_only });
  const setting = (input, label, detail) => el("label", { className: "tickbox" }, input, el("span", {}, label, el("small", { className: "soft" }, detail)));
  const inherited = !group && restrictionSources(members ? unitPath(p.parent) : [...unitPath(p.ou), ...memberships(p.id)]);
  const scope = group ? "Applies to all members of this group. Blocking email also blocks this group’s address."
    : members && (members.length + (members.length === 1 ? " person" : " people") + " in this unit and its subunits. Group and individual restrictions still apply.");
  const kind = group ? "group" : members ? "unit" : "person";
  editor((group ? "Group policy for " : members ? "OU policy for " : "Security settings for ") + p.name,
    group ? "Save group policy" : members ? "Save OU policy" : "Save security settings", [
    inherited && muted("Inherited restrictions · " + inherited),
    members && protectAdminFlags(members.map(m=>m.id),mail,office),
    setting(mail, "Block email", "Prevent sending, importing and processing email. Channel members can still read conversations."),
    setting(office, "Require an office session", "Block access from sessions enrolled for travel."),
  ], () => send(group ? "update_group" : members ? "set_unit_security" : "set_user_security", {
    [kind]: p.id, mail_blocked: mail.checked, office_only: office.checked,
  }, "Change " + p.name + "’s security settings", place), scope);
}

export function policyControl(scope, members, place, compact = false) {
  const me = whois(P.person);
  if (!directoryAdmin() || members.some(p => p.id !== P.person && statusOf(p.id) !== "ended" && !canManage(p, me))) return;
  const label = "Edit policy for " + scope.name;
  return el("button", { type: "button", className: compact ? "org-policy" : "", title: label, aria: { label },
    data: { key: "policy-" + scope.id }, onclick: () => security(scope, place, members) },
    icon("shield", 16), compact ? !scope.parent && "OU policy" : "Edit policy");
}

function changeProfile(p, name, place) {
  const evidence = textInput("", 160, { minLength: 4 });
  const grant = name === "grant";
  const what = (grant ? "Grant Engineering access to " : "Promote ") + p.name;
  sheet(what, [el("form", { className: "directory-editor", onsubmit: (e) => {
    e.preventDefault();
    $("sheet").close();
    review({ label: grant ? "Grant access" : "Sign promotion", place, what, cell: ORG, name: "org." + name, body: { person: p.id, evidence: evidence.value } });
  } }, muted(grant ? "Standard engineering profile with no spending authority. Demo pay is $5,000 per month." :
    "Engineering lead with a $5,000 approval limit and $6,000 monthly pay. Enter the review reference without private feedback."),
  field(grant ? "Employee record ID from Onboarding" : "Shared review ID from Performance", evidence), el("button", { className: "primary" }, "Review change"))]);
}

export function endAccess(who, place) {
  return isAgent(who)
    ? send("end_agent", { agent: who }, "Stop " + nameOf(who), place)
    : send("end_person", { person: who }, "End " + nameOf(who) + "’s access", place);
}

const confirmed = (title, label, detail, submit) => editor(title, label, [], submit, detail);

function userCard(p, me, place, openSessions) {
  const state = statusOf(p.id), available = p.id !== P.person && state === "active" && hasDevice(p.id);
  const admin = directoryAdmin(), managed = canManage(p, me), legacy = p.team === "pending";
  const session = hasSession(p.id) || hasSession(p.id, "abroad");
  const groups = memberships(p.id);
  const canStop = managed && p.id !== "person_victoria";
  return el("article", { className: `badge directory-user ${state === "active" ? "" : "gone"}`, data: { person: p.id } },
    el("div", { className: "directory-profile" }, face(p.id), el("div", {}, el("h4", {}, p.name), el("p", {}, p.title),
      el("p", { className: "directory-email" }, addressOf(p))),
      el("span", { className: "directory-state", data: { state } }, STATES[state] ?? state)),
    el("dl", { className: "directory-facts" },
      el("div", {}, el("dt", {}, "Role"), el("dd", {}, ROLE[p.team] ?? "Awaiting Engineering access")),
      el("div", {}, el("dt", {}, "Organizational unit"), el("dd", {}, unitLabel(p.ou))),
      el("div", {}, el("dt", {}, "Cost center"), el("dd", {}, TEAMS[p.cost_center] ?? p.cost_center)),
      el("div", {}, el("dt", {}, "Groups"), el("dd", {}, groups.map((g) => g.name).join(", ") || "None")),
      el("div", {}, el("dt", {}, "Purchase approvals"), el("dd", {}, p.approval_limit ? "Approves up to " + money(p.approval_limit) : "None")),
      el("div", {}, el("dt", {}, "Security"), el("dd", {}, restrictions(p) || "Standard")),
      admin && el("div", {}, el("dt", {}, "This browser"), el("dd", {}, session ? "Session enrolled" : "Needs a session"))),
    el("div", { className: "acts" },
      managed && state === "active" && !legacy && p.id !== "person_mina" && action("Edit profile", () => editUser(p, me, place), "edit-" + p.id),
      managed && state !== "ended" && !legacy && action("Security settings", () => security(p, place), "security-" + p.id),
      admin && state !== "ended" && !legacy && action("Manage sessions", () => openSessions(p.id), "sessions-" + p.id),
      admin && me.team === "it" && state === "active" && legacy && action("Grant Engineering access", () => changeProfile(p, "grant", place), "grant-" + p.id),
      admin && me.team === "exec" && state === "active" && p.profile === "engineer" && action("Promote to lead", () => changeProfile(p, "promote", place), "promote-" + p.id),
      canStop && state === "active" && !legacy && action("Suspend", () => confirmed("Suspend " + p.name, "Suspend account",
        "This revokes their sessions and blocks access across the workspace. An administrator can restore the account and enroll a new session.",
        () => send("suspend_user", { person: p.id }, "Suspend " + p.name, place)), "suspend-" + p.id),
      managed && state === "suspended" && action("Restore access", () => confirmed("Restore " + p.name, "Restore account",
        "Enroll a new session after restoring the account.", () => send("restore_user", { person: p.id }, "Restore " + p.name, place)), "restore-" + p.id),
      admin && me.team === "it" && canStop && state === "active" && action("End access", () => confirmed("End access for " + p.name, "Permanently end access",
        "This removes group memberships and revokes all keys for this person and their agents. The account cannot be restored. For a temporary block, use Suspend.",
        () => endAccess(p.id, place)), "end-" + p.id),
      available && action("Act as", () => actAs(p.id), "act-" + p.id)));
}

function agentCard(p, me, place) {
  const gone = statusOf(p.id) === "ended";
  const owner = whois(p.owner), live = hasSession(p.id, "datacenter");
  return el("article", { className: `badge ${gone ? "gone" : ""}` }, face(p.id), el("div", {}, el("h4", {}, p.name),
    el("p", {}, p.title), muted(gone ? "Access ended" : "Acts for " + nameOf(p.represents ?? p.owner) + (live ? "" : " · Needs a session"))),
    !gone && !live && directoryAdmin() && owner && owner.team !== "pending" && statusOf(owner.id) === "active" &&
      (owner.id === P.person || canManage(owner, me)) && action("Enroll agent", () => confirmed("Enroll " + p.name, "Enroll agent",
        "Create a new datacenter signing key. Unexpired assignments can resume with this agent’s current permissions.",
        () => enrollDevice(p.id, "datacenter", null, place)), "agent-key-" + p.id),
    !gone && (directoryAdmin() && privileged(me) || p.owner === P.person) && action("Stop", () => endAccess(p.id, place), "stop-" + p.id));
}

async function openGroup(g, place, viewer = P.viewer) {
  const id = groupChannel(g.id);
  let result;
  // The directory write and the Desk query can reach the browser in either order.
  for (let tries = 0; tries < 24 && viewer === P.viewer; tries++) {
    if (channelOf(id)) {
      showChat(id);
      return { ok: true };
    }
    if (!result?.ok && tries % 3 === 0) {
      result = await run(DESK, "desk.open_group", { group: g.id }, { what: "Open " + g.name + " chat", place });
      if (!result.ok && !["denied", "not_found", "rejected", "stale"].includes(result.code)) break;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (viewer !== P.viewer) return { ok: false, message: "The acting account changed." };
  return result;
}

function editGroup(g, place) {
  const name = textInput(g?.name);
  const slug = textInput("", 32, { pattern: "[a-z][a-z0-9]*", placeholder: "e.g. ops" });
  const address = el("output", { className: "soft" }, "group-…@halden.test");
  const description = el("textarea", { rows: 3, maxLength: 250, value: g?.description ?? "" });
  const mail = el("input", { type: "checkbox", checked: !!g?.mail_blocked });
  const office = el("input", { type: "checkbox", checked: !!g?.office_only });
  slug.oninput = () => { address.value = "group-" + slug.value + "@halden.test"; };
  let created, joined, actor = P.person, viewer = P.viewer;
  editor(g ? "Edit " + g.name : "Create group", g ? "Save group" : "Create group and channel", [
    field("Group name", name),
    g ? muted("Email · " + g.email) : field("Group username", el("span", { className: "directory-address" }, slug, address)),
    field("Description", description),
    g && protectAdminFlags(g.members,mail,office),
    el("label", { className: "tickbox" }, mail, "Block email for members and this group channel"),
    el("label", { className: "tickbox" }, office, "Require office sessions for members"),
  ], async () => {
    const fields = {
      name: name.value.trim(), description: description.value.trim(), mail_blocked: mail.checked, office_only: office.checked,
    };
    if (g) return send("update_group", { group: g.id, ...fields }, "Update " + g.name, place);
    if (!created) {
      const result = await send("create_group", { slug: slug.value, ...fields }, "Create " + fields.name, place);
      if (!result.ok) return result;
      created = { id: "group_" + slug.value, name: fields.name };
      name.disabled = slug.disabled = description.disabled = mail.disabled = office.disabled = true;
    }
    if (viewer !== P.viewer) return { ok: false, message: "The acting account changed." };
    if (!joined) {
      const result = await send("add_group_member", { group: created.id, person: actor }, "Join " + created.name, place);
      if (!result.ok) return result;
      joined = true;
    }
    return openGroup(created, place, viewer);
  }, g ? null : "The group gets a private channel and a shared email address. You’ll be its first member.");
}

function addMember(group, place) {
  const people = activePeople().filter((p) => !group.members.includes(p.id));
  const person = choose(people.map((p) => [p.id, p.name]), { required: true });
  editor("Add member to " + group.name, "Add member", [field("Person", person)],
    () => send("add_group_member", { group: group.id, person: person.value }, "Add " + nameOf(person.value) + " to " + group.name, place),
    "Members can read and post in the group’s channel, including its email.");
}

function groupCard(group, place) {
  const mine = group.members.includes(P.person);
  const restrictions = [group.mail_blocked && "Email blocked", group.office_only && "Office sessions required"].filter(Boolean);
  return el("article", { className: "directory-group", data: { group: group.id } },
    el("header", {}, el("span", { className: "directory-glyph" }, icon("people", 20)), el("div", {}, el("h4", {}, group.name),
      el("p", { className: "directory-email" }, group.email)), el("span", { className: "directory-state" }, group.members.length + (group.members.length === 1 ? " member" : " members"))),
    group.description && muted(group.description),
    restrictions.length > 0 && el("p", { className: "directory-restrictions" }, icon("shield", 16), restrictions.join(" · ")),
    el("div", { className: "acts" },
      mine && action("Open group chat", () => openGroup(group, place), "chat-" + group.id, "primary", "chat"),
      directoryAdmin() && action("Edit group", () => editGroup(group, place), "edit-" + group.id),
      directoryAdmin() && activePeople().some((p) => !group.members.includes(p.id)) &&
        action("Add member", () => addMember(group, place), "add-" + group.id, "quiet", "plus")),
    group.members.length > 0 && el("ul", { className: "directory-members", aria: { label: "Members of " + group.name } },
      ...group.members.map((id) => el("li", {}, face(id, "tiny"), el("span", {}, nameOf(id)),
        statusOf(id) !== "active" && el("small", { className: "soft" }, STATES[statusOf(id)]),
        directoryAdmin() && (!restrictions.length || !privileged(whois(id) ?? {}) || whois(P.person)?.team === "exec") &&
          action("Remove " + nameOf(id), () => send("remove_group_member", { group: group.id, person: id }, "Remove " + nameOf(id) + " from " + group.name, place), "remove-" + id)))));
}

function issue(person, me, place) {
  const people = activePeople().filter((p) => canManage(p, me));
  const pick = choose(people.map((p) => [p.id, p.name]), { required: true });
  if (people.some((p) => p.id === person)) pick.value = person;
  const location = choose([["office", "Office"], ["abroad", "Travel"]], { required: true });
  editor("Enroll session", "Enroll device", [field("Person", pick), field("Session location", location)],
    () => enrollDevice(pick.value, location.value, null, place), "Generates a signing key in this browser. Use the account menu to switch to the user after enrollment.");
}

function sessionTools(me, state, place) {
  if (!directoryAdmin()) return [];
  const people = directoryPeople();
  const pick = choose([["", "All people"], ...people.map((p) => [p.id, p.name])], { aria: { label: "Filter sessions by person" }, data: { key: "session-person" } });
  pick.value = state.personPick;
  pick.onchange = () => { state.personPick = pick.value; state.update(); };
  return [pick, action("Enroll session", () => issue(state.personPick, me, place), "enroll-session", "primary", "key")];
}

function sessionList(me, state, place) {
  if (!directoryAdmin()) return empty("Sessions are available to IT and executive administrators signed in from the office.");
  const sessions = P.directorySessions.filter((s) => !state.personPick || s.person === state.personPick);
  return [
    !sessions.length ? empty("No sessions for this account.") : el("div", { className: "scroll" },
      el("table", { className: "directory-table" },
        el("thead", {}, el("tr", {}, ...["Person", "Location", "Session", "Actions"].map((title) => el("th", { scope: "col" }, title)))),
        el("tbody", {}, ...sessions.map((s) => {
          const live = !s.ended_at && s.expires_at > Date.now() * 1000;
          const person = whois(s.person) ?? { id: s.person };
          const can = person.id === P.person || canManage(person, me);
          return el("tr", { data: { session: s.id } }, el("th", { scope: "row" }, nameOf(s.person)),
            el("td", {}, shortPlace(s.place)), el("td", {}, el("b", {}, s.ended_at ? "Revoked" : live ? "Active" : "Expired"),
              el("small", {}, (s.ended_at ? "Revoked " : "Expires ") + when(s.ended_at || s.expires_at)), el("code", { title: s.id }, s.id.slice(0, 12))),
            el("td", {}, el("div", { className: "acts" },
              live && can && !isAgent(s.person) && action("Rotate session", () => confirmed("Rotate " + nameOf(s.person) + "’s session", "Rotate key",
                "The new browser key replaces the selected session. The old key loses access immediately.",
                () => enrollDevice(s.person, s.place, s.id, place)), "rotate-" + s.id),
              live && can && s.person !== P.person && action("Revoke session", () => confirmed("Revoke " + nameOf(s.person) + "’s session", "Revoke session",
                "This ends the selected session. Their other sessions keep their current access.",
                () => send("revoke_session", { session: s.id }, "Revoke " + nameOf(s.person) + "’s session", place)), "revoke-" + s.id))));
        })))),
  ];
}

const AUDIT = {
  "org.person_added": "User created", "org.person_updated": "Profile updated", "org.person_security_changed": "Security settings changed",
  "org.person_suspended": "User suspended", "org.person_restored": "User restored", "org.person_ended": "Access ended",
  "org.session_started": "Session issued", "org.session_revoked": "Session revoked", "org.group_created": "Group created",
  "org.group_updated": "Group updated", "org.group_member_added": "Group member added", "org.group_member_removed": "Group member removed",
  "org.access_granted": "Engineering access granted", "org.person_promoted": "Engineering lead promoted", "org.agent_ended": "Agent stopped",
  "org.policy_published": "Policy published", "org.unit_security_changed": "OU policy changed",
};
function audit(query) {
  if (!P.directoryAudit) return empty("The audit log is available to IT and executive administrators signed in from the office.");
  const entries = P.directoryAudit.map((e) => {
    const target = P.groups.find((g) => g.id === e.object)?.name ?? P.units.find((u) => u.id === e.object)?.name ?? nameOf(e.object);
    const subject = e.person && e.person !== e.object ? nameOf(e.person) + " · " + target : target;
    return { ...e, action: AUDIT[e.type] ?? e.type, subject };
  }).filter((e) => matches(query, [e.type, e.action, nameOf(e.actor), e.subject, e.object, e.person]));
  return entries.length ? el("div", { className: "scroll" },
    el("table", { className: "directory-table" },
      el("thead", {}, el("tr", {}, ...["Time", "Action", "Signed by", "Target"].map((title) => el("th", { scope: "col" }, title)))),
      el("tbody", {}, ...entries.map((e) => el("tr", {}, el("td", {}, when(e.at)), el("td", {}, el("b", {}, e.action)),
        el("td", {}, nameOf(e.actor)), el("td", {}, e.subject)))))) : empty("No matching audit events.");
}

export function directory(place) {
  const state = { viewer: P.viewer, tab: "users", query: "", personPick: "", collapsed: new Set() };
  const nav = el("div", { className: "tabs directory-tabs", aria: { role: "tablist", label: "Directory" } });
  const tools = el("div", { className: "directory-toolbar" });
  const box = el("div", { className: "directory-list" });
  const root = el("section", { className: "directory" }, nav, tools, box);
  const chooseTab = (tab, query = "") => {
    if (state.tab === tab) return;
    Object.assign(state, { tab, query, personPick: "" });
    state.collapsed.clear();
    update();
  };
  const openRecord = (record) => {
    chooseTab(record.id.startsWith("group_") ? "groups" : "users", record.email);
    tools.querySelector("input").focus();
    root.closest(".body").scrollTop = 0;
  };
  const openSessions = (person) => { Object.assign(state, { tab: "sessions", personPick: person, query: "" }); update(); };
  const search = (label) => textInput(state.query, 120, {
    type: "search", required: false, placeholder: label, data: { key: "directory-search" }, aria: { label },
    oninput: (e) => { state.query = e.target.value; state.collapsed.clear(); update(); },
  });

  function update() {
    if (state.viewer !== P.viewer) Object.assign(state, { viewer: P.viewer, query: "", personPick: "", collapsed: new Set() });
    const current = P.principals.find((p) => p.id === P.person), me = current ?? whois(P.person) ?? {};
    const users = directoryPeople(), admin = directoryAdmin();
    draw(nav, state.tab, () => SECTIONS.map(([id, label]) => el("button", {
      type: "button", className: "tab", data: { key: "dir-" + id }, aria: { role: "tab", selected: String(state.tab === id) }, onclick: () => chooseTab(id),
    }, id === "map" && icon("nodes", 16), label)));
    if (state.tab === "sessions") {
      draw(tools, [state.tab, P.viewer, admin, users, state.personPick], () => sessionTools(me, state, place));
      draw(box, [state.tab, P.viewer, users, P.directorySessions, state.personPick], () => [
        el("h3", {}, "Device sessions"), sessionList(me, state, place),
      ]);
      return;
    }
    const group = state.tab === "groups", log = state.tab === "audit", map = state.tab === "map";
    const collapsed = state.collapsed.size > 0;
    draw(tools, [state.tab, P.viewer, admin, collapsed, me.team, !!P.units.length, !!P.directoryAudit], () => [
      (!log || P.directoryAudit) && search(log ? "Search audit log" : map ? "Search people, groups or units" : group ? "Search groups" : "Search people"),
      map && action(collapsed ? "Expand all" : "Collapse all", () => {
        state.collapsed = new Set(collapsed ? [] : P.units.filter((u) => u.parent).map((u) => u.id));
        update();
      }, "toggle-branches"),
      admin && !log && (group || P.units.length > 0) && action(group ? "Create group" : "Add user", () => group ? editGroup(null, place) : editUser(null, me, place),
        group ? "create-group" : "create-user", "primary", "plus"),
    ]);
    draw(box, [state.tab, P.viewer, state.query, [...state.collapsed], P.principals, P.groups, P.units, P.who && Object.values(P.who).map((s) => s.session), P.directoryStatus, P.directorySessions, P.directoryAudit], () => {
      if (!P.directoryStatus) return empty("Reading the directory…");
      if (P.directoryStatus !== "active") return empty("The directory is unavailable for this session.");
      if (log) return audit(state.query);
      if (map) return orgMap(users, state, openRecord, (unit, members) => policyControl(unit, members, place, true));
      if (group) {
        const groups = P.groups.filter((g) => matches(state.query, [g.name, g.email, g.description, ...g.members.map(nameOf)]));
        return groups.length ? groups.map((g) => groupCard(g, place)) : empty(state.query ? "No matching groups." : "Groups share a private chat channel and email address. No groups have been created.");
      }
      const people = users.filter((p) => matches(state.query, [p.name, addressOf(p), p.title, ROLE[p.team], unitLabel(p.ou), ...memberships(p.id).map((g) => g.name)]));
      const agents = P.principals.filter((p) => isAgent(p.id))
        .filter((p) => matches(state.query, [p.name, p.title, nameOf(p.represents ?? p.owner)]));
      return [
        el("h3", {}, "People"), people.length ? el("div", { className: "directory-users" }, ...people.map((p) => userCard(p, me, place, openSessions))) : empty("No matching people."),
        agents.length > 0 && el("h3", {}, "Agents"), agents.length > 0 && el("div", { className: "badges" }, ...agents.map((p) => agentCard(p, me, place))),
      ];
    });
  }
  state.update = update;
  return { root, update };
}
