//! `identity`: the `org` cell, and proof of who is asking (spec section 5.1).
//!
//! The stand-in: whoever starts a node hands it a list of people and session public keys. In the
//! full design a passkey on an attested device vouches for each key.

mod admin;
mod organization;
use organization::Organization;
mod signature;
#[cfg(test)]
mod tests;

use anyhow::{Context, Result};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
pub use signature::{Refused, Signed, content_digest, verify};
use stack_cell::{Command, Db, Event, Logic, NewEvent, Rejection};
use stack_policy::Engine;
use std::collections::{BTreeMap, BTreeSet};

pub const SETUP: &str = "service_setup";
const SESSION_LIFE: i64 = 12 * 3600 * 1_000_000;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Person {
    pub id: String,
    pub name: String,
    pub title: String,
    pub cost_center: String,
    pub approval_limit: i64,
    pub team: String,
    #[serde(default)]
    pub ou: String,
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub mail_blocked: bool,
    #[serde(default)]
    pub office_only: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile: Option<String>,
}

impl Person {
    fn read(attrs: &str) -> serde_json::Result<Self> {
        let mut person: Self = serde_json::from_str(attrs)?;
        person.email = admin::person_address(&person.id);
        // Initial enrollment and events from before units carry just the role.
        if person.ou.is_empty() {
            person.ou = format!("ou_{}", person.team);
        }
        Ok(person)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Group {
    pub id: String,
    pub slug: String,
    pub name: String,
    pub description: String,
    pub email: String,
    pub mail_blocked: bool,
    pub office_only: bool,
    pub members: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Unit {
    pub id: String,
    pub name: String,
    pub parent: Option<String>,
    pub mail_blocked: bool,
    pub office_only: bool,
}

fn lineage<'a>(units: &'a BTreeMap<String, Unit>, id: &str) -> impl Iterator<Item = &'a Unit> {
    std::iter::successors(units.get(id), |unit| units.get(unit.parent.as_ref()?))
}

struct Security {
    mail_blocked: bool,
    office_only: bool,
}

fn effective_security(person: &Person, groups: &BTreeMap<String, Group>, units: &BTreeMap<String, Unit>) -> Security {
    let mut settings = Security { mail_blocked: person.mail_blocked, office_only: person.office_only };
    for group in groups.values().filter(|group| group.members.iter().any(|id| id == &person.id)) {
        settings.mail_blocked |= group.mail_blocked;
        settings.office_only |= group.office_only;
    }
    for unit in lineage(units, &person.ou) {
        settings.mail_blocked |= unit.mail_blocked;
        settings.office_only |= unit.office_only;
    }
    settings
}

/// An AI agent. `scope` stands in for section 5.6's delegation: the actions it may take for `owner`.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Agent {
    pub id: String,
    pub name: String,
    pub title: String,
    /// Human custodian responsible for the enrolled session.
    pub owner: String,
    /// A non-human mandate never inherits the custodian's personal access.
    #[serde(default)]
    pub represents: Option<String>,
    pub scope: Vec<String>,
    /// Changes it may make in one second.
    pub per_second: i64,
    /// Whether it's someone's own assistant, and so sees what they see.
    #[serde(default)]
    pub assists: bool,
}

#[derive(Clone)]
pub struct Org {
    tables: Vec<String>,
    projector: String,
}

impl Default for Org {
    fn default() -> Self {
        let code = concat!(include_str!("org.sql"), include_str!("lib.rs"), include_str!("admin.rs"), include_str!("organization.rs"));
        Org {
            tables: ["principal", "session", "policy_version", "org_group", "group_member", "org_unit", "directory_audit", "chrome_policy", "delegation_scope"]
                .map(String::from).into(),
            projector: content_digest(code.as_bytes()),
        }
    }
}

fn text<'a>(body: &'a Value, key: &str) -> Result<&'a str, Rejection> {
    body[key].as_str().ok_or_else(|| Rejection::new("invalid", format!("{key} is missing")))
}

// Only exact DNS names can become Chrome URL filters. No patterns, ports or paths.
fn chrome_sites(input: &str) -> Result<Vec<String>, Rejection> {
    let mut sites = Vec::new();
    for line in input.lines().map(str::trim).filter(|s| !s.is_empty()) {
        let host = line.to_ascii_lowercase();
        let label = |s: &str| {
            (1..=63).contains(&s.len()) && !s.starts_with('-') && !s.ends_with('-')
                && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
        };
        if host.len() > 253 || !host.split('.').all(label)
            || !host.rsplit_once('.').is_some_and(|(_, tld)| tld.bytes().all(|c| c.is_ascii_alphabetic()))
        {
            return Err(Rejection::new("invalid", "use one exact domain per line, like www.example.org"));
        }
        if !sites.contains(&host) {
            sites.push(host);
        }
    }
    Ok(sites)
}

impl Logic for Org {
    fn schema(&self) -> &str {
        include_str!("org.sql")
    }
    fn tables(&self) -> &[String] {
        &self.tables
    }
    fn projector(&self) -> &str {
        &self.projector
    }
    fn label(&self, _: &str) -> &str {
        "internal"
    }

    fn describe(&mut self, db: &Db, object: &str) -> Result<String, Rejection> {
        // People and agents are already in the policy engine's own list.
        let exists: bool = db.query_row(
            "SELECT EXISTS(SELECT 1 FROM principal WHERE principal_id = ? AND kind IN ('person', 'agent'))",
            [object], |r| r.get(0),
        ).map_err(admin::sql)?;
        if !exists {
            return Err(Rejection::new("not_found", "there is no such account"));
        }
        Ok(stack_policy::principal(object).to_string())
    }

    fn decide(&mut self, db: &Db, cmd: &Command) -> Result<Vec<NewEvent>, Rejection> {
        use admin::{event, sql};
        if matches!(cmd.name.as_str(), "org.found" | "org.upgrade_policy" | "org.start_session" | "org.seed_groups") && cmd.actor != SETUP {
            return Err(admin::denied("only the node can enroll its initial directory"));
        }
        match cmd.name.as_str() {
            "org.found" | "org.upgrade_policy" => {
                let mut events = vec![event("org.policy_published", "policy_live", cmd.body["policy"].clone())];
                if cmd.name == "org.upgrade_policy" {
                    for a in cmd.body["agents"].as_array().into_iter().flatten() {
                        events.push(event("org.agent_revised",text(a,"id")?,a.clone()));
                    }
                    if db.query_row("SELECT EXISTS(SELECT 1 FROM chrome_policy)",[],|r|r.get::<_,bool>(0)).map_err(sql)? {
                        return Ok(events);
                    }
                }
                events.push(event("org.chrome_set", "chrome_policy", json!({
                    "version": 1, "sites": ["www.w3.org", "www.rfc-editor.org", "example.org", "www.debian.org", "www.kernel.org"]
                })));
                for p in cmd.body["people"].as_array().into_iter().flatten() {
                    events.push(event("org.person_added", text(p, "id")?, p.clone()));
                }
                for a in cmd.body["agents"].as_array().into_iter().flatten() {
                    if cmd.name == "org.found" { events.push(event("org.agent_added", text(a, "id")?, a.clone())); }
                }
                Ok(events)
            }
            "org.edit" => {
                let org = Organization::read(db).map_err(|e|admin::rejected(e.to_string()))?;
                Ok(vec![event("org.unit_edited","org_structure",org.edit(db,cmd)?)])
            }
            "org.seed_groups" => admin::seed_groups(db, &cmd.body),
            "org.set_chrome" => {
                let version: i64 = db.query_row("SELECT max(version) FROM chrome_policy", [], |r| r.get(0)).map_err(sql)?;
                if cmd.body["version"] != version {
                    return Err(Rejection::new("rejected", "Chrome policy has changed. Review the latest version"));
                }
                let sites = chrome_sites(text(&cmd.body, "sites")?)?;
                Ok(vec![event("org.chrome_set", "chrome_policy", json!({ "version": version + 1, "sites": sites }))])
            }
            "org.start_session" => {
                let person = text(&cmd.body, "person")?;
                let active: bool = db
                    .query_row("SELECT EXISTS(SELECT 1 FROM principal p LEFT JOIN principal own ON own.principal_id = p.owner_id
                        WHERE p.principal_id = ? AND p.state = 'active' AND (p.kind = 'person' OR (p.kind = 'agent' AND own.state = 'active')))",
                        [person], |r| r.get(0))
                    .map_err(sql)?;
                if !active {
                    return Err(Rejection::new("rejected", "that person has left"));
                }
                Ok(vec![event("org.session_started", text(&cmd.body, "session")?, cmd.body.clone())])
            }
            "org.grant" | "org.promote" => {
                let person = text(&cmd.body, "person")?;
                let actor = admin::admin(db, &cmd.actor)?;
                let required = if cmd.name == "org.grant" { "it" } else { "exec" };
                if actor.team != required || actor.id == person {
                    return Err(admin::denied("this access change requires the assigned reviewer"));
                }
                let attrs: String = db.query_row("SELECT attrs FROM principal WHERE principal_id=? AND kind='person' AND state='active'",
                    [person], |r| r.get(0)).map_err(sql)?;
                let mut person_data: Value = serde_json::from_str(&attrs).map_err(|_| Rejection::new("invalid", "invalid person"))?;
                let kind = match cmd.name.as_str() {
                    "org.grant" if person_data["team"] == "pending" => {
                        person_data["team"] = json!("eng");
                        person_data["ou"] = json!(if admin::read_units(db).map_err(sql)?.contains_key("ou_eng") { "ou_eng" } else { "ou_halden" });
                        person_data["title"] = json!("Platform engineer");
                        person_data["profile"] = json!("engineer");
                        "org.access_granted"
                    }
                    "org.promote" if person_data["profile"] == "engineer" => {
                        person_data["title"] = json!("Engineering lead");
                        person_data["profile"] = json!("lead");
                        person_data["approval_limit"] = json!(500_000);
                        "org.person_promoted"
                    }
                    _ => return Err(Rejection::new("rejected","this profile change is not available")),
                };
                Ok(vec![event(kind, person, json!({"person":person,"attrs":person_data,"evidence":cmd.body["evidence"]}))])
            }
            "org.end_person" => {
                let id = text(&cmd.body, "person")?;
                let actor = admin::admin(db, &cmd.actor)?;
                let (target, state) = admin::person(db, id)?;
                admin::can_end(&actor, &target)?;
                if !matches!(state.as_str(), "active" | "suspended") {
                    return Err(Rejection::new("rejected", "that person has already left"));
                }
                Ok(vec![event("org.person_ended", id, json!({ "person": id }))])
            }
            "org.end_agent" => {
                let agent = text(&cmd.body, "agent")?;
                let owner: String = db.query_row(
                    "SELECT owner_id FROM principal WHERE principal_id = ? AND kind = 'agent' AND state = 'active'",
                    [agent], |r| r.get(0),
                ).optional().map_err(sql)?.ok_or_else(|| admin::rejected("that agent has already been stopped"))?;
                if cmd.actor != owner {
                    admin::admin(db, &cmd.actor)?;
                }
                Ok(vec![event("org.agent_ended", agent, json!({ "agent": agent }))])
            }
            _ => admin::decide(db, cmd),
        }
    }

    fn answer(&mut self, db: &Db, name: &str, _: &str) -> Result<String, Rejection> {
        use admin::sql;
        match name {
            "org.chrome" => {
                db.query_row("SELECT json_object('version', version, 'sites', json(sites)) FROM chrome_policy ORDER BY version DESC LIMIT 1",
                    [], |r| r.get(0)).map_err(sql)
            }
            "org.people" => {
                let groups = admin::read_groups(db).map_err(sql)?;
                let units = admin::read_units(db).map_err(sql)?;
                let mut stmt = db.prepare("SELECT attrs, state, kind FROM principal WHERE kind IN ('person', 'agent') ORDER BY principal_id").map_err(sql)?;
                let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))).map_err(sql)?;
                let scopes = Organization::read(db).map_err(|e|admin::rejected(e.to_string()))?.scopes;
                let mut people = Vec::new();
                for row in rows {
                    let (attrs, state, kind) = row.map_err(sql)?;
                    let mut person = if kind == "person" {
                        Person::read(&attrs).map(|p| {
                            let settings = effective_security(&p, &groups, &units);
                            let mut projected = json!(p);
                            projected["effective_mail_blocked"] = json!(settings.mail_blocked);
                            projected["effective_office_only"] = json!(settings.office_only);
                            projected
                        })
                    } else {
                        serde_json::from_str(&attrs)
                    }.map_err(|e| admin::rejected(e.to_string()))?;
                    if let Some(active) = person["id"].as_str().and_then(|id|scopes.get(id)) {
                        person["scope"] = json!(active);
                    }
                    person["state"] = json!(state);
                    people.push(person);
                }
                Ok(json!(people).to_string())
            }
            "org.groups" => Ok(json!(admin::read_groups(db).map_err(sql)?.into_values().collect::<Vec<_>>()).to_string()),
            "org.organization" => {
                let mut out = json!(Organization::read(db).map_err(|e|admin::rejected(e.to_string()))?);
                out["restrictable"] = json!(organization::RESTRICTABLE);
                Ok(out.to_string())
            }
            "org.units" => Ok(json!(admin::read_units(db).map_err(sql)?.into_values().collect::<Vec<_>>()).to_string()),
            "org.sessions" => {
                let mut stmt = db.prepare(
                    "SELECT s.session_id, s.person_id, s.place, s.verified_at, s.expires_at, s.ended_at
                     FROM session s JOIN principal p ON p.principal_id = s.person_id
                     WHERE p.kind = 'person' ORDER BY s.verified_at DESC, s.session_id",
                ).map_err(sql)?;
                let rows = stmt.query_map([], |r| Ok(json!({
                    "id": r.get::<_, String>(0)?, "person": r.get::<_, String>(1)?, "place": r.get::<_, String>(2)?,
                    "verified_at": r.get::<_, i64>(3)?, "expires_at": r.get::<_, i64>(4)?, "ended_at": r.get::<_, Option<i64>>(5)?,
                }))).map_err(sql)?.collect::<rusqlite::Result<Vec<_>>>().map_err(sql)?;
                Ok(json!(rows).to_string())
            }
            "org.audit" => {
                let mut stmt = db.prepare(
                    "SELECT event_id, type, actor, object_id, person_id, recorded_at FROM directory_audit ORDER BY ordinal DESC LIMIT 200",
                ).map_err(sql)?;
                let rows = stmt.query_map([], |r| Ok(json!({
                    "id": r.get::<_, String>(0)?, "type": r.get::<_, String>(1)?, "actor": r.get::<_, String>(2)?,
                    "object": r.get::<_, String>(3)?, "person": r.get::<_, Option<String>>(4)?, "at": r.get::<_, i64>(5)?,
                }))).map_err(sql)?.collect::<rusqlite::Result<Vec<_>>>().map_err(sql)?;
                Ok(json!(rows).to_string())
            }
            // Everyone may read the rules, so a refusal can be looked up (section 5.2).
            "org.policies" => {
                let (version, schema, live): (i64, String, String) = db
                    .query_row("SELECT version, schema, live FROM policy_version ORDER BY version DESC LIMIT 1", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                    .map_err(sql)?;
                let rules = stack_policy::outlines(&schema, &live).map_err(|e| Rejection::new("rejected", e.to_string()))?;
                Ok(json!({ "version": version, "rules": rules }).to_string())
            }
            _ => Err(Rejection::new("not_found", "no such query")),
        }
    }

    fn apply(&mut self, db: &Db, e: &Event) -> Result<(), String> {
        let p: Value = serde_json::from_str(&e.payload).map_err(|e| e.to_string())?;
        let s = |k: &str| p[k].as_str();
        let done = match e.kind.as_str() {
            "org.unit_edited" => {
                Organization::apply(db,&e.payload)?;
                Ok(1)
            }
            "org.agent_revised" => db.execute(
                "UPDATE principal SET name=?,attrs=? WHERE principal_id=? AND kind='agent' AND owner_id=?",
                params![s("name"),e.payload,s("id"),s("owner")]),
            "org.policy_published" => {
                db.execute("INSERT INTO policy_version VALUES (?, ?, ?)", params![p["version"].as_i64(), s("schema"), s("live")])
            }
            "org.chrome_set" => {
                db.execute("INSERT INTO chrome_policy VALUES (?, ?)", params![p["version"].as_i64(), p["sites"].to_string()])
            }
            "org.person_added" => {
                db.execute("INSERT INTO principal VALUES (?, 'person', ?, NULL, 'active', ?)", params![s("id"), s("name"), e.payload])
            }
            "org.agent_added" => db.execute(
                "INSERT INTO principal VALUES (?, 'agent', ?, ?, 'active', ?)",
                params![s("id"), s("name"), s("owner"), e.payload],
            ),
            "org.access_granted" | "org.person_promoted" | "org.person_updated" | "org.person_security_changed" => db.execute(
                "UPDATE principal SET name = ?, attrs = ? WHERE principal_id = ?",
                params![p["attrs"]["name"].as_str(), p["attrs"].to_string(), s("person")],
            ).and_then(|rows| {
                if p["rekey"] != true { return Ok(rows); }
                db.execute("UPDATE session SET ended_at = ?1 WHERE ended_at IS NULL AND person_id IN (
                    SELECT principal_id FROM principal WHERE principal_id = ?2 OR owner_id = ?2
                )", params![e.recorded_at, s("person")])
            }),
            "org.agent_ended" => db
                .execute("UPDATE principal SET state = 'ended' WHERE principal_id = ?", [s("agent")])
                .and_then(|_| db.execute("UPDATE session SET ended_at = ? WHERE person_id = ? AND ended_at IS NULL", params![e.recorded_at, s("agent")])),
            "org.session_started" => db.execute(
                "INSERT INTO session VALUES (?, ?, ?, ?, ?, ?, NULL)",
                params![s("session"), s("person"), s("public_key"), s("place"), e.recorded_at, e.recorded_at + SESSION_LIFE],
            ),
            "org.session_revoked" => db.execute(
                "UPDATE session SET ended_at = ? WHERE session_id = ? AND ended_at IS NULL", params![e.recorded_at, s("session")],
            ),
            "org.person_suspended" | "org.person_ended" => db
                .execute("UPDATE principal SET state = ? WHERE principal_id = ?", params![
                    if e.kind == "org.person_suspended" { "suspended" } else { "ended" }, s("person")
                ])
                .and_then(|_| {
                    db.execute(
                        "UPDATE session SET ended_at = ?1 WHERE ended_at IS NULL AND person_id IN (
                            SELECT principal_id FROM principal WHERE principal_id = ?2 OR owner_id = ?2
                        )", params![e.recorded_at, s("person")],
                    )
                })
                .and_then(|_| {
                    if e.kind == "org.person_ended" {
                        db.execute("DELETE FROM group_member WHERE person_id = ?", [s("person")])
                    } else {
                        Ok(0)
                    }
                }),
            "org.person_restored" => db.execute("UPDATE principal SET state = 'active' WHERE principal_id = ?", [s("person")]),
            "org.group_created" => db.execute(
                "INSERT INTO org_group VALUES (?, ?, ?, ?, ?, ?)",
                params![s("id"), s("slug"), s("name"), s("description"), p["mail_blocked"].as_bool().unwrap_or(false), p["office_only"].as_bool().unwrap_or(false)],
            ),
            "org.group_updated" => db.execute(
                "UPDATE org_group SET name = ?, description = ?, mail_blocked = ?, office_only = ? WHERE group_id = ?",
                params![s("name"), s("description"), p["mail_blocked"].as_bool().unwrap_or(false), p["office_only"].as_bool().unwrap_or(false), s("id")],
            ),
            "org.group_member_added" => db.execute("INSERT INTO group_member VALUES (?, ?)", params![s("group"), s("person")]),
            "org.group_member_removed" => db.execute("DELETE FROM group_member WHERE group_id = ? AND person_id = ?", params![s("group"), s("person")]),
            "org.unit_security_changed" => db.execute(
                "UPDATE org_unit SET mail_blocked = ?, office_only = ? WHERE unit_id = ?",
                params![p["mail_blocked"].as_bool(), p["office_only"].as_bool(), s("unit")],
            ),
            other => return Err(format!("unknown event {other}")),
        };
        done.and_then(|_| db.execute(
            "INSERT INTO directory_audit VALUES (?, ?, ?, ?, ?, ?, ?)",
            params![e.ordinal, e.id, e.kind, e.actor, e.object, p["person"].as_str(), e.recorded_at],
        )).map(|_| ()).map_err(|e| e.to_string())
    }
}

#[derive(Clone, Debug)]
pub struct SessionKey {
    pub person: String,
    pub public_key: String,
    pub place: String,
    pub verified_at: i64,
    pub expires_at: i64,
}

/// A node's copy of `org`, in the form each request needs it.
pub struct Directory {
    pub people: Vec<(Person, bool)>, // and whether they're still here
    pub agents: BTreeMap<String, (Agent, bool)>,
    pub groups: BTreeMap<String, Group>,
    /// Setup only provisions channels for groups it actually created.
    pub sample_groups: BTreeSet<String>,
    pub units: BTreeMap<String, Unit>,
    pub organization: Organization,
    pub sessions: BTreeMap<String, SessionKey>, // live ones only
    pub engine: Engine,
}

impl Directory {
    /// The human, team or service an agent acts for. None for anyone who isn't an agent.
    pub fn acts_for(&self, id: &str) -> Option<&str> {
        self.agents.get(id).map(|(a, _)| a.represents.as_deref().unwrap_or(&a.owner))
    }
    pub fn active(&self, person: &str) -> bool {
        self.people.iter().any(|(p, active)| *active && p.id == person)
    }
    pub fn person(&self, id: &str) -> Option<&Person> {
        self.people.iter().find(|(p, _)| p.id == id).map(|(p, _)| p)
    }
    pub fn group(&self, id: &str) -> Option<&Group> {
        self.groups.get(id)
    }
    pub fn office_only(&self, id: &str) -> bool {
        self.person(self.acts_for(id).unwrap_or(id)).is_some_and(|p| effective_security(p, &self.groups, &self.units).office_only)
    }
    pub fn mail_blocked(&self, id: &str) -> bool {
        self.person(self.acts_for(id).unwrap_or(id)).is_some_and(|p| effective_security(p, &self.groups, &self.units).mail_blocked)
    }
    /// None until `org` has been founded.
    pub fn read(db: &Db) -> Result<Option<Directory>> {
        let Some((version, schema, live)) =
            db.query_row("SELECT version, schema, live FROM policy_version ORDER BY version DESC LIMIT 1", [], |r| {
                Ok((r.get(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))
            }).optional()?
        else {
            return Ok(None);
        };
        let mut stmt = db.prepare("SELECT attrs, state = 'active' FROM principal WHERE kind = 'person'")?;
        let rows: Vec<(String, bool)> = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
        let mut people = Vec::new();
        for (attrs, active) in rows {
            people.push((Person::read(&attrs).context("person")?, active));
        }
        let organization = Organization::read(db)?;
        let mut agents = BTreeMap::new();
        let mut stmt = db.prepare("SELECT attrs, state = 'active' FROM principal WHERE kind = 'agent'")?;
        for row in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?)))? {
            let (attrs, active) = row?;
            let mut a: Agent = serde_json::from_str(&attrs).context("agent")?;
            if let Some(scope) = organization.scopes.get(&a.id) { a.scope.retain(|act|scope.contains(act)); }
            agents.insert(a.id.clone(), (a, active));
        }
        let mut stmt = db.prepare("SELECT session_id, person_id, public_key, verified_at, expires_at, place FROM session WHERE ended_at IS NULL")?;
        let sessions = stmt
            .query_map([], |r| {
                Ok((r.get(0)?, SessionKey { person: r.get(1)?, public_key: r.get(2)?, verified_at: r.get(3)?, expires_at: r.get(4)?, place: r.get(5)? }))
            })?
            .collect::<Result<_, _>>()?;
        let groups = admin::read_groups(db)?;
        let sample_groups = db.prepare("SELECT object_id FROM directory_audit WHERE actor = ? AND type = 'org.group_created'")?
            .query_map([SETUP], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        let units = admin::read_units(db)?;
        let mut entities = vec![json!({ "uid": stack_policy::principal(SETUP), "attrs": {}, "parents": [] })];
        for id in units.keys() {
            entities.push(json!({ "uid": { "type": "Team", "id": id }, "attrs": {}, "parents": [] }));
        }
        let mut memberships: BTreeMap<&str, Vec<Value>> = BTreeMap::new();
        for group in groups.values() {
            let team = json!({ "type": "Team", "id": group.id });
            for member in &group.members {
                memberships.entry(member).or_default().push(team.clone());
            }
            entities.push(json!({ "uid": team, "attrs": {}, "parents": [] }));
        }
        for (p, active) in &people {
            let team = json!({ "type": "Team", "id": p.team });
            if !entities.iter().any(|e| e["uid"] == team) {
                entities.push(json!({ "uid": team, "attrs": {}, "parents": [] }));
            }
            let mut parents = vec![team];
            if *active {
                // The v8 schema permits Person in Team, so give the person
                // each OU directly, keeping it distinct from role and group IDs.
                parents.extend(lineage(&units, &p.ou).map(|unit| json!({ "type": "Team", "id": unit.id })));
                if let Some(groups) = memberships.remove(p.id.as_str()) {
                    parents.extend(groups);
                }
            }
            let settings = effective_security(p, &groups, &units);
            entities.push(json!({
                "uid": stack_policy::principal(&p.id),
                "attrs": { "cost_center": p.cost_center, "approval_limit": p.approval_limit, "mail_blocked": settings.mail_blocked, "office_only": settings.office_only },
                "parents": parents,
            }));
        }
        for (a, _) in agents.values() {
            let owner = json!({ "__entity": stack_policy::principal(&a.owner) });
            entities.push(json!({ "uid": stack_policy::principal(&a.id), "attrs": { "owner": owner, "per_second": a.per_second, "assists": a.assists }, "parents": [] }));
        }
        let engine = Engine::load(version, &schema, &live, Value::Array(entities))?;
        Ok(Some(Directory { people, agents, groups, sample_groups, units, organization, sessions, engine }))
    }
}
