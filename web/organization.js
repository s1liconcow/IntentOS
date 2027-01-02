import { el, face, icon, nameOf, whois } from "./ui.js";
import { ORG, P, directoryPeople, ended, run } from "./platform.js";
import { AGENTS, delegation } from "./seed.js";
import { ACTIONS } from "./rules.js";
import { choice, editForm, field } from "./editor.js";

const button = (label, onclick, className = "", glyph) => el("button", { type: "button", onclick, className }, glyph && icon(glyph, 16), label);
const note = (text) => el("p", { className: "soft" }, text);
const canEdit = () => ["it", "exec"].includes(whois(P.person).team) && !P.away.has(P.person) && !ended(P.person);
const readOnly = () => !canEdit() && el("p", { className: "readonly" }, icon("lock", 16), "Read only. IT and Executive can edit from the office.");
const save = (version, change, what) => run(ORG, "org.edit", { version, change: JSON.stringify(change) }, { what, place: "rules" });
const count = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

function checklist(actions, selected, inherited = new Map()) {
  const inputs = actions.map((value) => el("input", { type: "checkbox", value, checked: selected.includes(value) || inherited.has(value), disabled: inherited.has(value) }));
  return {
    box: el("div", { className: "permissions" }, ...inputs.map((i) =>
      el("label", {}, i, el("span", {}, ACTIONS[i.value] ?? i.value.replaceAll("_", " "), inherited.has(i.value) && el("small", {}, `Blocked by ${inherited.get(i.value)}`))))),
    values: () => inputs.filter((i) => i.disabled ? selected.includes(i.value) : i.checked).map((i) => i.value),
  };
}

export function organization(state, again) {
  const { version, units, members, restrictable } = P.organization;
  const PEOPLE = directoryPeople().filter((p)=>members[p.id]);
  const lookup = (id) => units.find((u) => u.id === id);
  const root = units.find((u) => !u.parent), current = lookup(state.unit) ?? root, unit = current.id;
  const kids = (id) => units.filter((u) => u.parent === id);
  const direct = (id) => PEOPLE.filter((p) => members[p.id] === id);
  const total = (id) => direct(id).length + kids(id).reduce((n, c) => n + total(c.id), 0);
  const lineage = (u) => u ? [...lineage(lookup(u.parent)), u] : [];
  const subtree = (u) => [u, ...kids(u.id).flatMap(subtree)];
  const path = lineage(current), options = subtree(root).map((u) => [u.id, lineage(u).map((x) => x.name).join(" / ")]);
  const inherited = new Map(path.slice(0, -1).flatMap((u) => u.blocked.map((a) => [a, u.name])));
  const blocked = new Set([...inherited.keys(), ...current.blocked]);
  const select = (id) => { state.unit = id; again(); };
  const picker = choice(options.map(([id, name]) => [id, name.replace(root.name + " / ", "")]), unit);
  picker.className = "org-picker";
  picker.setAttribute("aria-label", "Select organizational unit");
  picker.onchange = () => select(picker.value);
  function edit(add) {
    const name = el("input", { required: true, maxLength: 60, value: add ? "" : current.name, placeholder: "e.g. Product design" });
    const parent = choice(options.filter(([id]) => add || !lineage(lookup(id)).includes(current)), add ? unit : current.parent);
    const position = el("select", {});
    const positions = () => {
      const siblings = kids(parent.value);
      position.replaceChildren(...siblings.filter((s) => s.id !== unit).map((s) => el("option", { value: s.id }, `Before ${s.name}`)),
        el("option", { value: "" }, "Last"));
      position.value = current.parent === parent.value ? siblings[siblings.indexOf(current) + 1]?.id ?? "" : "";
      position.disabled = position.options.length === 1;
    };
    parent.onchange = positions;
    positions();
    editForm(add ? "Add OU" : "Move or rename OU", [field("OU name", name), field("Parent OU", parent),
      !add && field("Position", position),
      note(add ? "The new unit inherits its parent's restrictions." : "Members and child units move together and inherit restrictions from the new parent.")],
    add ? "Add OU" : "Save changes", async () => {
      const r = await save(version, { op: add ? "add" : "move", ...(add ? {} : { unit, before: position.value || null }), name: name.value.trim(), parent: parent.value },
        add ? `Add ${name.value.trim()}` : `Update ${current.name}`);
      if (r.ok && add) select(`ou_${r.id.slice(4)}`);
      return r;
    });
  }
  function remove() {
    const parent = lookup(current.parent);
    editForm(`Remove ${current.name}?`, [
      el("p", {}, `${count(direct(unit).length, "direct member")} and ${count(kids(unit).length, "child unit")} will move to ${parent.name}.`),
      note("People keep their accounts. Any restrictions set on this unit will be removed."),
    ], "Remove OU", async () => {
      const r = await save(version, { op: "remove", unit }, `Remove ${current.name}`);
      if (r.ok) select(current.parent);
      return r;
    }, { danger: true });
  }
  function assign(p) {
    const list = PEOPLE.filter((x) => members[x.id] !== unit && !ended(x.id));
    const person = p ? null : choice(list.map((x) => [x.id, `${x.name} · ${lookup(members[x.id]).name}`]));
    const dest = p ? choice(options.filter(([id]) => id !== unit)) : null;
    editForm(p ? `Move ${p.name}` : `Add member to ${current.name}`,
      [p ? field("Destination OU", dest) : field("Move from another unit", person),
        note("The new unit's restrictions will apply. Team roles and cost centers stay the same.")],
      "Move member", () => {
        const id = p?.id ?? person.value, to = dest?.value ?? unit;
        return save(version, { op: "assign", unit: to, person: id }, `Move ${nameOf(id)} to ${lookup(to).name}`);
      });
  }
  function restrict() {
    const list = checklist(restrictable, current.blocked, inherited);
    editForm(`Restrictions · ${current.name}`, [
      el("p", {}, "Select actions to block for this unit, its children and members' personal agents."),
      note("Unchecked actions still need approval under the company's rules. Inherited restrictions can only be changed at their source."),
      list.box,
    ], "Save restrictions", () => save(version, { op: "restrict", unit, blocked: list.values() }, `Update restrictions for ${current.name}`));
  }
  const tree = (u) => el("li", {},
    el("button", { type: "button", data: { key: u.id }, aria: { pressed: String(u.id === unit) }, onclick: () => select(u.id) },
      icon(u.parent ? "folder" : "view", 17), el("span", {}, u.name), el("small", { title: "Members including child units" }, String(total(u.id)))),
    kids(u.id).length > 0 && el("ul", {}, ...kids(u.id).map(tree)));
  const people = direct(unit), editable = canEdit();
  return [
    readOnly(),
    el("div", { className: "org-layout" },
      el("aside", {},
        el("div", { className: "org-heading" }, el("h3", {}, "Organizational units"), editable && button("Add OU", () => edit(true), "primary", "plus")),
        picker, el("ul", { className: "org-tree" }, tree(root))),
      el("section", { className: "org-info", aria: { label: "Selected unit" } },
        el("div", {}, note(path.length > 1 ? path.slice(0, -1).map((x) => x.name).join(" / ") : "Company root"),
          el("h3", { className: "org-name" }, current.name),
          note(`${count(total(unit), "member")} · ${count(kids(unit).length, "child unit")}`)),
        editable && current.parent && el("div", { className: "acts" },
          button("Move or rename", () => edit(false), "", "pen"), button("Remove OU", remove, "quiet danger-text")),
        el("section", {}, el("div", { className: "org-heading" }, el("h3", {}, "Restrictions"), editable && button("Edit restrictions", restrict, "", "shield")),
          blocked.size ? el("ul", { className: "blocked" }, ...[...blocked].map((a) => el("li", {}, icon("lock", 15), ACTIONS[a],
            el("small", {}, inherited.has(a) ? `From ${inherited.get(a)}` : "This unit"))))
            : note("Company rules apply. This unit has no additional restrictions.")),
        el("section", {}, el("div", { className: "org-heading" }, el("h3", {}, "Direct members"),
          editable && PEOPLE.some((p) => members[p.id] !== unit && !ended(p.id)) && button("Add member", () => assign(), "", "plus")),
          !people.length && note(total(unit) ? "Select a child unit to see its members." : "No one is assigned here yet."),
          ...people.map((p) => el("div", { className: "org-member" }, face(p.id, "small"),
            el("div", {}, el("b", {}, p.name), el("small", {}, ended(p.id) ? "Access ended" : p.title)),
            editable && !ended(p.id) && button("Move", () => assign(p))))))),
  ];
}

export function agents(state, again) {
  const { scopes, version } = P.organization;
  const filter = state.group ?? "All";
  function permissions(a, active) {
    const list = checklist(a.scope, active);
    const edits = canEdit() && !ended(a.id);
    if (!edits) for (const input of list.box.querySelectorAll("input")) input.disabled = true;
    editForm(a.name, [el("p", {}, `${delegation(a)} · ${nameOf(a.represents ?? a.owner)}`),
      note(a.assists || delegation(a) === "Human" ? "The person must also have permission for each action." :
        delegation(a) === "Team" ? "Access is limited to open channels, assigned team channels and the team's budget." :
          "This service can read public app and policy information and participate in open channels."),
      el("h3", {}, "Allowed actions"), list.box,
      note("Uncheck to revoke a permission. Only actions in the original delegation can be restored.")],
    edits ? "Save permissions" : "Done", () => edits ? save(version, { op: "scope", agent: a.id, actions: list.values() }, `Change permissions for ${a.name}`) : { ok: true });
  }
  return [
    readOnly(),
    el("div", { className: "org-heading" }, el("h3", {}, "Agent permissions"),
      el("div", { className: "pick", aria: { role: "group", label: "Agent identity" } }, ...["All", "Human", "Team", "Service"].map((g) =>
        el("button", { type: "button", aria: { pressed: String(filter === g) }, onclick: () => { state.group = g; again(); } }, g)))),
    el("ul", { className: "agent-list" }, ...AGENTS.filter((a) => filter === "All" || delegation(a) === filter).map((a) => {
      const active = scopes[a.id] ?? a.scope;
      return el("li", { className: ended(a.id) ? "gone" : "" }, face(a.id),
        el("div", {}, el("b", {}, a.name), el("small", {}, a.title)),
        el("div", {}, el("small", {}, delegation(a)), nameOf(a.represents ?? a.owner)),
        button(ended(a.id) ? "Stopped" : count(active.length, "permission"), () => permissions(a, active), "", "key"));
    })),
  ];
}
