//! `identity`: the `org` cell, and proof of who is asking (spec section 5.1).
//!
//! The stand-in: whoever starts a node hands it a list of people and session public keys. In the
//! full design a passkey on an attested device vouches for each key.

mod signature;

use anyhow::{Context, Result};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
pub use signature::{Refused, Signed, content_digest, verify};
use stack_cell::{Command, Db, Event, Logic, NewEvent, Rejection};
use stack_policy::Engine;
use std::collections::BTreeMap;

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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile: Option<String>,
}

/// An AI agent. `scope` stands in for section 5.6's delegation: the actions it may take for `owner`.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Agent {
    pub id: String,
    pub name: String,
    pub title: String,
    pub owner: String,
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
        let code = concat!(include_str!("org.sql"), include_str!("lib.rs"));
        Org {
            tables: ["principal", "session", "policy_version"].map(String::from).into(),
            projector: content_digest(code.as_bytes()),
        }
    }
}

fn text<'a>(body: &'a Value, key: &str) -> Result<&'a str, Rejection> {
    body[key].as_str().ok_or_else(|| Rejection::new("invalid", format!("{key} is missing")))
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

    fn describe(&mut self, _: &Db, object: &str) -> Result<String, Rejection> {
        // People and agents are already in the policy engine's own list.
        Ok(stack_policy::principal(object).to_string())
    }

    fn decide(&mut self, db: &Db, cmd: &Command) -> Result<Vec<NewEvent>, Rejection> {
        let sql = |e: rusqlite::Error| Rejection::new("rejected", e.to_string());
        let event = |kind: &str, object: &str, payload: Value| NewEvent {
            kind: kind.into(),
            object: object.into(),
            effective_at: None,
            payload: payload.to_string(),
        };
        match cmd.name.as_str() {
            "org.found" => {
                let mut events = vec![event("org.policy_published", "policy_live", cmd.body["policy"].clone())];
                for p in cmd.body["people"].as_array().into_iter().flatten() {
                    events.push(event("org.person_added", text(p, "id")?, p.clone()));
                }
                for a in cmd.body["agents"].as_array().into_iter().flatten() {
                    events.push(event("org.agent_added", text(a, "id")?, a.clone()));
                }
                Ok(events)
            }
            "org.start_session" => {
                let person = text(&cmd.body, "person")?;
                let active: bool = db
                    .query_row("SELECT count(*) FROM principal WHERE principal_id = ? AND state = 'active'", [person], |r| r.get(0))
                    .map_err(sql)?;
                if !active {
                    return Err(Rejection::new("rejected", "that person has left"));
                }
                Ok(vec![event("org.session_started", text(&cmd.body, "session")?, cmd.body.clone())])
            }
            "org.grant" | "org.promote" => {
                let person = text(&cmd.body, "person")?;
                let attrs: String = db.query_row("SELECT attrs FROM principal WHERE principal_id=? AND kind='person' AND state='active'",
                    [person], |r| r.get(0)).map_err(sql)?;
                let mut person_data: Value = serde_json::from_str(&attrs).map_err(|_| Rejection::new("invalid", "invalid person"))?;
                let kind = match cmd.name.as_str() {
                    "org.grant" if person_data["team"] == "pending" => {
                        person_data["team"] = json!("eng");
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
                let person = text(&cmd.body, "person")?;
                let active: bool = db
                    .query_row("SELECT count(*) FROM principal WHERE principal_id = ? AND state = 'active'", [person], |r| r.get(0))
                    .map_err(sql)?;
                if !active {
                    return Err(Rejection::new("rejected", "that person has already left"));
                }
                Ok(vec![event("org.person_ended", person, json!({ "person": person }))])
            }
            "org.end_agent" => {
                let agent = text(&cmd.body, "agent")?;
                let active: bool = db
                    .query_row("SELECT count(*) FROM principal WHERE principal_id = ? AND kind = 'agent' AND state = 'active'", [agent], |r| r.get(0))
                    .map_err(sql)?;
                if !active {
                    return Err(Rejection::new("rejected", "that agent has already been stopped"));
                }
                Ok(vec![event("org.agent_ended", agent, json!({ "agent": agent }))])
            }
            _ => Err(Rejection::new("invalid", "no such command")),
        }
    }

    fn answer(&mut self, db: &Db, name: &str, _: &str) -> Result<String, Rejection> {
        let sql = |e: rusqlite::Error| Rejection::new("rejected", e.to_string());
        match name {
            "org.people" => {
                let mut stmt = db.prepare("SELECT attrs, state FROM principal WHERE kind IN ('person', 'agent') ORDER BY principal_id").map_err(sql)?;
                let rows: Vec<(String, String)> =
                    stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).map_err(sql)?.collect::<Result<_, _>>().map_err(sql)?;
                let people = rows.into_iter().filter_map(|(attrs, state)| {
                    let mut p: Value = serde_json::from_str(&attrs).ok()?;
                    p["state"] = json!(state);
                    Some(p)
                });
                Ok(Value::Array(people.collect()).to_string())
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
            "org.policy_published" => {
                db.execute("INSERT INTO policy_version VALUES (?, ?, ?)", params![p["version"].as_i64(), s("schema"), s("live")])
            }
            "org.person_added" => {
                db.execute("INSERT INTO principal VALUES (?, 'person', ?, NULL, 'active', ?)", params![s("id"), s("name"), e.payload])
            }
            "org.agent_added" => db.execute(
                "INSERT INTO principal VALUES (?, 'agent', ?, ?, 'active', ?)",
                params![s("id"), s("name"), s("owner"), e.payload],
            ),
            "org.access_granted" | "org.person_promoted" => db.execute(
                "UPDATE principal SET attrs=? WHERE principal_id=?", params![p["attrs"].to_string(),s("person")]),
            "org.agent_ended" => db
                .execute("UPDATE principal SET state = 'ended' WHERE principal_id = ?", [s("agent")])
                .and_then(|_| db.execute("UPDATE session SET ended_at = ? WHERE person_id = ? AND ended_at IS NULL", params![e.recorded_at, s("agent")])),
            "org.session_started" => db.execute(
                "INSERT INTO session VALUES (?, ?, ?, ?, ?, ?, NULL)",
                params![s("session"), s("person"), s("public_key"), s("place"), e.recorded_at, e.recorded_at + SESSION_LIFE],
            ),
            "org.person_ended" => db
                .execute("UPDATE principal SET state = 'ended' WHERE principal_id = ?", [s("person")])
                .and_then(|_| {
                    db.execute("UPDATE session SET ended_at = ? WHERE person_id = ? AND ended_at IS NULL", params![e.recorded_at, s("person")])
                }),
            other => return Err(format!("unknown event {other}")),
        };
        done.map(|_| ()).map_err(|e| e.to_string())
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
    pub sessions: BTreeMap<String, SessionKey>, // live ones only
    pub engine: Engine,
}

impl Directory {
    /// The person an agent acts for. None for anyone who isn't an agent.
    pub fn acts_for(&self, id: &str) -> Option<&str> {
        self.agents.get(id).map(|(a, _)| a.owner.as_str())
    }
    pub fn active(&self, person: &str) -> bool {
        self.people.iter().any(|(p, active)| *active && p.id == person)
    }
    /// None until `org` has been founded.
    pub fn read(db: &Db) -> Result<Option<Directory>> {
        let Ok((version, schema, live)) =
            db.query_row("SELECT version, schema, live FROM policy_version ORDER BY version DESC LIMIT 1", [], |r| {
                Ok((r.get(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))
            })
        else {
            return Ok(None);
        };
        let mut stmt = db.prepare("SELECT attrs, state = 'active' FROM principal WHERE kind = 'person'")?;
        let rows: Vec<(String, bool)> = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
        let mut people = Vec::new();
        for (attrs, active) in rows {
            people.push((serde_json::from_str::<Person>(&attrs).context("person")?, active));
        }
        let mut agents = BTreeMap::new();
        let mut stmt = db.prepare("SELECT attrs, state = 'active' FROM principal WHERE kind = 'agent'")?;
        for row in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?)))? {
            let (attrs, active) = row?;
            let a: Agent = serde_json::from_str(&attrs).context("agent")?;
            agents.insert(a.id.clone(), (a, active));
        }
        let mut stmt = db.prepare("SELECT session_id, person_id, public_key, verified_at, expires_at, place FROM session WHERE ended_at IS NULL")?;
        let sessions = stmt
            .query_map([], |r| {
                Ok((r.get(0)?, SessionKey { person: r.get(1)?, public_key: r.get(2)?, verified_at: r.get(3)?, expires_at: r.get(4)?, place: r.get(5)? }))
            })?
            .collect::<Result<_, _>>()?;
        let mut entities = vec![json!({ "uid": stack_policy::principal(SETUP), "attrs": {}, "parents": [] })];
        for (p, _) in &people {
            let team = json!({ "type": "Team", "id": p.team });
            if !entities.iter().any(|e| e["uid"] == team) {
                entities.push(json!({ "uid": team, "attrs": {}, "parents": [] }));
            }
            entities.push(json!({
                "uid": stack_policy::principal(&p.id),
                "attrs": { "cost_center": p.cost_center, "approval_limit": p.approval_limit },
                "parents": [team],
            }));
        }
        for (a, _) in agents.values() {
            let owner = json!({ "__entity": stack_policy::principal(&a.owner) });
            entities.push(json!({ "uid": stack_policy::principal(&a.id), "attrs": { "owner": owner, "per_second": a.per_second, "assists": a.assists }, "parents": [] }));
        }
        let engine = Engine::load(version, &schema, &live, Value::Array(entities))?;
        Ok(Some(Directory { people, agents, sessions, engine }))
    }
}
