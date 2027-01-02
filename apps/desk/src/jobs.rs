//! A schedule authorizes an exact command, never a bearer credential. The worker
//! still signs the ordinary command, so Cedar sees its real target and charge.
use super::*;

const JOBS: &str =
    "SELECT job_id,owner,agent,intent,command,args,project,interval,remaining,due,expires,cancelled,last_result FROM job";
const FIELDS: &str = "id owner agent intent command args project interval remaining due expires cancelled last";

fn get(id: &str) -> Result<Json, Rejection> {
    one(JOBS, "job_id", id, FIELDS, "assignment")
}

fn describe(j: &Json) -> Json {
    json!({"type":"Job", "id":j["id"], "attrs":{
        "owner":entity("Person",&j["owner"]), "agent":entity("Agent",&j["agent"])}})
}

pub fn resource(id: &str) -> Result<Json, Rejection> {
    Ok(describe(&get(id)?))
}

pub fn list() -> Result<Json, Rejection> {
    let mut jobs = rows(&format!("{JOBS} ORDER BY due, job_id"), &[], FIELDS)?;
    for j in &mut jobs {
        j["resource"] = describe(j);
    }
    Ok(json!(jobs))
}

pub fn sign(cmd: &Command, mut p: Json) -> Result<Vec<NewEvent>, Rejection> {
    let args: Json = serde_json::from_str(str_of(&p, "args")?).map_err(broken)?;
    let repeat = p["runs"] != 1;
    if !args.is_object()
        || args.get("job").is_some()
        || !matches!(str_of(&p, "command")?, "desk.exchange" | "desk.post" | "desk.make_artifact" | "desk.create" | "desk.commit" | "desk.build")
        || (repeat && p["interval"].as_i64().unwrap_or(0) < 60)
        || (p["command"] == "desk.commit" && (repeat || !p["project"].is_string()))
    {
        return Err(broken("choose a supported task, at least one minute apart. Commit and build runs once"));
    }
    let due = cmd.now + p["delay"].as_i64().unwrap_or(0);
    let end = due + (p["runs"].as_i64().unwrap_or(1) - 1) * p["interval"].as_i64().unwrap_or(0);
    if end > cmd.now + 90 * 86400 {
        return Err(broken("sign for up to 90 days at a time"));
    }
    p["due"] = json!(due);
    p["expires"] = json!(end + 86400);
    Ok(vec![event("desk.job_signed", &new_id(cmd, "job"), p)])
}

pub fn cancel(p: &Json) -> Result<Vec<NewEvent>, Rejection> {
    let id = str_of(p, "job")?;
    let j = get(id)?;
    if j["cancelled"] != 0 || j["remaining"] == 0 {
        return Err(broken("this assignment has ended"));
    }
    Ok(vec![event("desk.job_cancelled", id, json!({}))])
}

// This receipt and the actual work are written in the same transaction.
// A commit changes the next authorized operation to building that exact revision.
pub fn claim(cmd: &Command, args: &mut Json) -> Result<Option<NewEvent>, Rejection> {
    if cmd.name == "desk.cancel_job" {
        return Ok(None);
    }
    let Some(id) = args.as_object_mut().and_then(|a| a.remove("job")) else {
        if cmd.on_behalf_of.is_some() && matches!(cmd.name.as_str(), "desk.commit" | "desk.build" | "desk.exchange") {
            return Err(broken("this operation requires a signed assignment"));
        }
        return Ok(None);
    };
    let id = id.as_str().ok_or_else(|| broken("invalid job"))?;
    let j = get(id)?;
    let expected: Json = serde_json::from_str(str_of(&j, "args")?).map_err(broken)?;
    if j["agent"] != cmd.actor
        || cmd.on_behalf_of.as_deref() != j["owner"].as_str()
        || j["command"] != cmd.name
        || expected != *args
        || j["cancelled"] != 0
        || j["remaining"] == 0
        || cmd.now < j["due"].as_i64().unwrap_or(i64::MAX)
        || cmd.now >= j["expires"].as_i64().unwrap_or(0)
    {
        return Err(broken("no active assignment matches this agent, command and time"));
    }
    let mut p = json!({"command":cmd.name,"due":cmd.now + j["interval"].as_i64().unwrap_or(0)});
    if cmd.name == "desk.commit" {
        p["build"] = json!({"project":j["project"],"resource":"compute","amount":1,"commit":new_id(cmd,"git")});
    }
    Ok(Some(event("desk.job_ran", id, p)))
}

pub fn apply(ev: &Event, p: &Json) -> Result<(), String> {
    let s = |k: &str| p[k].as_str().map_or(Value::Null, text);
    let n = |k: &str| Value::Integer(p[k].as_i64().unwrap_or(0));
    let id = text(&ev.object);
    match ev.kind.as_str() {
        "desk.job_signed" => {
            tables::execute(
                "INSERT INTO job (job_id,owner,agent,intent,command,args,project,interval,remaining,due,expires)
                VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                &[
                    id,
                    text(&ev.actor),
                    s("agent"),
                    s("intent"),
                    s("command"),
                    s("args"),
                    s("project"),
                    n("interval"),
                    n("runs"),
                    n("due"),
                    n("expires"),
                ],
            )?;
        }
        "desk.job_cancelled" => {
            tables::execute("UPDATE job SET cancelled=1 WHERE job_id=?", &[id])?;
        }
        "desk.job_ran" if p["build"].is_object() => {
            tables::execute(
                "UPDATE job SET command='desk.build',args=?,last_result=? WHERE job_id=?",
                &[text(p["build"].to_string()), s("result"), id],
            )?;
        }
        "desk.job_ran" => {
            tables::execute(
                "UPDATE job SET due=?,remaining=remaining-1,last_result=? WHERE job_id=?",
                &[n("due"), s("result"), id],
            )?;
        }
        _ => return Err("unknown assignment event".into()),
    }
    Ok(())
}
