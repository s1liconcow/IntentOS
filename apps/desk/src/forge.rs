//! Git revisions in the Desk event log. The two files in each tree are the
//! captured input and its build script. No host functions are exposed to Rhai.
use super::*;
use sha1::{Digest, Sha1};

const REVS: &str = "SELECT git_id,app_id,owner,branch,parent,base,version,source,author,created,message,oid,output,failure,builds,blocked,merged_by FROM revision";
const FIELDS: &str =
    "id app owner branch parent base version source author created message oid output failure builds blocked merged_by";

fn get(id: &str) -> Result<Json, Rejection> {
    one(REVS, "git_id", id, FIELDS, "commit")
}
fn describe(c: &Json) -> Json {
    json!({"type":"Revision","id":c["id"],"attrs":{"owner":entity("Person",&c["owner"])}})
}
pub fn resource(id: &str) -> Result<Json, Rejection> {
    Ok(describe(&get(id)?))
}
pub fn list() -> Result<Json, Rejection> {
    let mut list = rows(&format!("{REVS} ORDER BY seq DESC"), &[], FIELDS)?;
    let notes = rows("SELECT git_id,author,note,changes FROM review ORDER BY seq", &[], "commit author note changes")?;
    for c in &mut list {
        c["resource"] = describe(c);
        c["reviews"] = Json::Array(notes.iter().filter(|r| r["commit"] == c["id"]).cloned().collect());
    }
    Ok(Json::Array(list))
}

// SHA-1 is the Git object format only. Identity and approvals are attached
// to signed command IDs, never inferred from these hashes or email strings.
fn git(kind: &str, data: &[u8]) -> [u8; 20] {
    Sha1::new().chain_update(format!("{kind} {}\0", data.len())).chain_update(data).finalize().into()
}
fn hex(id: [u8; 20]) -> String {
    id.iter().map(|b| format!("{b:02x}")).collect()
}
fn oid(c: &Json) -> Result<String, Rejection> {
    let mut tree = Vec::new();
    for (file, key) in [("app.json", "base"), ("build.rhai", "source")] {
        tree.extend(format!("100644 {file}\0").as_bytes());
        tree.extend(git("blob", str_of(c, key)?.as_bytes()));
    }
    let tree = hex(git("tree", &tree));
    let parent = match str_of(c, "parent")? {
        "" => String::new(),
        p => format!("parent {p}\n"),
    };
    let author = str_of(c, "author")?;
    let stamp = format!("{author} <{author}@intentos.invalid> {} +0000", c["created"]);
    let subject = str_of(c, "message")?;
    let data = format!("tree {tree}\n{parent}author {stamp}\ncommitter {stamp}\n\n{subject}\n");
    Ok(hex(git("commit", data.as_bytes())))
}

fn tip(app: &str, branch: &str) -> Result<String, Rejection> {
    let mut found = if branch == "main" {
        rows(
            "SELECT oid FROM revision WHERE app_id=? AND merged_by IS NOT NULL ORDER BY seq DESC LIMIT 1",
            &[text(app)],
            "oid",
        )?
    } else {
        rows(
            "SELECT oid FROM revision WHERE app_id=? AND branch=? ORDER BY seq DESC LIMIT 1",
            &[text(app), text(branch)],
            "oid",
        )?
    };
    Ok(found.pop().and_then(|o| o["oid"].as_str().map(String::from)).unwrap_or_default())
}
fn snapshot(app: &str, owner: &str, version: &Json) -> Result<String, Rejection> {
    let mut found = rows(&format!("{APPS} WHERE app_id=?"), &[text(app)], APP)?;
    match found.pop() {
        None if version == 0 => Ok("{}".into()),
        Some(a) if a["owner"] != owner => Err(broken("only the app owner can propose a version")),
        Some(a) if a["draft_version"] == *version => Ok(str_of(&a, "draft")?.into()),
        _ => Err(broken("the app changed. Start from the current draft")),
    }
}
pub fn commit(cmd: &Command, mut c: Json, owner: &str) -> Result<Vec<NewEvent>, Rejection> {
    let app = str_of(&c, "app")?;
    let branch = str_of(&c, "branch")?;
    if !app.strip_prefix("app_").is_some_and(|x| word(x).is_ok())
        || branch == "main"
        || branch.len() > 40
        || !branch.starts_with(|ch: char| ch.is_ascii_lowercase())
        || !branch.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        || str_of(&c, "message")?.contains(['\0', '\r', '\n'])
        || str_of(&c, "source")?.len() > 16000
    {
        return Err(broken("use an app ID, a lowercase feature branch and a single-line message"));
    }
    let base = snapshot(app, owner, &c["version"])?;
    let mut parent = tip(app, branch)?;
    if parent.is_empty() {
        parent = tip(app, "main")?;
    }
    if c["parent"] != parent {
        return Err(broken("branch changed. Refresh the parent before committing"));
    }
    let owners = rows("SELECT owner FROM revision WHERE app_id=? LIMIT 1", &[text(app)], "owner")?;
    if owners.first().is_some_and(|o| o["owner"] != owner) {
        return Err(broken("that repository belongs to someone else"));
    }
    c["base"] = json!(base);
    c["author"] = json!(cmd.actor);
    c["owner"] = json!(owner);
    c["created"] = json!(cmd.now);
    c["oid"] = json!(oid(&c)?);
    if !rows("SELECT oid FROM revision WHERE oid=?", &[text(str_of(&c, "oid")?)], "oid")?.is_empty() {
        return Err(broken("this commit already exists"));
    }
    Ok(vec![event("desk.git_committed", &new_id(cmd, "git"), c)])
}

/// No imports, clocks, floats, access to the cell, JS, network or OS. Each run
/// gets a fresh engine inside the component's memory and epoch limits.
fn execute(source: &str, base: &str) -> Result<Json, String> {
    let mut engine = rhai::Engine::new();
    engine
        .set_max_operations(25_000)
        .set_max_call_levels(12)
        .set_max_expr_depths(32, 16)
        .set_max_string_size(16000)
        .set_max_array_size(512)
        .set_max_map_size(128)
        .set_max_variables(64)
        .set_max_functions(32)
        .disable_symbol("eval")
        .disable_symbol("print")
        .disable_symbol("debug");
    let mut scope = rhai::Scope::new();
    scope.push_dynamic("app", engine.parse_json(base, false).map_err(|e| e.to_string())?.into());
    let out = engine.eval_with_scope::<rhai::Map>(&mut scope, source).map_err(|e| e.to_string())?;
    let output = serde_json::to_string(&rhai::Dynamic::from_map(out)).map_err(|e| e.to_string())?;
    if output.len() > 16000 {
        return Err("the generated manifest exceeds 16 KB".into());
    }
    Manifest::parse(&output)?;
    serde_json::from_str(&output).map_err(|e| e.to_string())
}

pub fn build(p: &Json, owner: &str) -> Result<Vec<NewEvent>, Rejection> {
    let id = str_of(p, "commit")?;
    let c = get(id)?;
    if c["owner"] != owner || c["merged_by"].is_string() {
        return Err(broken("build only your own open changes"));
    }
    if p["resource"] != "compute" || p["amount"] != 1 {
        return Err(broken("a build requires one compute second"));
    }
    let mut charge = p.clone();
    charge["cost"] = json!(cost(&prices()?, "compute", 1)?);
    let mut result = json!({"oid":c["oid"],"project":p["project"]});
    let app_id = str_of(&c, "app")?;
    let result_of_build = execute(str_of(&c, "source")?, str_of(&c, "base")?).and_then(|m| {
        if c["version"] != 0 {
            let current = app(app_id).map_err(|e| e.message)?;
            workflow::compatible(&current, &Manifest::parse(&m.to_string())?).map_err(|e| e.message)?;
        }
        Ok(m)
    });
    match result_of_build {
        Ok(m) => result["output"] = m,
        Err(e) => result["failure"] = json!(e.chars().take(500).collect::<String>()),
    }
    // Even an unsuccessful script consumes its reserved core-second.
    Ok(vec![event("desk.git_built", id, result), event("desk.resource_used", str_of(p, "project")?, charge)])
}

pub fn review(p: &Json) -> Result<Vec<NewEvent>, Rejection> {
    let id = str_of(p, "commit")?;
    if get(id)?["merged_by"].is_string() {
        return Err(broken("already merged"));
    }
    Ok(vec![event("desk.git_reviewed", id, p.clone())])
}

pub fn merge(p: &Json) -> Result<Vec<NewEvent>, Rejection> {
    let id = str_of(p, "commit")?;
    let c = get(id)?;
    let app = str_of(&c, "app")?;
    let head = tip(app, "main")?;
    if c["oid"] != p["oid"]
        || c["merged_by"].is_string()
        || c["blocked"] != 0
        || tip(app, str_of(&c, "branch")?)? != c["oid"]
        || !c["output"].is_string()
    {
        return Err(broken("merge requires the current passing branch tip with no changes requested"));
    }
    // Fast-forward only. Recheck the input version even for changes outside Git.
    let mut parent = str_of(&c, "parent")?.to_owned();
    while parent != head {
        if parent.is_empty() {
            return Err(broken("main advanced. Start a new branch from main"));
        }
        parent = str_of(&one(REVS, "oid", &parent, FIELDS, "parent")?, "parent")?.into();
    }
    snapshot(app, str_of(&c, "owner")?, &c["version"])?;
    let output = str_of(&c, "output")?;
    if c["version"] != 0 {
        workflow::compatible(&super::app(app)?, &Manifest::parse(output).map_err(broken)?)?;
    }
    let manifest: Json = serde_json::from_str(output).map_err(broken)?;
    let draft = json!({"app":app,"name":manifest["name"],"owner":c["owner"],"by":c["author"],
        "version":c["version"].as_i64().unwrap_or_default()+1,"manifest":manifest,"oid":p["oid"]});
    Ok(vec![event("desk.git_merged", id, p.clone()), event("desk.app_drafted", app, draft)])
}

pub fn apply(ev: &Event, p: &Json) -> Result<(), String> {
    let s = |k: &str| p[k].as_str().map_or(Value::Null, text);
    let n = |k: &str| Value::Integer(p[k].as_i64().unwrap_or_default());
    let id = text(&ev.object);
    let seq = Value::Integer(ev.ordinal as i64);
    match ev.kind.as_str() {
        "desk.git_committed" => {
            tables::execute(
                "INSERT INTO revision (seq,git_id,app_id,owner,branch,parent,base,version,source,author,created,message,oid)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
                &[
                    seq,
                    id,
                    s("app"),
                    s("owner"),
                    s("branch"),
                    s("parent"),
                    s("base"),
                    n("version"),
                    s("source"),
                    s("author"),
                    n("created"),
                    s("message"),
                    s("oid"),
                ],
            )?;
        }
        "desk.git_built" => {
            let output = if p["output"].is_object() { text(p["output"].to_string()) } else { Value::Null };
            tables::execute(
                "UPDATE revision SET output=?,failure=?,builds=builds+1 WHERE git_id=?",
                &[output, s("failure"), id],
            )?;
        }
        "desk.git_reviewed" => {
            if p["changes"] == 1 {
                tables::execute("UPDATE revision SET blocked=1 WHERE git_id=?", &[text(&ev.object)])?;
            }
            tables::execute("INSERT INTO review VALUES (?,?,?,?,?)", &[seq, id, text(&ev.actor), s("note"), n("changes")])?;
        }
        "desk.git_merged" => {
            tables::execute("UPDATE revision SET merged_by=? WHERE git_id=?", &[text(&ev.actor), id])?;
        }
        _ => return Err("unknown revision event".into()),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounded_build() {
        let base = r##"{"name":"Example","tagline":"Test","icon":"box","accent":"#ccddee","kinds":[{"id":"t","name":"T","title":"name","fields":[{"id":"name","type":"text","label":"Name"}],"stages":["New"]}],"views":[{"type":"table","title":"List","kind":"t"}]}"##;
        let out = execute(r#"app.name += " 2"; app"#, base).unwrap();
        assert_eq!(out["name"], "Example 2");
        assert!(execute("loop {}", "{}").is_err());
        assert!(execute("eval(\"app\")", base).is_err());
        assert!(execute("app.rules = 1; app", base).is_err());
    }
}
