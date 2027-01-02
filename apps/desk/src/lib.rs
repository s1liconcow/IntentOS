//! `desk`: thin apps, their records, project budgets, chat and artifacts, as a sandboxed component.
//!
//! A thin app is a manifest that a person or an agent wrote. This component reads it as data: it
//! checks records against it and follows the steps it declares. Who may do what stays with `policy`.

mod manifest;
mod jobs;
mod prompts;
mod forge;
mod workflow;
mod outside;
mod mail;
mod procedures;

wit_bindgen::generate!({ path: "../../wit", world: "app" });

use manifest::Manifest;
use serde_json::{Value as Json, json};
use stack::app::types::Value;
use stack::app::{tables, view};

struct Desk;
export!(Desk);

fn text(s: impl Into<String>) -> Value {
    Value::Text(s.into())
}
fn no(code: &str, message: impl Into<String>) -> Rejection {
    Rejection { code: code.into(), message: message.into() }
}
fn broken(e: impl ToString) -> Rejection {
    no("rejected", e.to_string())
}
fn json_of(v: &Value) -> Json {
    match v {
        Value::Integer(n) => json!(n),
        Value::Text(t) => json!(t),
        _ => Json::Null,
    }
}
/// Rows as JSON objects, with `names` for the columns.
fn rows(sql: &str, params: &[Value], names: &str) -> Result<Vec<Json>, Rejection> {
    let found = view::query(sql, params).map_err(broken)?;
    Ok(found.iter().map(|r| names.split(' ').map(String::from).zip(r.iter().map(json_of)).collect()).collect())
}
fn str_of<'a>(v: &'a Json, key: &str) -> Result<&'a str, Rejection> {
    v[key].as_str().ok_or_else(|| no("invalid", format!("{key} is missing")))
}

const APP: &str = "id owner drafted_by draft_version draft live_version live published_by";
const APPS: &str = "SELECT app_id, owner, drafted_by, draft_version, draft, live_version, live, published_by FROM app";
const RECORD: &str = "id app kind title owner cost_center amount stage fields approved_by made_by revision listing";
const RECORDS: &str = "SELECT record_id, app_id, kind, title, owner, cost_center, amount, stage, fields, approved_by, made_by, revision, (SELECT public_id FROM listing WHERE listing.record_id=record.record_id) FROM record";
const WORK: &str = "id engine version input output findings app kind";
const WORKS: &str = "SELECT record_id, engine, version, input, output, findings, app_id, kind FROM work JOIN record USING (record_id)";
const CHANNEL: &str = "id name topic kind members address mail_mode";
const CHANNELS: &str = "SELECT channel_id, name, topic, kind, members, address, mail_mode FROM channel";
const CALENDARS: &str = "SELECT calendar_id, channel_id, name, owner FROM calendar";
const MEETINGS: &str = "SELECT meeting_id, calendar_id, organizer, title, starts_at, ends_at, room, version FROM meeting";
const MEETING: &str = "id calendar organizer title start end room version";
const PROJECT: &str = "id name cost_center app earns cap";
const PROJECTS: &str = "SELECT project_id, name, cost_center, app_id, earns, cap FROM project";
const BLOCK: &str = "id version content by for suggestion suggested_by position";
const BLOCKS: &str = "SELECT block_id, version, content, written_by, acting_for, suggestion, suggested_by, position FROM block WHERE artifact_id = ?";
/// The approver when a rule did it.
const POLICY: &str = "policy";

fn one(select: &str, key: &str, id: &str, names: &str, what: &str) -> Result<Json, Rejection> {
    rows(&format!("{select} WHERE {key} = ?"), &[text(id)], names)?.pop().ok_or_else(|| no("not_found", format!("there's no such {what}")))
}
fn app(id: &str) -> Result<Json, Rejection> {
    one(APPS, "app_id", id, APP, "app")
}
fn record(id: &str) -> Result<Json, Rejection> {
    one(RECORDS, "record_id", id, RECORD, "record")
}
fn live(id: &str) -> Result<Manifest, Rejection> {
    let a = app(id)?;
    Manifest::parse(a["live"].as_str().ok_or_else(|| no("rejected", "this app isn't published"))?).map_err(broken)
}

fn entity(kind: &str, id: &Json) -> Json {
    json!({ "__entity": { "type": kind, "id": id } })
}

/// What policy needs to know about an app, a channel or a project.
fn resource(row: &Json) -> Json {
    if row["draft"].is_string() {
        return json!({ "type": "App", "id": row["id"], "attrs": { "owner": entity("Person", &row["owner"]) } });
    }
    if let Some(m) = row["members"].as_str() {
        let m: Json = serde_json::from_str(m).unwrap_or_default();
        let list = |k: &str, kind: &str| Json::Array(m[k].as_array().into_iter().flatten().map(|id| entity(kind, id)).collect());
        return json!({ "type": "Channel", "id": row["id"], "attrs": { "open": row["kind"] == "open",
            "teams": list("teams", "Team"), "people": list("people", "Person"), "agents": list("agents", "Agent") } });
    }
    json!({ "type": "Project", "id": row["id"], "attrs": { "cost_center": row["cost_center"], "budget_left": left(row), "prices": row["prices"] } })
}
fn channel(id: &str) -> Result<Json, Rejection> {
    one(CHANNELS, "channel_id", id, CHANNEL, "channel")
}

/// What a project has left, in millionths of a dollar. Approvals and work both come out of it.
fn left(project: &Json) -> i64 {
    (project["cap"].as_i64().unwrap_or(0) - project["spent"].as_i64().unwrap_or(i64::MAX / 2)).max(0)
}
/// What one unit of each kind of work costs.
fn prices() -> Result<Json, Rejection> {
    Ok(Json::Object(rows("SELECT resource, micros FROM price", &[], "resource micros")?.into_iter().filter_map(|p| Some((p["resource"].as_str()?.to_string(), p["micros"].clone()))).collect()))
}
fn cost(prices: &Json, resource: &str, amount: i64) -> Result<i64, Rejection> {
    let price = prices[resource].as_i64().ok_or_else(|| no("invalid", format!("there's no price for {resource}")))?;
    price.checked_mul(amount).ok_or_else(|| no("invalid", "that's more than anyone could use"))
}

/// Projects, each with its one budget and where it went.
fn projects() -> Result<Vec<Json>, Rejection> {
    let mut list = rows(&format!("{PROJECTS} ORDER BY project_id"), &[], PROJECT)?;
    let prices = prices()?;
    for p in &mut list {
        (p["spent"], p["prices"]) = (json!(0), prices.clone());
    }
    for m in rows("SELECT project_id, resource, used, cost FROM meter", &[], "project resource used cost")? {
        if let (Some(p), Some(r)) = (list.iter_mut().find(|p| p["id"] == m["project"]), m["resource"].as_str()) {
            p["spent"] = json!(p["spent"].as_i64().unwrap_or(0) + m["cost"].as_i64().unwrap_or(0));
            p["meters"][r] = json!({ "used": m["used"], "cost": m["cost"] });
        }
    }
    Ok(list)
}
/// Who pays for a record: its app's own project, or else its cost center's general one.
fn payer<'a>(list: &'a [Json], record: &Json) -> Option<&'a Json> {
    list.iter().find(|p| p["app"] == record["app"]).or_else(|| {
        let general = format!("proj_{}", record["cost_center"].as_str().unwrap_or_default());
        list.iter().find(|p| p["id"] == general.as_str())
    })
}

/// Records as policy sees them, with what their project has left and what rules have approved for their owner.
fn judged(records: &mut [Json]) -> Result<(), Rejection> {
    let worked = rows("SELECT record_id, findings, worked_by FROM work", &[], "id findings by")?;
    let (list, totals) = (projects()?, rows("SELECT owner, sum(amount) FROM record WHERE approved_by = 'policy' GROUP BY owner", &[], "owner total")?);
    for r in records {
        let mut attrs = json!({ "app": r["app"], "kind": r["kind"], "owner": entity("Person", &r["owner"]), "cost_center": r["cost_center"], "amount": r["amount"] });
        if let Some(w) = worked.iter().find(|w| w["id"] == r["id"]) {
            attrs["findings"] = w["findings"].clone();
            attrs["worked_by"] = entity("Person", &w["by"]);
        }
        if let Some(p) = payer(&list, r).filter(|_| r["amount"] != 0) {
            let spends = p["earns"] == 0;
            attrs["spends"] = json!(spends);
            if spends {
                attrs["budget_left"] = json!(left(p) / CENT);
                attrs["auto_total"] = totals.iter().find(|t| t["owner"] == r["owner"]).map_or(json!(0), |t| t["total"].clone());
                r["project"] = p["id"].clone();
            }
        }
        r["resource"] = json!({ "type": "Record", "id": r["id"], "attrs": attrs });
    }
    Ok(())
}
fn described(mut list: Vec<Json>) -> Json {
    for row in &mut list {
        row["resource"] = resource(row);
    }
    json!(list)
}
/// Rows that belong to a channel, judged as the channel.
fn in_channels(mut list: Vec<Json>) -> Result<Vec<Json>, Rejection> {
    let known: Vec<(Json, Json)> = rows(CHANNELS, &[], CHANNEL)?.iter().map(|c| (c["id"].clone(), resource(c))).collect();
    for row in &mut list {
        row["resource"] = known.iter().find(|(id, _)| *id == row["channel"]).map(|(_, r)| r.clone()).unwrap_or_default();
    }
    Ok(list)
}

/// Runs a record's engine on a case. The engine is the only thing that writes an answer, and the answer
/// goes in the log, so a node that replays it later doesn't have to work it out again.
fn worked_out(r: &Json, input: &Json, base: i64, note: &str) -> Result<Json, Rejection> {
    let m = live(str_of(r, "app")?)?;
    let kind = m.kind(str_of(r, "kind")?).map_err(broken)?;
    let engine = kind.engine.as_deref().ok_or_else(|| no("rejected", "there's nothing to work out here"))?;
    if !kind.signs_off(str_of(r, "stage")?) {
        return Err(no("rejected", "this has been signed off, so it can't change now"));
    }
    let before = rows("SELECT version, input, output FROM work WHERE record_id = ?", &[text(str_of(r, "id")?)], "version input output")?.pop();
    let version = before.as_ref().and_then(|b| b["version"].as_i64()).unwrap_or(0);
    if version != base {
        return Err(no("rejected", "someone changed this while you were working on it"));
    }
    let kept = |k: &str| before.as_ref().and_then(|b| serde_json::from_str::<Json>(b[k].as_str()?).ok());
    if let Some(old) = kept("input") {
        stack_engines::same_evidence(engine, &old, input).map_err(|e| no("rejected", e))?;
    }
    let last = kept("output").unwrap_or(Json::Null);
    let done = stack_engines::run(engine, input, &last).map_err(|e| no("rejected", e))?;
    let mut p = json!({ "id": r["id"], "engine": engine, "version": version + 1, "input": input, "output": done.output, "findings": done.findings, "said": done.said, "note": note });
    if let (Some(n), Some(field)) = (done.amount, &kind.amount) {
        let mut fields: Json = serde_json::from_str(str_of(r, "fields")?).map_err(broken)?;
        fields[field] = json!(n);
        p["amount"] = json!(n);
        p["fields"] = fields;
    }
    Ok(p)
}

/// Records count cents, and budgets count millionths of a dollar, because a token costs a few of them.
const CENT: i64 = 10_000;
const RESOURCES: [&str; 5] = ["approved", "tokens", "memory", "compute", "storage"];
fn word(s: &str) -> Result<&str, Rejection> {
    let fine = (1..=40).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit());
    fine.then_some(s).ok_or_else(|| no("invalid", "a block's ID is lowercase letters and digits"))
}

fn event(kind: &str, object: &str, payload: Json) -> NewEvent {
    NewEvent { kind:kind.into(),object:object.into(),effective_at:None,payload:payload.to_string() }
}
fn new_id(cmd: &Command, kind: &str) -> String {
    format!("{kind}_{}", cmd.id.trim_start_matches("cmd_"))
}

impl Guest for Desk {
    fn describe(object: String) -> Result<String, Rejection> {
        let id = object.as_str();
        // Messages, artifacts and calendars use the channel's membership.
        let within = |sql: &str, what: &str| -> Result<Json, Rejection> {
            let found = rows(sql, &[text(id)], "id")?.pop().ok_or_else(|| no("not_found", format!("there's no such {what}")))?;
            channel(str_of(&found, "id")?)
        };
        let row = match id.split('_').next().unwrap_or_default() {
            "mailbox" => return Ok(mail::route(id.strip_prefix("mailbox_").unwrap_or_default())?.to_string()),
            "agent" => return Ok(json!({"type":"Agent","id":id}).to_string()),
            "link" => return Ok(outside::resource(id)?.to_string()),
            "ask" => return Ok(prompts::resource(id)?.to_string()),
            "job" => return Ok(jobs::resource(id)?.to_string()),
            "git" => return Ok(forge::resource(id)?.to_string()),
            "app" => app(id)?,
            "chan" => channel(id)?,
            "proj" => projects()?.into_iter().find(|p| p["id"] == id).ok_or_else(|| no("not_found", "there's no such project"))?,
            "msg" => within("SELECT channel_id FROM message WHERE message_id = ?", "message")?,
            "art" => within("SELECT channel_id FROM artifact WHERE artifact_id = ?", "artifact")?,
            "cal" => within("SELECT channel_id FROM calendar WHERE calendar_id = ?", "calendar")?,
            _ => {
                let mut r = [record(id)?];
                judged(&mut r)?;
                return Ok(r[0]["resource"].to_string());
            }
        };
        Ok(resource(&row).to_string())
    }

    fn decide(cmd: Command) -> Result<Vec<NewEvent>, Rejection> {
        let mut body: Json = serde_json::from_str(&cmd.body).map_err(broken)?;
        let claim = jobs::claim(&cmd, &mut body)?;
        let mut events = Self::dispatch(&cmd, body)?;
        if let Some(first) = events.first() && let Some(invite) = prompts::invite(&cmd,first)? {
            events.push(invite);
        }
        if let Some(mut receipt) = claim {
            let mut p: Json = serde_json::from_str(&receipt.payload).map_err(broken)?;
            p["result"] = json!(events[0].object);
            receipt.payload = p.to_string();
            events.push(receipt);
        }
        Ok(events)
    }

    fn apply(ev: Event) -> Result<(), String> {
        let p: Json = serde_json::from_str(&ev.payload).map_err(|e| e.to_string())?;
        let s = |k: &str| p[k].as_str().map_or(Value::Null, text);
        let n = |k: &str| p[k].as_i64().map_or(Value::Null, Value::Integer);
        if matches!(ev.kind.as_str(),"desk.record_moved" | "desk.record_approved" | "desk.record_auto_approved") {
            tables::execute("DELETE FROM listing WHERE record_id=?",&[s("id")])?;
        }
        match ev.kind.as_str() {
            k if k.starts_with("desk.exchange_") => return outside::apply(&ev,&p),
            k if k.starts_with("desk.prompt_") => return prompts::apply(&ev,&p),
            k if k.starts_with("desk.job_") => return jobs::apply(&ev,&p),
            k if k.starts_with("desk.git_") => return forge::apply(&ev,&p),
            "desk.record_edited" | "desk.record_released" => return workflow::apply(&p),
            "desk.app_imported" => {
                let (m, live) = (text(p["manifest"].to_string()), p["published_by"].is_string());
                let v = [s("app"), s("owner"), s("drafted_by"), n("version"), m.clone(), if live { n("version") } else { Value::Null }, if live { m } else { Value::Null }, s("published_by")];
                tables::execute("INSERT INTO app VALUES (?, ?, ?, ?, ?, ?, ?, ?)", &v)?;
            }
            "desk.app_drafted" => {
                let v = [s("app"), s("owner"), text(p["by"].as_str().unwrap_or(&ev.actor)), n("version"), text(p["manifest"].to_string())];
                tables::execute(
                    "INSERT INTO app VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL)
                     ON CONFLICT (app_id) DO UPDATE SET drafted_by = excluded.drafted_by, draft_version = excluded.draft_version, draft = excluded.draft",
                    &v,
                )?;
            }
            "desk.app_published" => {
                tables::execute("UPDATE app SET live = draft, live_version = draft_version, published_by = ? WHERE app_id = ?", &[text(&ev.actor), s("app")])?;
            }
            "desk.record_created" | "desk.record_imported" => {
                let v = [s("id"), s("app"), s("kind"), s("title"), s("owner"), s("cost_center"), n("amount"), s("stage"), text(p["fields"].to_string()), s("approved_by"),
                    if p["by"].is_string() { s("by") } else { text(&ev.actor) }];
                tables::execute("INSERT INTO record VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)", &v)?;
            }
            "desk.record_moved" => {
                tables::execute("UPDATE record SET stage = ? WHERE record_id = ?", &[s("to"), s("id")])?;
            }
            "desk.record_approved" | "desk.record_auto_approved" => {
                let by = if ev.kind == "desk.record_approved" { ev.actor.as_str() } else { POLICY };
                tables::execute("UPDATE record SET stage = ?, approved_by = ? WHERE record_id = ?", &[s("to"), text(by), s("id")])?;
                if p["project"].is_string() {
                    let sql = "UPDATE meter SET used = used + ?1, cost = cost + ?1 * ?3 WHERE project_id = ?2 AND resource = 'approved'";
                    tables::execute(sql, &[n("amount"), s("project"), Value::Integer(CENT)])?;
                }
            }
            "desk.work_run" => {
                let v = [s("id"), s("engine"), n("version"), text(p["input"].to_string()), text(p["output"].to_string()), n("findings"), s("by")];
                tables::execute(
                    "INSERT INTO work VALUES (?, ?, ?, ?, ?, ?, ?)
                     ON CONFLICT (record_id) DO UPDATE SET version = excluded.version, input = excluded.input, output = excluded.output,
                       findings = excluded.findings, worked_by = excluded.worked_by",
                    &v,
                )?;
                let v = [s("id"), n("version"), text(&ev.actor), s("for"), Value::Integer(ev.recorded_at), s("note"), s("said"), n("findings")];
                tables::execute("INSERT INTO step VALUES (?, ?, ?, ?, ?, ?, ?, ?)", &v)?;
                if p["amount"].is_i64() {
                    tables::execute("UPDATE record SET amount = ?, fields = ? WHERE record_id = ?", &[n("amount"), text(p["fields"].to_string()), s("id")])?;
                }
            }
            "desk.project_imported" => {
                let v = [s("id"), s("name"), s("cost_center"), s("app"), n("earns"), n("cap")];
                tables::execute("INSERT INTO project VALUES (?, ?, ?, ?, ?, ?)", &v)?;
                for r in RESOURCES {
                    let m = |k: &str| Value::Integer(p["meters"][r][k].as_i64().unwrap_or(0));
                    tables::execute("INSERT INTO meter VALUES (?, ?, ?, ?)", &[s("id"), text(r), m("used"), m("cost")])?;
                }
            }
            "desk.resource_used" => {
                let sql = "UPDATE meter SET used = used + ?, cost = cost + ? WHERE project_id = ? AND resource = ?";
                tables::execute(sql, &[n("amount"), n("cost"), s("project"), s("resource")])?;
            }
            "desk.price_set" => {
                tables::execute("INSERT INTO price VALUES (?1, ?2) ON CONFLICT (resource) DO UPDATE SET micros = excluded.micros", &[s("resource"), n("micros")])?;
            }
            "desk.cap_set" => {
                tables::execute("UPDATE project SET cap = ? WHERE project_id = ?", &[n("amount"), s("project")])?;
            }
            "desk.calendar_added" => {
                tables::execute("INSERT INTO calendar VALUES (?, ?, ?, ?)", &[s("id"), s("channel"), s("name"), s("owner")])?;
            }
            "desk.calendar_removed" => {
                tables::execute("DELETE FROM calendar WHERE calendar_id = ?", &[s("calendar")])?;
            }
            "desk.meeting_saved" => {
                tables::execute("INSERT INTO meeting VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(meeting_id) DO UPDATE SET
                    title = excluded.title, starts_at = excluded.starts_at, ends_at = excluded.ends_at, room = excluded.room, version = excluded.version",
                    &[s("id"), s("calendar"), s("organizer"), s("title"), n("start"), n("end"), s("room"), n("version")])?;
            }
            "desk.meeting_cancelled" => {
                tables::execute("DELETE FROM meeting WHERE meeting_id = ?", &[s("meeting")])?;
            }
            "desk.channel_opened" => {
                let v = [s("id"), s("name"), s("topic"), s("kind"), text(p["members"].to_string()), s("address"),
                    text(p["mail_mode"].as_str().unwrap_or("off"))];
                tables::execute("INSERT INTO channel VALUES (?, ?, ?, ?, ?, ?, ?)", &v)?;
            }
            "desk.channel_mail_changed" => {
                tables::execute("UPDATE channel SET mail_mode=? WHERE channel_id=?", &[s("mode"), text(&ev.object)])?;
            }
            "desk.message_posted" | "desk.message_imported" => {
                let (author, at) = if ev.kind == "desk.message_posted" { (text(&ev.actor), Value::Integer(ev.recorded_at)) } else { (s("author"), n("at")) };
                let mail = |k: &str| p["mail"][k].as_str().map_or(Value::Null, text);
                let author = if p["mail"]["direction"] == "in" { mail("endpoint") } else { author };
                let v = [Value::Integer(ev.ordinal as i64), s("id"), s("channel"), s("thread"), author, s("for"), at, s("text"), s("about"), mail("link"), mail("direction")];
                tables::execute("INSERT INTO message VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", &v)?;
            }
            "desk.artifact_made" => {
                let v = [s("id"), s("kind"), s("title"), s("channel"), s("owner"), s("by")];
                tables::execute("INSERT INTO artifact VALUES (?, ?, ?, ?, ?, ?)", &v)?;
                for (i, b) in p["blocks"].as_array().into_iter().flatten().enumerate() {
                    let t = |k: &str| b[k].as_str().map_or(Value::Null, text);
                    let kept = b["content"].is_string();
                    let v = [s("id"), t("id"), Value::Integer(i as i64 + 1), Value::Integer(kept as i64), if kept { t("content") } else { text("") },
                        t("by"), t("for"), t("suggestion"), t("suggested_by")];
                    tables::execute("INSERT INTO block VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", &v)?;
                }
            }
            kind @ ("desk.block_edited" | "desk.block_suggested") => {
                let edited = kind == "desk.block_edited";
                let found = view::query("SELECT position FROM block WHERE artifact_id = ? AND block_id = ?", &[s("artifact"), s("block")])?;
                if found.is_empty() {
                    // Goes after the block it names, or at the end. One that names nothing goes first.
                    let sql = match p["after"].as_str() {
                        None => "SELECT coalesce(max(position), 0) FROM block WHERE artifact_id = ? AND ?2 IS NOT NULL",
                        Some("") => "SELECT 0 FROM artifact WHERE artifact_id = ? AND ?2 IS NOT NULL",
                        Some(_) => "SELECT coalesce(max(CASE WHEN block_id = ?2 THEN position END), max(position), 0) FROM block WHERE artifact_id = ?1",
                    };
                    let after = text(p["after"].as_str().unwrap_or_default());
                    let Some(Value::Integer(at)) = view::query(sql, &[s("artifact"), after])?.first().and_then(|r| r.first()).cloned() else { return Err("no position".into()) };
                    tables::execute("UPDATE block SET position = position + 1 WHERE artifact_id = ? AND position > ?", &[s("artifact"), Value::Integer(at)])?;
                    let (now, later, by) = if edited { (s("content"), Value::Null, Value::Null) } else { (text(""), s("content"), text(&ev.actor)) };
                    let v = [s("artifact"), s("block"), Value::Integer(at + 1), Value::Integer(edited as i64), now, text(&ev.actor), s("for"), later, by];
                    tables::execute("INSERT INTO block VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", &v)?;
                } else if !edited {
                    tables::execute("UPDATE block SET suggestion = ?, suggested_by = ? WHERE artifact_id = ? AND block_id = ?", &[s("content"), text(&ev.actor), s("artifact"), s("block")])?;
                } else if p["content"] == "" {
                    tables::execute("DELETE FROM block WHERE artifact_id = ? AND block_id = ?", &[s("artifact"), s("block")])?;
                } else {
                    let v = [s("content"), text(&ev.actor), s("for"), s("artifact"), s("block")];
                    tables::execute("UPDATE block SET content = ?, version = version + 1, written_by = ?, acting_for = ? WHERE artifact_id = ? AND block_id = ?", &v)?;
                }
            }
            "desk.block_settled" => {
                let at = [s("artifact"), s("block")];
                if p["accept"] == true {
                    tables::execute("DELETE FROM block WHERE artifact_id = ? AND block_id = ? AND suggestion = ''", &at)?;
                    tables::execute(
                        "UPDATE block SET content = suggestion, version = version + 1, written_by = suggested_by, acting_for = NULL, suggestion = NULL, suggested_by = NULL
                          WHERE artifact_id = ? AND block_id = ?", &at)?;
                } else {
                    tables::execute("DELETE FROM block WHERE artifact_id = ? AND block_id = ? AND version = 0", &at)?;
                    tables::execute("UPDATE block SET suggestion = NULL, suggested_by = NULL WHERE artifact_id = ? AND block_id = ?", &at)?;
                }
            }
            other => return Err(format!("unknown event {other}")),
        }
        Ok(())
    }

    fn forget(_: Vec<u64>) -> Result<(), String> {
        Err("erasure isn't part of this slice".into())
    }

    fn answer(name: String, _args: String) -> Result<String, Rejection> {
        let out = match name.as_str() {
            "desk.prompts" => prompts::list()?,
            "desk.exchanges" => outside::list()?,
            "desk.routes" => mail::routes()?,
            "desk.jobs" => jobs::list()?,
            "desk.forge" => forge::list()?,
            "desk.board" => workflow::board()?,
            "desk.apps" => described(rows(&format!("{APPS} ORDER BY app_id"), &[], APP)?),
            "desk.records" => {
                let mut list = rows(&format!("{RECORDS} ORDER BY record_id LIMIT 1000"), &[], RECORD)?;
                judged(&mut list)?;
                json!(list)
            }
            "desk.cases" => {
                let mut list = rows(&format!("{WORKS} ORDER BY record_id LIMIT 60"), &[], WORK)?;
                let mut recs = rows(RECORDS, &[], RECORD)?;
                recs.retain(|r| list.iter().any(|w| w["id"] == r["id"]));
                judged(&mut recs)?;
                for w in &mut list {
                    w["resource"] = recs.iter().find(|r| r["id"] == w["id"]).map(|r| r["resource"].clone()).unwrap_or_default();
                    let sql = "SELECT n, actor, acting_for, done_at, note, said, findings FROM step WHERE record_id = ? ORDER BY n DESC LIMIT 24";
                    w["steps"] = json!(rows(sql, &[text(str_of(w, "id")?)], "n actor for at note said findings")?);
                }
                json!(list)
            }
            "desk.projects" => described(projects()?),
            "desk.channels" => described(rows(&format!("{CHANNELS} ORDER BY channel_id"), &[], CHANNEL)?),
            "desk.calendars" => {
                let mut list = in_channels(rows(&format!("{CALENDARS} ORDER BY name, calendar_id"), &[], "id channel name owner")?)?;
                for cal in &mut list {
                    cal["meetings"] = json!(rows(&format!("{MEETINGS} WHERE calendar_id = ? ORDER BY starts_at, meeting_id"),
                        &[text(str_of(cal, "id")?)], MEETING)?);
                }
                json!(list)
            }
            "desk.chat" => mail::chat()?,
            "desk.artifacts" => {
                let sql = "SELECT artifact_id, kind, title, channel_id, owner, made_by FROM artifact ORDER BY title";
                let mut list = in_channels(rows(sql, &[], "id kind title channel owner made_by")?)?;
                for a in &mut list {
                    a["blocks"] = json!(rows(&format!("{BLOCKS} ORDER BY position"), &[text(str_of(a, "id")?)], BLOCK)?);
                }
                json!(list)
            }
            _ => return Err(no("not_found", "no such query")),
        };
        Ok(out.to_string())
    }
}

impl Desk {
    fn dispatch(cmd: &Command, body: Json) -> Result<Vec<NewEvent>, Rejection> {
        let person = cmd.on_behalf_of.as_deref().unwrap_or(&cmd.actor);
        let new_id = |kind: &str| new_id(cmd,kind);
        match cmd.name.as_str() {
            "desk.exchange" => outside::send(cmd,&body,person),
            "desk.receive_mail" => mail::receive(cmd,&body),
            "desk.authorize" => outside::authorize(&body),
            "desk.simulate" => outside::reply(cmd,&body),
            "desk.open_group" => mail::open_group(str_of(&body,"group")?),
            "desk.set_channel_mail" => mail::configure(&body),
            "desk.respond" => prompts::respond(&body),
            "desk.delegate" => jobs::sign(cmd,body),
            "desk.cancel_job" => jobs::cancel(&body),
            "desk.commit" => forge::commit(cmd,body,person),
            "desk.build" => forge::build(&body,person),
            "desk.review" => forge::review(&body),
            "desk.merge" => forge::merge(&body),
            "desk.edit" => workflow::edit(&body),
            "desk.release" => workflow::release(cmd,&body),
            "desk.import" => {
                if let Some(id) = body["sample_group"].as_str() {
                    if let Some(example) = body.get("example") {
                        let mut p = example.clone();
                        p["channel"] = json!("inbox");
                        p["mailbox"] = channel(&format!("chan_{id}"))?["address"].clone();
                        return outside::send(cmd,&p,str_of(&body,"owner")?);
                    }
                    return mail::open_group(id);
                }
                let mut events = Vec::new();
                for a in body["apps"].as_array().into_iter().flatten() {
                    let id = str_of(a, "app")?;
                    Manifest::parse(&a["manifest"].to_string()).map_err(|e| no("rejected", format!("{id}: {e}")))?;
                    events.push(event("desk.app_imported", id, a.clone()));
                }
                let kinds = [
                    ("projects", "desk.project_imported"), ("records", "desk.record_imported"), ("channels", "desk.channel_opened"),
                    ("calendars", "desk.calendar_added"), ("artifacts", "desk.artifact_made"), ("messages", "desk.message_imported"),
                ];
                for (resource, micros) in body["prices"].as_object().into_iter().flatten() {
                    events.push(event("desk.price_set", &format!("price_{resource}"), json!({ "resource": resource, "micros": micros })));
                }
                for (list, kind) in kinds {
                    for r in body[list].as_array().into_iter().flatten() {
                        let mut r = r.clone();
                        if list == "projects" {
                            // Work from before the import is charged at the prices it brings.
                            for kind in RESOURCES {
                                let used = r["used"][kind].as_i64().unwrap_or(0);
                                let cost = if kind == "approved" { used * CENT } else { cost(&body["prices"], kind, used)? };
                                r["meters"][kind] = json!({ "used": used, "cost": cost });
                            }
                        }
                        events.push(event(kind, str_of(&r, "id")?, r.clone()));
                    }
                }
                for meeting in body["meetings"].as_array().into_iter().flatten() {
                    events.push(event("desk.meeting_saved", str_of(meeting, "calendar")?, meeting.clone()));
                }
                for w in body["works"].as_array().into_iter().flatten() {
                    let (id, by) = (str_of(w, "id")?, str_of(w, "by")?);
                    let mut p = worked_out(&record(id)?, &w["input"], 0, "This is where it started")?;
                    p["by"] = json!(by);
                    events.push(event("desk.work_run", id, p));
                }
                Ok(events)
            }
            "desk.work" => {
                let id = str_of(&body, "record")?;
                let input: Json = serde_json::from_str(str_of(&body, "input")?).map_err(broken)?;
                let mut p = worked_out(&record(id)?, &input, body["base"].as_i64().unwrap_or(-1), str_of(&body, "note")?)?;
                p["by"] = json!(person);
                p["for"] = json!(cmd.on_behalf_of);
                Ok(vec![event("desk.work_run", id, p)])
            }
            "desk.draft_app" => {
                let id = str_of(&body, "app")?;
                if !rows("SELECT oid FROM revision WHERE app_id=? AND merged_by IS NOT NULL LIMIT 1", &[text(id)],"id")?.is_empty() {
                    return Err(broken("this app is managed in Forge. Propose a branch there"));
                }
                let named = id.strip_prefix("app_").is_some_and(|r| !r.is_empty() && r.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit()));
                if !named {
                    return Err(no("invalid", "an app's ID is app_ and then lowercase letters and digits"));
                }
                let m = Manifest::parse(str_of(&body, "manifest")?).map_err(broken)?;
                let version = match app(id) {
                    Ok(a) if a["owner"] != person => return Err(no("rejected", "that app was made for someone else")),
                    Ok(a) => a["draft_version"].as_i64().unwrap_or(0) + 1,
                    Err(_) => 1,
                };
                let manifest: Json = serde_json::from_str(str_of(&body, "manifest")?).map_err(broken)?;
                Ok(vec![event("desk.app_drafted", id, json!({ "app": id, "name": m.name, "version": version, "owner": person, "manifest": manifest }))])
            }
            "desk.publish_app" => {
                let id = str_of(&body, "app")?;
                let a = app(id)?;
                if a["draft_version"] != body["version"] {
                    return Err(no("rejected", "the draft has changed since you looked at it"));
                }
                if a["live_version"] == a["draft_version"] {
                    return Err(no("rejected", "this version is already published"));
                }
                let m = Manifest::parse(str_of(&a, "draft")?).map_err(broken)?;
                workflow::compatible(&a,&m)?;
                Ok(vec![event("desk.app_published", id, json!({ "app": id, "name": m.name, "version": body["version"] }))])
            }
            "desk.create" => {
                let id = str_of(&body, "app")?;
                let m = live(id)?;
                let kind = m.kind(str_of(&body, "kind")?).map_err(broken)?;
                let fields: Json = serde_json::from_str(str_of(&body, "fields")?).map_err(broken)?;
                let (title, amount) = kind.read(fields.as_object().ok_or_else(|| broken("fields must be an object"))?).map_err(broken)?;
                // Policy judged the amount in the command, so it has to be the one that's kept.
                if body["amount"] != amount {
                    return Err(no("rejected", "the amount doesn't match the record"));
                }
                workflow::validate(id,&kind.id,&fields,None)?;
                let rec = new_id("rec");
                let mut events = vec![event("desk.record_created", &rec, json!({
                    "id": rec, "app": id, "kind": kind.id, "title": title, "owner": person, "cost_center": body["cost_center"],
                    "amount": amount, "stage": kind.stages[0], "fields": fields }))];
                if let Some(link) = body["intake"].as_str() {
                    events.push(outside::import(link,person,id,&kind.id,&fields,&rec)?);
                }
                Ok(events)
            }
            name @ ("desk.move" | "desk.approve" | "desk.auto_approve") => {
                let id = str_of(&body, "record")?;
                let r = record(id)?;
                let (from, to) = (str_of(&r, "stage")?, str_of(&body, "stage")?);
                workflow::transition(&r, &body, to)?;
                let approving = name != "desk.move";
                let m = live(str_of(&r, "app")?)?;
                let kind = m.kind(str_of(&r, "kind")?).map_err(broken)?;
                kind.step(from, to, approving).map_err(broken)?;
                if approving && kind.engine.is_some() && view::query("SELECT 1 FROM work WHERE record_id = ?", &[text(id)]).map_err(broken)?.is_empty() {
                    return Err(no("rejected", "nobody has worked on this yet, so there's nothing to sign off"));
                }
                let mut p = json!({ "id": id, "app": r["app"], "title": r["title"], "from": from, "to": to });
                let what = match name {
                    "desk.approve" => "desk.record_approved",
                    "desk.auto_approve" => "desk.record_auto_approved",
                    _ => "desk.record_moved",
                };
                if approving {
                    // Approved spending comes out of the project's budget in the same transaction.
                    let list = projects()?;
                    if let Some(from) = payer(&list, &r).filter(|p| p["earns"] == 0 && r["amount"] != 0) {
                        p["project"] = from["id"].clone();
                        p["amount"] = r["amount"].clone();
                    }
                }
                Ok(vec![event(what, id, p)])
            }
            "desk.use" => {
                let (id, resource, amount) = (str_of(&body, "project")?, str_of(&body, "resource")?, body["amount"].as_i64().unwrap_or(0));
                // The cost goes in the event, so a later price doesn't change what this was charged.
                let cost = cost(&prices()?, resource, amount)?;
                Ok(vec![event("desk.resource_used", id, json!({ "project": id, "resource": resource, "amount": amount, "cost": cost }))])
            }
            "desk.set_cap" => {
                let id = str_of(&body, "project")?;
                Ok(vec![event("desk.cap_set", id, json!({ "project": id, "amount": body["amount"] }))])
            }
            "desk.open_dm" => {
                let other = str_of(&body, "person")?;
                if other == person || !other.starts_with("person_") {
                    return Err(no("invalid", "choose a colleague"));
                }
                let mut two = [person, other];
                two.sort();
                let id = format!("chan_dm{}_{}", &two[0][7..], &two[1][7..]);
                if channel(&id).is_ok() {
                    return Err(no("rejected", "you already have that conversation"));
                }
                let members = json!({ "teams": [], "people": two, "agents": [] });
                Ok(vec![event("desk.channel_opened", &id, json!({ "id": id, "name": "", "topic": "", "kind": "direct", "members": members }))])
            }
            "desk.add_calendar" => {
                let id = new_id("cal");
                let name = str_of(&body, "name")?.trim();
                if name.is_empty() { return Err(no("invalid", "enter a calendar name")); }
                let taken = rows("SELECT calendar_id FROM calendar WHERE channel_id = ? AND name = ?",
                    &[text(str_of(&body, "channel")?), text(name)], "id")?;
                if !taken.is_empty() { return Err(no("rejected", "that calendar already exists here")); }
                Ok(vec![event("desk.calendar_added", &id, json!({ "id": id, "name": name, "channel": body["channel"], "owner": person }))])
            }
            "desk.remove_calendar" => {
                let id = str_of(&body, "calendar")?;
                let cal = one(CALENDARS, "calendar_id", id, "id channel name owner", "calendar")?;
                if cal["owner"] != person { return Err(no("denied", "only the creator can remove this calendar")); }
                if !rows("SELECT meeting_id FROM meeting WHERE calendar_id = ? LIMIT 1", &[text(id)], "id")?.is_empty() {
                    return Err(no("rejected", "remove the calendar's events first"));
                }
                Ok(vec![event("desk.calendar_removed", id, body.clone())])
            }
            "desk.schedule" | "desk.cancel_meeting" => {
                let cal = str_of(&body, "calendar")?;
                let mut room = Json::Null;
                let id = if let Some(id) = body["meeting"].as_str() {
                    let prev = one(MEETINGS, "meeting_id", id, MEETING, "event")?;
                    if prev["calendar"] != cal { return Err(no("not_found", "no such event on this calendar")); }
                    if prev["organizer"] != person { return Err(no("denied", "only the organizer can change this event")); }
                    if prev["version"] != body["base"] { return Err(no("rejected", "the event changed, open it again")); }
                    room = prev["room"].clone();
                    id.to_owned()
                } else {
                    if body["base"] != 0 { return Err(no("invalid", "start a new event at version zero")); }
                    new_id("meet")
                };
                if cmd.name == "desk.cancel_meeting" {
                    return Ok(vec![event("desk.meeting_cancelled", cal, body.clone())]);
                }
                if body["end"].as_i64() <= body["start"].as_i64() { return Err(no("invalid", "the event must end after it starts")); }
                let title = str_of(&body, "title")?.trim();
                if title.is_empty() { return Err(no("invalid", "enter an event title")); }
                if body["video"] == 0 { room = Json::Null; }
                else if room.is_null() { room = json!(new_id("call")); }
                Ok(vec![event("desk.meeting_saved", cal, json!({
                    "id": id, "calendar": cal, "title": title, "organizer": person, "room": room,
                    "start": body["start"], "end": body["end"], "version": body["base"].as_i64().unwrap_or(0) + 1,
                }))])
            }
            "desk.start_call" => {
                let id = new_id("msg");
                Ok(vec![event("desk.message_posted", &id, json!({
                    "id": id, "channel": body["channel"], "text": "Started a group video call.", "about": new_id("call"),
                }))])
            }
            "desk.post" => {
                let id = new_id("msg");
                if body["about"].as_str().is_some_and(|id| id.starts_with("call_")) {
                    return Err(no("invalid", "use the group call command to post a call invitation"));
                }
                if let Some(root) = body["thread"].as_str() {
                    let found = rows("SELECT channel_id, thread_id FROM message WHERE message_id = ?", &[text(root)], "channel thread")?.pop();
                    let found = found.ok_or_else(|| no("not_found", "there's no such message to reply to"))?;
                    if found["channel"] != body["channel"] || !found["thread"].is_null() {
                        return Err(no("rejected", "reply to the first message of a thread, in its own channel"));
                    }
                }
                Ok(vec![event("desk.message_posted", &id, json!({ "id": id, "channel": body["channel"], "text": body["text"],
                    "thread": body["thread"], "about": body["about"], "for": cmd.on_behalf_of }))])
            }
            "desk.make_artifact" => {
                let blocks: Vec<String> = serde_json::from_str(str_of(&body, "blocks")?).map_err(broken)?;
                let kind = str_of(&body, "kind")?;
                if !["doc", "slides", "sheet", "dashboard"].contains(&kind) || blocks.len() > 200 {
                    return Err(no("invalid", "an artifact is a doc, slides, a sheet or a dashboard, with at most 200 blocks"));
                }
                let id = new_id("art");
                let blocks: Vec<Json> = blocks.iter().enumerate().map(|(i, t)| json!({ "id": format!("b{}", i + 1), "content": t, "by": cmd.actor, "for": cmd.on_behalf_of })).collect();
                Ok(vec![event("desk.artifact_made", &id, json!({ "id": id, "channel": body["channel"], "kind": kind, "title": body["title"],
                    "owner": person, "by": cmd.actor, "blocks": blocks }))])
            }
            name @ ("desk.edit_block" | "desk.suggest_block" | "desk.settle_block") => {
                let (id, block) = (str_of(&body, "artifact")?, word(str_of(&body, "block")?)?);
                let found = rows(&format!("{BLOCKS} AND block_id = ?"), &[text(id), text(block)], BLOCK)?.pop();
                let mut p = json!({ "artifact": id, "block": block, "for": cmd.on_behalf_of });
                if name == "desk.settle_block" {
                    let b = found.filter(|b| b["suggestion"].is_string()).ok_or_else(|| no("rejected", "that suggestion is gone"))?;
                    if b["suggestion"] != body["suggestion"] {
                        return Err(no("rejected", "the suggestion has changed since you looked at it"));
                    }
                    p["accept"] = json!(body["accept"] == 1);
                    p["by"] = b["suggested_by"].clone();
                    return Ok(vec![event("desk.block_settled", id, p)]);
                }
                match &found {
                    Some(b) if b["version"] != body["base"] => return Err(no("rejected", "someone changed this while you were writing")),
                    Some(b) if b["suggestion"].is_string() => return Err(no("rejected", "there's a suggestion here to accept or turn down first")),
                    None if body["base"] != 0 => return Err(no("rejected", "someone took this out while you were writing")),
                    None if body["content"].as_str().unwrap_or_default().is_empty() => return Err(no("invalid", "write something first")),
                    _ => {}
                }
                p["content"] = body["content"].clone();
                p["after"] = body["after"].clone();
                Ok(vec![event(if name == "desk.edit_block" { "desk.block_edited" } else { "desk.block_suggested" }, id, p)])
            }
            _ => Err(no("invalid", "no such command")),
        }
    }
}
