//! `wrap`: puts a program that knows nothing about the platform behind its ledger (spec section 5.10).
//!
//! A change is two events. The first says what is about to be sent to the program, and it's in object
//! storage before the program sees anything. The second says what came of it. If the machine dies in
//! between, the next owner records that the outcome isn't known, and never sends the request again.
//!
//! This is the bookkeeping. `noded` runs the program.

use rusqlite::{OptionalExtension, params};
use serde_json::{Map, Value, json};
use stack_cell::{Command, Db, Event, Logic, NewEvent, Rejection};
use stack_log::sha256;
use stack_runtime::{Manifest, Sends};
use std::collections::BTreeMap;
use std::sync::Arc;

pub const IMPORT: &str = "legacy.import";
pub const FINISH: &str = "legacy.finish";

#[derive(Clone)]
pub struct Wrapped {
    manifest: Arc<Manifest>,
    schema: String,
    projector: String,
}

fn broken(e: impl ToString) -> Rejection {
    Rejection::new("rejected", e.to_string())
}

/// Fills in a template: `$name` is a field of the command, and an item goes by the program's own ID.
fn fill(template: &BTreeMap<String, String>, body: &Value, kind: &str) -> BTreeMap<String, String> {
    let value = |t: &String| match t.strip_prefix('$') {
        None => t.clone(),
        Some(field) => {
            let v = body[field].as_str().unwrap_or_default();
            v.strip_prefix(kind).and_then(|v| v.strip_prefix('_')).unwrap_or(v).to_string()
        }
    };
    template.iter().map(|(k, t)| (k.clone(), value(t))).collect()
}

impl Wrapped {
    /// `manifest` must have a `wrap` section.
    pub fn new(manifest: Manifest, schema: &str) -> anyhow::Result<Wrapped> {
        anyhow::ensure!(manifest.wrap.is_some(), "the manifest doesn't say how to run the app");
        let projector = sha256(concat!(include_str!("lib.rs"), "\n").as_bytes()) + &sha256(schema.as_bytes());
        Ok(Wrapped { manifest: Arc::new(manifest), schema: schema.into(), projector: sha256(projector.as_bytes()) })
    }
    pub fn manifest(&self) -> Arc<Manifest> {
        self.manifest.clone()
    }
    fn item(&self) -> &stack_runtime::Item {
        &self.manifest.wrap.as_ref().expect("checked in new").item
    }
    pub fn sends(&self, command: &str) -> Option<&Sends> {
        self.manifest.commands.get(command)?.sends.as_ref()
    }
    /// The form that this command becomes.
    pub fn form(&self, cmd: &Command) -> Option<(String, BTreeMap<String, String>)> {
        self.sends(&cmd.name).map(|s| (s.path.clone(), fill(&s.form, &cmd.body, &self.item().kind)))
    }

    /// The item a page is about, given the program's ID for it or the start of one.
    pub fn find(&self, db: &Db, id: &str) -> Result<String, Rejection> {
        let missing = || Rejection::new("not_found", "there's no such item");
        if id.len() < 6 || !id.bytes().all(|b| b.is_ascii_alphanumeric()) {
            return Err(missing());
        }
        let sql = "SELECT item_id FROM item WHERE substr(item_id, 1, ?2) = ?1 LIMIT 2";
        let id = format!("{}_{id}", self.item().kind);
        let mut stmt = db.prepare_cached(sql).map_err(broken)?;
        let found: Vec<String> = stmt.query_map(params![id, id.len() as i64], |r| r.get(0)).and_then(Iterator::collect).map_err(broken)?;
        match found.as_slice() {
            [one] => Ok(one.clone()),
            _ => Err(missing()),
        }
    }
}

/// Which volume is the program's disk, once it has one.
pub fn volume(db: &Db) -> Option<String> {
    db.query_row("SELECT volume FROM disk", [], |r| r.get(0)).ok()
}
/// Requests whose outcome was never recorded.
pub fn unfinished(db: &Db) -> Vec<String> {
    let read = || -> rusqlite::Result<Vec<_>> {
        db.prepare("SELECT command_id FROM job WHERE state = 'sent'")?.query_map([], |r| r.get(0))?.collect()
    };
    read().unwrap_or_default()
}
/// What came of a request: its state, its item, and what the program answered.
pub fn outcome(db: &Db, command: &str) -> Option<Value> {
    let sql = "SELECT state, item_id, outcome FROM job WHERE command_id = ?";
    let row = db.query_row(sql, [command], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, Option<String>>(2)?)));
    let (state, item, outcome) = row.optional().ok()??;
    let mut v: Value = outcome.and_then(|o| serde_json::from_str(&o).ok()).unwrap_or_else(|| json!({}));
    v["state"] = json!(state);
    v["item"] = json!(item);
    Some(v)
}

impl Logic for Wrapped {
    fn schema(&self) -> &str {
        &self.schema
    }
    fn tables(&self) -> &[String] {
        &self.manifest.cells.tables
    }
    fn projector(&self) -> &str {
        &self.projector
    }
    fn label(&self, kind: &str) -> &str {
        self.manifest.objects.get(kind).map_or("internal", |o| &o.label)
    }

    fn describe(&mut self, db: &Db, object: &str) -> Result<String, Rejection> {
        let row = db.query_row("SELECT by_id, attrs FROM item WHERE item_id = ?", [object], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)));
        let (by, attrs) = row.optional().map_err(broken)?.ok_or_else(|| Rejection::new("not_found", "there's no such item"))?;
        let all: Value = serde_json::from_str(&attrs).map_err(broken)?;
        let item = self.item();
        let mut attrs: Map<String, Value> = item.attrs.iter().map(|a| (a.clone(), all[a].clone())).collect();
        attrs.insert(item.by.clone(), json!({ "__entity": stack_policy::principal(&by) }));
        Ok(json!({ "type": item.r#type, "id": object, "attrs": attrs }).to_string())
    }

    fn decide(&mut self, db: &Db, cmd: &Command) -> Result<Vec<NewEvent>, Rejection> {
        let event = |kind: &str, object: &str, payload: Value| NewEvent { kind: kind.into(), object: object.into(), effective_at: None, payload: payload.to_string() };
        let job = |id: &str| format!("job_{}", id.trim_start_matches("cmd_"));
        match cmd.name.as_str() {
            IMPORT => {
                if volume(db).is_some() {
                    return Err(broken("the app already has its disk"));
                }
                let mut events = vec![event("legacy.disk_imported", "disk_app", cmd.body["disk"].clone())];
                for i in cmd.body["items"].as_array().into_iter().flatten() {
                    events.push(event("legacy.item_imported", i["item"].as_str().ok_or_else(|| broken("an item has no ID"))?, i.clone()));
                }
                Ok(events)
            }
            FINISH => {
                let id = cmd.body["job"].as_str().unwrap_or_default();
                let sql = "SELECT item_id, name FROM job WHERE command_id = ? AND state = 'sent'";
                let row: Option<(Option<String>, String)> = db.query_row(sql, [id], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(broken)?;
                let (item, name) = row.ok_or_else(|| broken("that request isn't waiting for an outcome"))?;
                let made = cmd.body["item"].as_str().map(String::from);
                if item.is_some() && made.is_some() && item != made {
                    return Err(broken("the app answered about another item"));
                }
                let kind = match cmd.body["state"].as_str() {
                    Some("done") => "legacy.done",
                    Some("failed") => "legacy.failed",
                    Some("unknown") => "legacy.outcome_unknown",
                    _ => return Err(broken("no such outcome")),
                };
                let mut payload = cmd.body.clone();
                payload["command"] = json!(name);
                Ok(vec![event(kind, &item.or(made).unwrap_or_else(|| job(id)), payload)])
            }
            _ => {
                let spec = self.manifest.commands.get(&cmd.name).ok_or_else(|| broken("no such command"))?;
                let (path, form) = self.form(cmd).ok_or_else(|| broken("that command isn't sent to the app"))?;
                let item = spec.object.as_ref().and_then(|f| cmd.body[f].as_str());
                let keeps = fill(&spec.sends.as_ref().expect("it has a form").keeps, &cmd.body, &self.item().kind);
                let by = cmd.on_behalf_of.as_ref().unwrap_or(&cmd.actor);
                let payload = json!({ "command": cmd.name, "by": by, "item": item, "path": path, "form": form, "keeps": keeps });
                Ok(vec![event("legacy.sent", &item.map_or_else(|| job(&cmd.id), String::from), payload)])
            }
        }
    }

    fn answer(&mut self, db: &Db, name: &str, _: &str) -> Result<String, Rejection> {
        match name.rsplit('.').next() {
            Some("items") => {
                let mut stmt = db.prepare("SELECT item_id, by_id, made_by, attrs FROM item ORDER BY item_id").map_err(broken)?;
                let rows = stmt.query_map([], |r| {
                    let attrs: Value = serde_json::from_str(&r.get::<_, String>(3)?).unwrap_or_default();
                    Ok(json!({ "id": r.get::<_, String>(0)?, "by": r.get::<_, String>(1)?, "made_by": r.get::<_, String>(2)?, "attrs": attrs }))
                });
                let rows: Vec<Value> = rows.and_then(Iterator::collect).map_err(broken)?;
                Ok(Value::Array(rows).to_string())
            }
            Some("disk") => {
                let row = db.query_row("SELECT volume, bytes, sha256 FROM disk", [], |r| {
                    Ok(json!({ "volume": r.get::<_, String>(0)?, "bytes": r.get::<_, i64>(1)?, "sha256": r.get::<_, String>(2)? }))
                });
                Ok(row.optional().map_err(broken)?.unwrap_or(Value::Null).to_string())
            }
            _ => Err(Rejection::new("not_found", "no such query")),
        }
    }

    fn apply(&mut self, db: &Db, e: &Event) -> Result<(), String> {
        let p: Value = serde_json::from_str(&e.payload).map_err(|e| e.to_string())?;
        let s = |k: &str| p[k].as_str();
        let command = |id: &str| format!("cmd_{}", id.trim_start_matches("evt_").rsplit_once('_').map_or(id, |x| x.0));
        let run = || -> rusqlite::Result<usize> {
            match e.kind.as_str() {
                "legacy.disk_imported" => db.execute("INSERT INTO disk VALUES (1, ?, ?, ?)", params![s("volume"), p["bytes"].as_i64(), s("sha256")]),
                "legacy.item_imported" => db.execute("INSERT INTO item VALUES (?1, ?2, ?2, ?3)", params![s("item"), s("by"), p["attrs"].to_string()]),
                "legacy.sent" => {
                    let values = params![command(&e.id), s("command"), s("item"), e.actor, s("by"), p["keeps"].to_string()];
                    db.execute("INSERT INTO job VALUES (?, ?, ?, ?, ?, ?, 'sent', NULL)", values)
                }
                _ => {
                    let (state, job) = (s("state"), s("job"));
                    let out = json!({ "status": p["status"], "page": p["page"], "why": p["why"], "disk": p["disk"], "ms": p["ms"] }).to_string();
                    db.execute("UPDATE job SET state = ?, item_id = coalesce(item_id, ?), outcome = ? WHERE command_id = ?", params![state, s("item"), out, job])?;
                    if state != Some("done") {
                        return Ok(0);
                    }
                    let keeps: String = db.query_row("SELECT keeps FROM job WHERE command_id = ?", [job], |r| r.get(0))?;
                    let old: Option<String> = db.query_row("SELECT attrs FROM item WHERE item_id = ?", [s("item")], |r| r.get(0)).optional()?;
                    let parse = |t: &str| serde_json::from_str::<Map<String, Value>>(t).unwrap_or_default();
                    let mut attrs = old.as_deref().map(parse).unwrap_or_default();
                    attrs.extend(parse(&keeps));
                    db.execute(
                        "INSERT INTO item SELECT ?1, by_id, actor, ?2 FROM job WHERE command_id = ?3 ON CONFLICT DO UPDATE SET attrs = ?2",
                        params![s("item"), Value::Object(attrs).to_string(), job],
                    )
                }
            }
        };
        run().map(|_| ()).map_err(|e| e.to_string())
    }
}
