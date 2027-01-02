//! Cross-record invariants and the only two data projections suitable for
//! public distribution. These checks apply to raw commands as well as the UI.
use super::*;

fn fields(row: &Json) -> Result<Json, Rejection> {
    serde_json::from_str(str_of(row, "fields")?).map_err(broken)
}

fn current(row: &Json, p: &Json) -> Result<(), Rejection> {
    if p["revision"].as_str().unwrap_or("1") != row["revision"].to_string() {
        return Err(broken("the record changed. Check its new values before continuing"));
    }
    Ok(())
}

pub fn validate(app: &str, kind: &str, f: &Json, prior: Option<&Json>) -> Result<(), Rejection> {
    let except = prior.and_then(|r| r["id"].as_str()).unwrap_or("");
    match (app, kind) {
        ("app_hr", "leave") if str_of(f, "from")? > str_of(f, "to")? => return Err(broken("leave ends before it starts")),
        ("app_hr", "candidate") => {
            let role = str_of(f, "role")?;
            let email = str_of(f, "email")?;
            if email.trim() != email || !email.contains('@') || email.contains(char::is_whitespace) {
                return Err(broken("check the email address"));
            }
            let opening = record(role)?;
            if opening["app"] != "app_hr"
                || opening["kind"] != "role"
                || !matches!(str_of(&opening, "stage")?, "Open" | "Interviewing")
            {
                return Err(broken("choose a role accepting applications"));
            }
            if prior.is_none()
                && let Some(public) = f["listing"].as_str()
            {
                if rows(
                    "SELECT public_id FROM listing WHERE record_id=? AND public_id=?",
                    &[text(role), text(public)],
                    "id",
                )?
                .is_empty()
                {
                    return Err(broken("that listing has been withdrawn"));
                }
            }
            let duplicate = rows("SELECT record_id FROM record WHERE app_id='app_hr' AND kind='candidate'
                AND record_id<>? AND json_extract(fields,'$.role')=? AND lower(json_extract(fields,'$.email'))=lower(?) LIMIT 1",
                &[text(except),text(role),text(email)],"id")?;
            if !duplicate.is_empty() {
                return Err(broken("this email has already applied for this role"));
            }
        }
        ("app_hr", "employee") if f["candidate"].is_string() => {
            let candidate = str_of(f, "candidate")?;
            let hired = record(candidate)?;
            if hired["app"] != "app_hr"
                || hired["kind"] != "candidate"
                || hired["stage"] != "Hired"
                || hired["title"] != f["name"]
            {
                return Err(broken("choose an accepted offer with a matching name"));
            }
            if !rows(
                "SELECT record_id FROM record WHERE app_id='app_hr' AND kind='employee' AND record_id<>?
                AND json_extract(fields,'$.candidate')=?",
                &[text(except), text(candidate)],
                "id",
            )?
            .is_empty()
            {
                return Err(broken("this hire already has an onboarding plan"));
            }
        }
        ("app_rooms", "booking") => {
            let clash = rows(
                "SELECT record_id FROM record WHERE app_id='app_rooms' AND kind='booking' AND stage='Booked'
                AND record_id<>? AND json_extract(fields,'$.room')=? AND json_extract(fields,'$.on')=?
                AND json_extract(fields,'$.time')=? LIMIT 1",
                &[text(except), text(str_of(f, "room")?), text(str_of(f, "on")?), text(str_of(f, "time")?)],
                "id",
            )?;
            if !clash.is_empty() {
                return Err(broken("that room is already booked for this slot"));
            }
        }
        _ => {}
    }
    Ok(())
}

fn required(app: &str, kind: &str, stage: &str, f: &Json) -> Result<(), Rejection> {
    let keys: &[&str] = match (app, kind, stage) {
        ("app_hr", "role", "Open") => &["description", "criteria", "location"],
        ("app_hr", "candidate", "Screened") => &["screening"],
        ("app_hr", "candidate", "Interview") => &["screening", "interviewer", "interview", "time"],
        ("app_hr", "candidate", "Finalist" | "Offer" | "Hired") => {
            &["screening", "interviewer", "interview", "time", "feedback", "terms"]
        }
        ("app_hr", "candidate", "Rejected") => &["reason"],
        ("app_hr", "employee", "First week") => &["buddy", "equipment", "accounts"],
        ("app_hr", "employee", "Active") => &["buddy", "equipment", "accounts", "checkin"],
        ("app_hr", "employee", "Departed") => &["handover", "returned"],
        ("app_hr", "performance", "Manager review") => &["reflection"],
        ("app_hr", "performance", "Calibration" | "Approved" | "Shared") => &["reflection", "feedback", "rating", "next"],
        ("app_incidents", "incident", "Contained") => &["mitigation"],
        ("app_incidents", "incident", "Closed") => &["mitigation", "cause", "followup"],
        ("app_crm", "deal", "Handed over") => &["handoff", "success"],
        ("app_crm", "deal", "Lost") => &["reason"],
        ("app_kits", "kit", "Issued") => &["asset"],
        ("app_fleet", "issue", "In progress") => &["assignee"],
        ("app_fleet", "issue", "Fixed") => &["resolution", "commit"],
        ("app_fleet", "issue", "Closed") => &["resolution"],
        ("app_fleet", "task", "Blocked") => &["blocker"],
        _ => &[],
    };
    for key in keys {
        if !f[key].as_str().is_some_and(|v| !v.trim().is_empty()) {
            return Err(broken(format!("fill in {key} before moving to {stage}")));
        }
    }
    Ok(())
}

pub fn transition(r: &Json, p: &Json, to: &str) -> Result<(), Rejection> {
    current(r, p)?;
    let (a, k) = (str_of(r, "app")?, str_of(r, "kind")?);
    let f = fields(r)?;
    if a == "app_hr" && k == "candidate" && !matches!(to, "Rejected" | "Withdrawn") {
        validate(a, k, &f, Some(r))?;
    }
    if a == "app_hr" && k == "role" && to == "Hired" {
        let hires = rows(
            "SELECT record_id FROM record WHERE app_id='app_hr' AND kind='candidate' AND stage='Hired'
                AND json_extract(fields,'$.role')=? LIMIT 1",
            &[text(str_of(r, "id")?)], "id",
        )?;
        if hires.is_empty() { return Err(broken("record an accepted offer for this opening first")); }
    }
    if a == "app_fleet" && k == "issue" && to == "Fixed" {
        let commits = rows(
            "SELECT oid FROM revision WHERE app_id=? AND oid=? AND merged_by IS NOT NULL",
            &[text(str_of(&f, "repo")?), text(str_of(&f, "commit")?)],
            "oid",
        )?;
        if commits.is_empty() {
            return Err(broken("link a merged commit in this repository"));
        }
    }
    required(a, k, to, &f)
}

pub fn edit(p: &Json) -> Result<Vec<NewEvent>, Rejection> {
    let id = str_of(p, "record")?;
    let r = record(id)?;
    current(&r, p)?;
    let (a, k, stage) = (str_of(&r, "app")?, str_of(&r, "kind")?, str_of(&r, "stage")?);
    let m = live(a)?;
    let kind = m.kind(k).map_err(broken)?;
    if kind.engine.is_some() { return Err(broken("change this case through its calculation")); }
    if !kind.steps.iter().any(|s| s.from == stage) {
        return Err(broken("this record is final"));
    }
    let f = fields(p)?;
    let (title, amount) = kind.read(f.as_object().ok_or_else(|| broken("expected fields"))?).map_err(broken)?;
    let old = fields(&r)?;
    if a == "app_hr" {
        for q in rows("SELECT field,brief FROM prompt WHERE record_id=?", &[text(id)], "field brief")? {
            let brief: Json = serde_json::from_str(str_of(&q, "brief")?).map_err(broken)?;
            let field = str_of(&q, "field")?;
            if old[field] != f[field]
                || brief.as_object().into_iter().flat_map(|b| b.keys()).any(|k| old[k] != f[k])
                || ["subject", "interviewer", "manager"].iter().any(|k| old[k] != f[k])
            {
                return Err(broken("invitation details are locked. The named reviewer submits feedback in People"));
            }
        }
    }
    // Never reprice an existing request or let a later edit replace approved terms.
    if a == "app_fleet" && k == "issue" && stage == "Fixed" && (old["commit"] != f["commit"] || old["repo"] != f["repo"]) {
        return Err(broken("reopen the issue to change the linked revision"));
    }
    let mutable: &[&str] = match (a, k) {
        ("app_crm", "deal") => &["handoff", "success", "next"],
        ("app_kits", "kit") => &["asset", "tracking"],
        ("app_contracts", "contract") => &["notice", "outcome"],
        _ => &[],
    };
    if r["amount"] != amount
        || kind.fields.iter().any(|field| {
            let key = field.id.as_str();
            old[key] != f[key]
                && ((r["approved_by"].is_string() && !mutable.contains(&key))
                    || (a == "app_hr" && matches!(key, "candidate" | "listing" | "role")))
        })
    {
        return Err(broken("the amount, linked records and approved terms are locked"));
    }
    validate(a, k, &f, Some(&r))?;
    // Seed roles predate the publication workflow.
    if !(a == "app_hr" && k == "role" && stage == "Open") {
        required(a, k, stage, &f)?;
    }
    Ok(vec![event("desk.record_edited", id, json!({"id":id,"fields":f,"title":title}))])
}

// Never strand existing records or reinterpret an approval as a routine step.
pub fn compatible(a: &Json, next: &Manifest) -> Result<(), Rejection> {
    let Some(old) = a["live"].as_str() else { return Ok(()) };
    for k in Manifest::parse(old).map_err(broken)?.kinds {
        let n = next.kind(&k.id).map_err(broken)?;
        if k.engine != n.engine || k.amount != n.amount
            || k.title != n.title
            || k.stages[0] != n.stages[0]
            || k.stages.iter().any(|s| !n.stages.contains(s))
            || k.fields.iter().any(|f| {
                !n.fields.iter().any(|g| {
                    g.id == f.id
                        && g.r#type == f.r#type
                        && (!g.optional || f.optional)
                        && f.options.iter().all(|o| g.options.contains(o))
                })
            })
            || n.fields.iter().any(|f| !f.optional && !k.fields.iter().any(|g| g.id == f.id && !g.optional))
            || k.steps.iter().any(|s| !n.steps.iter().any(|t| t.from == s.from && t.to == s.to && t.approve == s.approve))
            || n.steps.iter().any(|s| k.stages.contains(&s.to) && !k.steps.iter().any(|t| t.from == s.from && t.to == s.to))
        {
            return Err(broken("keep existing fields, steps and approvals compatible. Add optional fields or new stages"));
        }
    }
    Ok(())
}

pub fn release(cmd: &Command, p: &Json) -> Result<Vec<NewEvent>, Rejection> {
    let id = str_of(p, "record")?;
    let r = record(id)?;
    current(&r, p)?;
    let mut data = json!({"id":id});
    if p["listed"] == 1 {
        let f = fields(&r)?;
        let (page, keys): (&str, &[&str]) = match (str_of(&r, "app")?, str_of(&r, "kind")?) {
            ("app_hr", "role")
                if r["approved_by"].is_string() && matches!(str_of(&r, "stage")?, "Open" | "Interviewing") =>
            {
                ("jobs", &["title", "team", "level", "location", "description", "criteria", "start"])
            }
            ("app_incidents", "incident") if f["public"].is_string() => ("status", &["service", "public"]),
            _ => return Err(broken("publish an approved open role or an incident with a public update")),
        };
        let mut projection = json!({"id":new_id(cmd,"pub"),"page":page,"stage":r["stage"]});
        for key in keys {
            projection[key] = f[key].clone();
        }
        data["projection"] = projection;
    }
    Ok(vec![event("desk.record_released", id, data)])
}

pub fn apply(p: &Json) -> Result<(), String> {
    let id = text(p["id"].as_str().ok_or("missing ID")?);
    if p["fields"].is_object() {
        tables::execute(
            "UPDATE record SET fields=?,title=?,revision=revision+1 WHERE record_id=?",
            &[text(p["fields"].to_string()), text(p["title"].as_str().ok_or("missing title")?), id.clone()],
        )?;
    } else {
        tables::execute("UPDATE record SET revision=revision+1 WHERE record_id=?", &[id.clone()])?;
    }
    tables::execute("DELETE FROM listing WHERE record_id=?", &[id.clone()])?;
    if let Some(public) = p["projection"]["id"].as_str() {
        tables::execute("INSERT INTO listing VALUES (?,?,?)", &[id, text(public), text(p["projection"].to_string())])?;
    }
    Ok(())
}

pub fn board() -> Result<Json, Rejection> {
    let list = rows("SELECT projection FROM listing ORDER BY public_id", &[], "data")?;
    list.iter()
        .map(|r| serde_json::from_str(str_of(r, "data")?).map_err(broken))
        .collect::<Result<Vec<Json>, _>>()
        .map(Json::Array)
}
