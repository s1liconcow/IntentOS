//! A request has its own access boundary. The recipient sees a snapshot of
//! the question, never the application, offer terms or full personnel file.
use super::*;

const SELECT: &str = "SELECT prompt_id,record_id,owner,reviewer,stage,field,brief,answer FROM prompt";
const FIELDS: &str = "id record owner reviewer stage field brief answer";

fn get(id: &str) -> Result<Json, Rejection> {
    one(SELECT, "prompt_id", id, FIELDS, "invitation")
}
fn describe(p: &Json) -> Json {
    json!({"type":"Prompt","id":p["id"],"attrs":{"owner":entity("Person",&p["owner"]),"reviewer":entity("Person",&p["reviewer"])}})
}
pub fn resource(id: &str) -> Result<Json, Rejection> {
    Ok(describe(&get(id)?))
}
pub fn list() -> Result<Json, Rejection> {
    let mut list = rows(
        &format!(
            "{SELECT} WHERE EXISTS
        (SELECT 1 FROM record WHERE record.record_id=prompt.record_id AND record.stage=prompt.stage)"
        ),
        &[],
        FIELDS,
    )?;
    for p in &mut list {
        p["resource"] = describe(p);
    }
    Ok(Json::Array(list))
}

pub fn invite(cmd: &Command, first: &NewEvent) -> Result<Option<NewEvent>, Rejection> {
    if !matches!(first.kind.as_str(), "desk.record_created" | "desk.record_moved" | "desk.record_approved") {
        return Ok(None);
    }
    let p: Json = serde_json::from_str(&first.payload).map_err(broken)?;
    if p["app"] != "app_hr" {
        return Ok(None);
    }
    let (row, stage, fields) = if first.kind == "desk.record_created" {
        (p.clone(), str_of(&p, "stage")?, p["fields"].clone())
    } else {
        let r = record(&first.object)?;
        let f = serde_json::from_str(str_of(&r, "fields")?).map_err(broken)?;
        (r, str_of(&p, "to")?, f)
    };
    let (recipient, field, keys): (&str, &str, &[&str]) = match (str_of(&row, "kind")?, stage) {
        ("candidate", "Interview") => ("interviewer", "feedback", &["name", "skills", "interview", "time"]),
        ("performance", "Goals") => ("subject", "reflection", &["employee", "goals", "due"]),
        ("performance", "Manager review") => ("manager", "feedback", &["employee", "goals", "reflection", "due"]),
        ("performance", "Shared") => ("subject", "acknowledgement", &["employee", "goals", "feedback", "rating", "next"]),
        _ => return Ok(None),
    };
    if !fields[recipient].is_string() || fields[field].is_string() {
        return Ok(None);
    }
    let mut brief = json!({});
    for key in keys {
        brief[key] = fields[key].clone();
    }
    Ok(Some(event(
        "desk.prompt_sent",
        &new_id(cmd, "ask"),
        json!({
            "record":first.object,"owner":row["owner"],"reviewer":fields[recipient],"stage":stage,"field":field,"brief":brief
        }),
    )))
}

pub fn respond(p: &Json) -> Result<Vec<NewEvent>, Rejection> {
    let id = str_of(p, "prompt")?;
    let q = get(id)?;
    let rid = str_of(&q, "record")?;
    let r = record(rid)?;
    let mut f: Json = serde_json::from_str(str_of(&r, "fields")?).map_err(broken)?;
    let field = str_of(&q, "field")?;
    if q["answer"].is_string() || q["stage"] != r["stage"] || f[field].is_string() {
        return Err(broken("this invitation has ended"));
    }
    let mut events = vec![event("desk.prompt_answered", id, p.clone())];
    if field != "acknowledgement" {
        f[field] = p["answer"].clone();
        live("app_hr")?
            .kind(str_of(&r, "kind")?)
            .and_then(|k| k.read(f.as_object().ok_or("invalid fields")?))
            .map_err(broken)?;
        events.push(event("desk.record_edited", rid, json!({"id":rid,"title":r["title"],"fields":f,"prompt":id})));
    }
    Ok(events)
}

pub fn apply(ev: &Event, p: &Json) -> Result<(), String> {
    let s = |k: &str| text(p[k].as_str().unwrap_or_default());
    match ev.kind.as_str() {
        "desk.prompt_sent" => {
            tables::execute(
                "INSERT INTO prompt VALUES (?,?,?,?,?,?,?,NULL)",
                &[
                    text(&ev.object),
                    s("record"),
                    s("owner"),
                    s("reviewer"),
                    s("stage"),
                    s("field"),
                    text(p["brief"].to_string()),
                ],
            )?;
        }
        "desk.prompt_answered" => {
            tables::execute("UPDATE prompt SET answer=? WHERE prompt_id=?", &[s("answer"), text(&ev.object)])?;
        }
        _ => return Err("unknown invitation event".into()),
    }
    Ok(())
}
