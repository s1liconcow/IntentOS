// Directory projections are for display only. Org evaluates membership and inherited restrictions.
import { el, face, icon } from "./ui.js";
import { P, statusOf, unitPath } from "./platform.js";

export const unitLabel = (id) => {
  const path = unitPath(id);
  return (path.length > 1 ? path.slice(1) : path).map((u) => u.name).join(" › ");
};
export const memberships = (id) => P.groups.filter((g) => g.members.includes(id));
const policies = [["mail_blocked", "Email blocked"], ["office_only", "Office only"]];

export function restrictions(person) {
  return policies.flatMap(([key, label]) => {
    if (person[key]) return [label];
    if (!person["effective_" + key]) return [];
    const units = unitPath(person.ou).filter((u) => u[key]);
    const sources = [memberships(person.id).some((g) => g[key]) && "group",
      units.length && "OU (" + units.map((u) => u.name).join(", ") + ")"].filter(Boolean);
    return [sources.length ? label + " by " + sources.join(" and ") : label];
  }).join(" · ");
}

export function restrictionSources(path) {
  return policies.flatMap(([key, label]) => {
    const sources = path.filter((u) => u[key]).map((u) => u.name);
    return sources.length ? [label + " by " + sources.join(", ")] : [];
  }).join(" · ");
}

function member(p, open) {
  const state = statusOf(p.id), security = restrictions(p);
  return el("li", { className: "org-member", data: { person: p.id } },
    el("button", { type: "button", title: "View profile · " + p.title, data: { key: "profile-" + p.id }, onclick: () => open(p) },
      face(p.id, "tiny"), el("span", {}, p.name)),
    state !== "active" && el("small", {}, state === "ended" ? "Access ended" : "Suspended"),
    ...memberships(p.id).map((g) => el("button", { type: "button", className: "org-membership", title: "View group · " + g.name,
      data: { key: p.id + "-" + g.id }, onclick: () => open(g) }, icon("people", 13), el("span", {}, g.name))),
    security && el("small", { className: "org-security" }, security));
}

/** Keep the ancestors of a match, and show a whole subtree when its name matches.
 * Policy scope always includes the entire branch, even when a search hides people. */
export function orgMap(users, state, open, policyButton) {
  const root = P.units.find((u) => !u.parent);
  if (!root) return el("p", { className: "empty" }, "Reading organizational units…");
  const query = state.query.trim().toLowerCase();
  const includes = (text) => text?.toLowerCase().includes(query);
  const match = (p) => includes(p.name) || includes(p.title) || includes(p.email) ||
    memberships(p.id).some((g) => includes(g.name) || includes(g.email));

  function branch(unit, showAll = false) {
    showAll ||= includes(unit.name);
    const children = P.units.filter((u) => u.parent === unit.id).map((u) => branch(u, showAll));
    const direct = users.filter((p) => p.ou === unit.id);
    const members = [...direct, ...children.flatMap((child) => child.members)];
    const visible = showAll ? direct : direct.filter(match);
    const count = children.reduce((n, child) => n + child.count, visible.length);
    if (!showAll && !count && !children.some((c) => c.node)) return { members, count };

    const company = unit === root, expanded = !state.collapsed.has(unit.id);
    const scope = count === members.length ? String(count) : count + " of " + members.length;
    const label = scope + (members.length === 1 ? " person" : " people");
    const rules = restrictionSources([unit]);
    const toggle = () => {
      if (expanded) state.collapsed.add(unit.id);
      else state.collapsed.delete(unit.id);
      state.update();
    };
    const title = company
      ? el("div", { className: "org-company" }, icon("nodes", 23), el("h3", {}, unit.name),
        el("small", { aria: { live: "polite" } }, label + " · " + P.units.length + " OUs · " + P.groups.length + (P.groups.length === 1 ? " group" : " groups")))
      : el("button", { type: "button", className: "org-toggle", data: { key: "branch-" + unit.id },
        aria: { expanded: String(expanded), label: unit.name + ", " + label }, onclick: toggle },
        icon("back", 14), unit.name, el("span", { title: label }, scope));
    const node = el(company ? "section" : "li", { className: company ? "org-map" : "org-unit", data: { unit: unit.id } },
      el("header", {}, title, policyButton(unit, members)),
      rules && el("small", { className: "org-security" }, rules),
      expanded && children.length > 0 && el("ul", { className: "org-branches" }, ...children.map((c) => c.node)),
      expanded && visible.length > 0 && el("ul", { className: "org-members" }, ...visible.map((p) => member(p, open))),
      expanded && !children.length && !direct.length && el("small", { className: "org-empty" }, "No people assigned"));
    return { node, members, count };
  }

  return branch(root).node ?? el("p", { className: "empty" }, "No matching people, groups or organizational units.");
}
