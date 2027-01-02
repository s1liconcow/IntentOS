//! The organization is small. Each accepted edit records a complete, versioned tree.
//! OUs can narrow a person's existing permissions, never grant an administrative role.
use super::{Person, admin};
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use stack_cell::Db;
use stack_cell::{Command, Rejection};
use std::collections::{BTreeMap, BTreeSet};

const ROOT: &str = "ou_halden";
pub const RESTRICTABLE: &[&str] = &[
    "draft_app",
    "publish_app",
    "create_record",
    "approve_record",
    "auto_approve",
    "request_po",
    "approve_po",
    "set_cap",
    "post_message",
    "make_artifact",
    "schedule",
    "start_call",
];

#[derive(Clone, Serialize, Deserialize)]
pub struct Unit {
    id: String,
    name: String,
    parent: Option<String>,
    blocked: BTreeSet<String>,
}

#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Organization {
    pub version: i64,
    units: Vec<Unit>,
    members: BTreeMap<String, String>,
    pub scopes: BTreeMap<String, BTreeSet<String>>,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
enum Edit {
    Add {
        name: String,
        parent: String,
    },
    Move {
        unit: String,
        name: String,
        parent: String,
        before: Option<String>,
    },
    Remove {
        unit: String,
    },
    Assign {
        person: String,
        unit: String,
    },
    Restrict {
        unit: String,
        blocked: BTreeSet<String>,
    },
    Scope {
        agent: String,
        actions: BTreeSet<String>,
    },
}

fn invalid(msg: impl ToString) -> Rejection {
    Rejection::new("invalid", msg.to_string())
}

impl Organization {
    // Build the editable view from the directory each time. Profile changes,
    // security edits and structural edits all use the same membership and parents.
    pub fn read(db: &Connection) -> anyhow::Result<Self> {
        let version = db.query_row("SELECT coalesce(max(ordinal),0)+1 FROM directory_audit WHERE type LIKE 'org.unit_%' OR type LIKE 'org.person_%' OR type LIKE 'org.agent_%'", [], |r| r.get(0))?;
        let mut units = vec![];
        let mut stmt = db.prepare(
            "SELECT unit_id,name,parent,blocked FROM org_unit ORDER BY position,unit_id",
        )?;
        let mut rows = stmt.query([])?;
        while let Some(r) = rows.next()? {
            units.push(Unit {
                id: r.get(0)?,
                name: r.get(1)?,
                parent: r.get(2)?,
                blocked: serde_json::from_str(&r.get::<_, String>(3)?)?,
            });
        }
        let mut members = BTreeMap::new();
        let mut stmt = db.prepare("SELECT attrs FROM principal WHERE kind='person'")?;
        for row in stmt.query_map([], |r| r.get::<_, String>(0))? {
            let p = Person::read(&row?)?;
            members.insert(p.id, p.ou);
        }
        let mut scopes = BTreeMap::new();
        let mut stmt = db.prepare("SELECT agent, actions FROM delegation_scope")?;
        for row in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
            let (id, s) = row?;
            scopes.insert(id, serde_json::from_str(&s)?);
        }
        Ok(Self {
            version,
            units,
            members,
            scopes,
        })
    }

    pub fn apply(db: &Db, payload: &str) -> Result<(), String> {
        let edit: Self = serde_json::from_str(payload).map_err(|e| e.to_string())?;
        edit.persist(db).map_err(|e| e.to_string())
    }

    fn persist(self, db: &Db) -> rusqlite::Result<()> {
        // Upserts preserve the independently managed mail and office restrictions.
        let existing = admin::read_units(db)?;
        for (i, u) in self.units.iter().enumerate() {
            db.execute("INSERT INTO org_unit(unit_id,name,parent,position,blocked) VALUES(?,?,?,?,?)
                ON CONFLICT(unit_id) DO UPDATE SET name=excluded.name,parent=excluded.parent,position=excluded.position,blocked=excluded.blocked",
                params![u.id,u.name,u.parent,i as i64,json!(u.blocked).to_string()])?;
        }
        for (person, unit) in self.members {
            let attrs: String = db.query_row(
                "SELECT attrs FROM principal WHERE principal_id=? AND kind='person'",
                [&person],
                |r| r.get(0),
            )?;
            let mut profile = Person::read(&attrs).map_err(|e| {
                rusqlite::Error::FromSqlConversionFailure(
                    0,
                    rusqlite::types::Type::Text,
                    Box::new(e),
                )
            })?;
            if profile.ou != unit {
                profile.ou = unit;
                db.execute(
                    "UPDATE principal SET attrs=? WHERE principal_id=?",
                    params![json!(profile).to_string(), person],
                )?;
            }
        }
        for id in existing
            .keys()
            .filter(|id| !self.units.iter().any(|u| &u.id == *id))
        {
            db.execute("DELETE FROM org_unit WHERE unit_id=?", [id])?;
        }
        for (agent, actions) in self.scopes {
            db.execute("INSERT INTO delegation_scope VALUES(?,?) ON CONFLICT(agent) DO UPDATE SET actions=excluded.actions",params![agent,json!(actions).to_string()])?;
        }
        Ok(())
    }

    fn ancestors(&self, person: &str) -> Vec<&Unit> {
        let mut v = vec![];
        let mut at = self.members.get(person);
        while let Some(u) = self.units.iter().find(|u| Some(&u.id) == at) {
            v.push(u);
            at = u.parent.as_ref();
        }
        v
    }

    pub fn blocked(&self, person: &str) -> BTreeSet<&str> {
        let mut blocked = BTreeSet::new();
        let mut at = self.members.get(person);
        while let Some(unit) = self.units.iter().find(|u| Some(&u.id) == at) {
            blocked.extend(unit.blocked.iter().map(String::as_str));
            at = unit.parent.as_ref();
        }
        blocked
    }

    fn index(&self, id: &str) -> Result<usize, Rejection> {
        self.units
            .iter()
            .position(|u| u.id == id)
            .ok_or_else(|| invalid("that OU no longer exists"))
    }

    fn destination(&self, id: &str, name: &str, parent: &str) -> Result<(), Rejection> {
        if id == ROOT {
            return Err(invalid("the company root cannot be moved"));
        }
        if name.is_empty() || name.chars().count() > 60 || name.chars().any(char::is_control) {
            return Err(invalid("use a name with 1 to 60 characters"));
        }
        if self.units.iter().any(|u| {
            u.id != id
                && u.parent.as_deref() == Some(parent)
                && u.name.to_lowercase() == name.to_lowercase()
        }) {
            return Err(invalid("an OU with this name already exists here"));
        }
        let mut at = Some(parent);
        while let Some(next) = at {
            if next == id {
                return Err(invalid("an OU cannot contain itself"));
            }
            at = self.units[self.index(next)?].parent.as_deref();
        }
        Ok(())
    }

    pub fn edit(mut self, db: &Db, cmd: &Command) -> Result<Value, Rejection> {
        if cmd.body["version"] != self.version {
            return Err(Rejection::new(
                "rejected",
                "the organization changed, reopen this edit",
            ));
        }
        let change: Edit =
            serde_json::from_str(super::text(&cmd.body, "change")?).map_err(invalid)?;
        let actor = admin::admin(db, &cmd.actor)?;
        let prior = self.clone();
        match change {
            Edit::Add { name, parent } => {
                let id = format!("ou_{}", cmd.id.trim_start_matches("cmd_"));
                if self.index(&id).is_ok() {
                    return Err(invalid("that OU already exists"));
                }
                self.destination(&id, name.trim(), &parent)?;
                self.units.push(Unit {
                    id,
                    parent: Some(parent),
                    name: name.trim().into(),
                    blocked: BTreeSet::new(),
                });
            }
            Edit::Move {
                unit,
                name,
                parent,
                before,
            } => {
                self.destination(&unit, name.trim(), &parent)?;
                let i = self.index(&unit)?;
                let mut moved = self.units.remove(i);
                let position = match before {
                    Some(id) => self
                        .units
                        .iter()
                        .position(|u| u.id == id && u.parent.as_ref() == Some(&parent))
                        .ok_or_else(|| invalid("choose a position in the destination OU"))?,
                    None => self.units.len(),
                };
                moved.name = name.trim().into();
                moved.parent = Some(parent);
                self.units.insert(position, moved);
            }
            Edit::Remove { unit } => {
                let i = self.index(&unit)?;
                let parent = self.units[i]
                    .parent
                    .clone()
                    .ok_or_else(|| invalid("the company root cannot be removed"))?;
                // Promote children and members together. A name collision needs a rename first.
                for child in self
                    .units
                    .iter()
                    .filter(|u| u.parent.as_ref() == Some(&unit))
                {
                    if self.units.iter().any(|u| {
                        u.id != unit
                            && u.parent.as_ref() == Some(&parent)
                            && u.name.to_lowercase() == child.name.to_lowercase()
                    }) {
                        return Err(invalid(
                            "rename the child OU that shares a name with its new sibling first",
                        ));
                    }
                }
                self.units.remove(i);
                for child in &mut self.units {
                    if child.parent.as_ref() == Some(&unit) {
                        child.parent = Some(parent.clone());
                    }
                }
                for member in self.members.values_mut() {
                    if *member == unit {
                        *member = parent.clone();
                    }
                }
            }
            Edit::Assign { person, unit } => {
                self.index(&unit)?;
                *self
                    .members
                    .get_mut(&person)
                    .ok_or_else(|| invalid("unknown person"))? = unit;
            }
            Edit::Restrict { unit, blocked } => {
                if blocked.iter().any(|a| !RESTRICTABLE.contains(&a.as_str())) {
                    return Err(invalid("unknown OU restriction"));
                }
                let i = self.index(&unit)?;
                self.units[i].blocked = blocked;
            }
            Edit::Scope { agent, actions } => {
                let attrs: String = db.query_row("SELECT attrs FROM principal WHERE principal_id = ? AND kind = 'agent' AND state = 'active'",
                    [&agent], |r| r.get(0)).map_err(|_| invalid("unknown or stopped agent"))?;
                let original: super::Agent = serde_json::from_str(&attrs).map_err(invalid)?;
                if original.represents.is_none() {
                    let (target, _) = admin::person(db, &original.owner)?;
                    admin::manages(&actor, &target)?;
                }
                if actions.iter().any(|a| !original.scope.contains(a)) {
                    return Err(invalid(
                        "that permission is outside this agent's delegation",
                    ));
                }
                self.scopes.insert(agent, actions);
            }
        }
        // Reparenting or removing an ancestor must not bypass the executive
        // check for managing an administrator's inherited restrictions.
        for person in self.members.keys() {
            if prior
                .ancestors(person)
                .iter()
                .map(|u| (&u.id, &u.blocked))
                .ne(self.ancestors(person).iter().map(|u| (&u.id, &u.blocked)))
            {
                let (target, _) = admin::person(db, person)?;
                admin::manages(&actor, &target)?;
            }
        }
        self.version += 1;
        Ok(json!(self))
    }
}
