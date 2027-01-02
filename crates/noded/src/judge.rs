//! Puts a request in front of `policy`, the same way for every cell.

use crate::Node;
use serde_json::{Value, json};
use std::collections::HashMap;
use stack_cell::{Command, Db, Guard, Logic, Mode, Rejection, now_micros};
use stack_identity::{Directory, SETUP};
use stack_policy::{Answer, Session};
use stack_runtime::Manifest;

/// Who is asking: a live session, or the node itself doing setup work.
#[derive(Clone, Debug)]
pub enum Caller {
    Session(String),
    Setup,
}

impl Caller {
    /// Looks the session up again, so that access that ended while the request waited is gone.
    pub fn resolve(&self, node: &Node, org: &Directory) -> Result<(String, Session), Rejection> {
        let now = now_micros();
        let mut s = Session {
            now: now / 1_000_000,
            device_attested: true,
            has_job: false,
            verified_age: 0,
            policy_age: node.policy_age(),
            place: "datacenter".into(),
            recent: 0,
            cost: 0,
        };
        match self {
            Caller::Setup => Ok((SETUP.into(), s)),
            Caller::Session(id) => {
                let key = org
                    .sessions
                    .get(id)
                    .filter(|k| k.expires_at > now)
                    .ok_or_else(|| Rejection::new("unauthenticated", "no such session, or it has ended"))?;
                let active = match org.agents.get(&key.person) {
                    Some((a, enabled)) => *enabled && org.active(&a.owner),
                    None => org.active(&key.person),
                };
                if !active {
                    return Err(Rejection::new("unauthenticated", "this account or its owner is inactive"));
                }
                if key.place == "abroad" && org.office_only(&key.person) {
                    return Err(Rejection::new("denied", "this account requires an office session"));
                }
                s.verified_age = (now - key.verified_at) / 1_000_000;
                s.place = key.place.clone();
                Ok((key.person.clone(), s))
            }
        }
    }
}

fn ask(org: &Directory, who: &str, action: &str, resource: &Value, s: &Session) -> Result<Answer, Rejection> {
    // A transport receipt is private to its signer AND subject to the live
    // channel rules. Apply this to reads, history, offers and writes alike.
    if resource["type"] == "Exchange" && resource["mailbox"].is_object() {
        let channel = &resource["mailbox"];
        let access = ask(org, who, "view_channel", channel, s)?;
        if !access.allow { return Ok(access); }
        if action == "exchange" || action == "receive_exchange" {
            let post = ask(org, who, "post_message", channel, s)?;
            if !post.allow { return Ok(post); }
        }
    }
    let ask = |who: &str| {
        if org.organization.blocked(who).contains(action) || (action == "start_call" && org.organization.blocked(who).contains("post_message")) {
            return Ok(Answer { allow:false, because:vec!["org.restricted".into()] });
        }
        org.engine.ask(who, action, resource, s).map_err(|e| Rejection::new("denied", format!("policy couldn't decide: {e}")))
    };
    let answer = ask(who)?;
    let Some((agent, _)) = org.agents.get(who).filter(|_| answer.allow) else { return Ok(answer) };
    // An agent needs three yeses: its own policies, its delegation, and the person it acts for (section 5.6).
    if !agent.scope.iter().any(|a| a == action) {
        return Ok(Answer { allow: false, because: vec!["agent.scope".into()] });
    }
    if let Some(identity) = &agent.represents {
        // A named service only works in public channels. A team mandate may
        // additionally use that team's channels and its own compute budget.
        let team = identity.strip_prefix("team_");
        let attrs = &resource["attrs"];
        let ok = match resource["type"].as_str() {
            Some("Channel") => attrs["open"] == true || team.is_some_and(|t| attrs["teams"].as_array().into_iter().flatten().any(|v|v["__entity"]["id"]==t)),
            Some("Project") => team.is_some_and(|t|attrs["cost_center"]==t),
            _ => matches!(action,"view_policy"|"view_app"),
        };
        return Ok(if ok { answer } else { Answer{allow:false,because:vec!["agent.scope".into()]} });
    }
    let person = ask(&agent.owner)?;
    Ok(if person.allow { answer } else { person })
}

fn describe<L: Logic>(logic: &mut L, db: &Db, guard: &Guard, object: &str) -> Result<Value, Rejection> {
    let text = guard.with(Mode::Read, || logic.describe(db, object))?;
    serde_json::from_str(&text).map_err(|e| Rejection::new("rejected", e.to_string()))
}

/// Changes this principal made here in the last second. The batch's earlier commands count too,
/// because they're already in this transaction.
fn recent(db: &Db, who: &str) -> i64 {
    let sql = "SELECT count(DISTINCT command_id) FROM event
                WHERE ordinal > (SELECT max(ordinal) - 500 FROM event) AND actor = ? AND recorded_at > ?";
    db.query_row(sql, (who, now_micros() - 1_000_000), |r| r.get(0)).unwrap_or(i64::MAX / 2)
}

/// What a command is about, as policy sees it.
fn target<L: Logic>(
    org: &Directory, manifest: &Manifest, cell: &str, who: &str, cmd: &Command, db: &Db, guard: &Guard, logic: &mut L, s: &mut Session,
) -> Result<Value, Rejection> {
    let spec = manifest.commands.get(&cmd.name).ok_or_else(|| Rejection::new("invalid", "no such command"))?;
    s.recent = recent(db, who);
    s.has_job = cmd.body["job"].is_string();
    let mut res = if let Some(c) = &spec.creates {
        let mut attrs: serde_json::Map<String, Value> = c.attrs.iter().map(|a| (a.clone(), cmd.body[a].clone())).collect();
        attrs.insert(c.by.clone(), json!({ "__entity": stack_policy::principal(org.acts_for(who).unwrap_or(who)) }));
        json!({ "type": c.r#type, "id": format!("{}_new", c.kind), "attrs": attrs })
    } else if let Some(field) = &spec.object {
        let object = cmd.body[field].as_str().unwrap_or_default();
        // Address resolution is private to transport checks below. A client
        // cannot pass the lookup key as an ordinary object in a dry run.
        if object.starts_with("mailbox_") || (field == "channel" && !object.starts_with("chan_")) {
            return Err(Rejection::new("not_found", format!("there's no such {field}")));
        }
        let found = describe(logic, db, guard, object)?;
        if let Some(m) = &spec.measure {
            // Something with no price costs more than any budget holds.
            let price = found["attrs"][&m.prices][cmd.body[&m.unit].as_str().unwrap_or_default()].as_i64();
            s.cost = price.zip(cmd.body[&m.amount].as_i64()).and_then(|(p, n)| p.checked_mul(n)).unwrap_or(i64::MAX);
        }
        found
    } else {
        json!({ "type": "Cell", "id": cell })
    };
    if cmd.name == "desk.receive_mail" {
        // The simulator can inject incoming mail by address, never impersonate a
        // member, send from that address, or use it to read the destination.
        if cmd.body["channel"] != "inbox" || !ask(org, who, "configure_mail", &json!({"type":"Cell","id":cell}), s)?.allow {
            return Err(Rejection::new("denied", "only a mail administrator in the office can route incoming mail"));
        }
        let address = cmd.body["mailbox"].as_str().unwrap_or_default();
        if let Some((recipient, active)) = org.people.iter().find(|(p, _)| p.email == address) {
            if !*active || recipient.team == "pending" || org.mail_blocked(&recipient.id) {
                return Err(Rejection::new("denied", "this account cannot receive email"));
            }
        } else {
            let channel = describe(logic, db, guard, &format!("mailbox_{address}"))?;
            if channel["type"] != "Channel" || !channel["mode"].is_string() {
                return Err(Rejection::new("not_found", "there's no such mailbox"));
            }
            if address.starts_with("group-") && !org.groups.values().any(|g| g.email == address && !g.mail_blocked) {
                return Err(Rejection::new("denied", "this group cannot receive email"));
            }
            res["attrs"]["shared"] = json!(true);
            res["attrs"]["mail_mode"] = channel["mode"].clone();
            res["attrs"]["direction"] = json!("in");
        }
    } else if cmd.name == "desk.exchange" && matches!(cmd.body["channel"].as_str(), Some("email" | "inbox")) {
        // The sender's private mailbox is implicit. Only resolve *shared*
        // addresses through Desk, whose channel records hold the actual ACL.
        let owner = org.acts_for(who).unwrap_or(who);
        let private = format!("{}@halden.test", owner.trim_start_matches("person_"));
        if let Some(address) = cmd.body["mailbox"].as_str().filter(|a| *a != private) {
            let channel = describe(logic, db, guard, &format!("mailbox_{address}"))?;
            if channel["type"] != "Channel" || !ask(org, who, "view_channel", &channel, s)?.allow {
                return Err(Rejection::new("not_found", "there's no such shared mailbox"));
            }
            res["mailbox"] = channel;
            res["attrs"]["shared"] = json!(true);
        }
    }
    if res["type"] == "Exchange" && res["mailbox"].is_object() {
        res["attrs"]["mail_mode"] = res["mailbox"]["mode"].clone();
        let direction = match (cmd.name.as_str(), cmd.body["outcome"].as_str()) {
            ("desk.exchange", _) if cmd.body["channel"] == "inbox" => Some("in"),
            ("desk.simulate", Some("reply")) => Some("in"),
            ("desk.exchange", _) | ("desk.simulate", Some("deliver" | "retry")) => Some("out"),
            _ => None,
        };
        if let Some(direction) = direction {
            res["attrs"]["direction"] = json!(direction);
        }
    }
    profile(org, &mut res);
    Ok(res)
}

fn profile(org: &Directory, res: &mut Value) {
    // The demo has one directory-backed payroll slot. Never trust a caller's
    // claim about the employee's current grade, including at release time.
    if res["type"] == "Transfer" && res["attrs"]["rail"] == "staff" {
        let grade = org.people.iter().find(|(p, active)| *active && p.id == "person_mina")
            .and_then(|(p, _)| p.profile.as_deref()).unwrap_or("inactive");
        res["attrs"]["profile"] = json!(grade);
    }
}

// Only check a reference after Cedar allows the action. A missing or not
// yet replicated record fails closed and reveals no private HR fields.
fn handoff(node: &Node, org: &Directory, cmd: &Command) -> Result<(), Rejection> {
    if cmd.name == "desk.open_group" && org.group(cmd.body["group"].as_str().unwrap_or_default()).is_none() {
        return Err(Rejection::new("not_found", "this node has not seen that group"));
    }
    if cmd.name == "desk.open_dm" && !org.active(cmd.body["person"].as_str().unwrap_or_default()) {
        return Err(Rejection::new("not_found", "choose an active colleague"));
    }
    if matches!(cmd.name.as_str(), "org.grant" | "org.promote") {
        let refs = node.hr.read().unwrap();
        let reference = cmd.body["evidence"].as_str().unwrap_or_default();
        let valid = refs.get(reference).is_some_and(|e| {
            e.action == cmd.name && org.people.iter().any(|(p, active)| {
                *active && p.id == cmd.body["person"] && p.name == e.employee && e.subject.as_ref().is_none_or(|id| *id == p.id)
            })
        });
        if !valid {
            return Err(Rejection::new("rejected", "use the matching employee or shared review record ID from People"));
        }
    }
    Ok(())
}

/// POL-4: someone who can't view an object is told it doesn't exist.
fn hidden(org: &Directory, manifest: &Manifest, who: &str, cmd: &Command, resource: &Value, s: &Session) -> Result<(), Rejection> {
    let spec = &manifest.commands[&cmd.name];
    if let Some(field) = &spec.object
        && let Some(kind) = manifest.objects.get(stack_cell::kind_of(cmd.body[field].as_str().unwrap_or_default()))
        && kind.view != spec.action
        && !ask(org, who, &kind.view, resource, s)?.allow
    {
        return Err(Rejection::new("not_found", format!("there's no such {field}")));
    }
    Ok(())
}

/// Everyone else who could do this.
fn could(org: &Directory, who: &str, action: &str, resource: &Value, s: &Session) -> Result<Vec<String>, Rejection> {
    let mut found = Vec::new();
    // Judged on who they are, not on where the person asking happens to be.
    let s = Session { place: "office".into(), recent: 0, ..s.clone() };
    for (p, _) in org.people.iter().filter(|(p, active)| *active && p.id != who) {
        if ask(org, &p.id, action, resource, &s)?.allow {
            found.push(p.id.clone());
        }
    }
    Ok(found)
}

/// A signed instruction narrows existing authority. Validate the real targets
/// during review and signing. The worker still has to sign each command, and
/// the app matches the exact arguments and consumes a run in that transaction.
#[allow(clippy::too_many_arguments)]
fn preflight<L: Logic>(
    org: &Directory, manifest: &Manifest, cell: &str, who: &str, cmd: &Command, db: &Db, guard: &Guard, logic: &mut L, session: &Session,
) -> Result<(), Rejection> {
    let agent = cmd.body["agent"].as_str().unwrap_or_default();
    let name = cmd.body["command"].as_str().unwrap_or_default();
    let invalid = |why: &str| Rejection::new("invalid", why);
    let mut check = |name: &str, mut body: Value| {
        let spec = manifest.commands.get(name).filter(|c| c.body.contains_key("job") && c.action != "cancel_job")
            .ok_or_else(|| invalid("that command cannot be scheduled"))?;
        spec.check(&body).map_err(|e| invalid(&e))?;
        if body.get("job").is_some() { return Err(invalid("do not chain assignments")); }
        body["job"] = json!("job_pending");
        let task = Command { name: name.into(), body, actor: agent.into(), on_behalf_of: Some(who.into()), id: cmd.id.clone() };
        let mut worker = Session { place: "datacenter".into(), ..session.clone() };
        let on = target(org, manifest, cell, agent, &task, db, guard, logic, &mut worker)?;
        hidden(org, manifest, agent, &task, &on, &worker)?;
        if !org.agents.get(agent).is_some_and(|(_, active)| *active) || !ask(org, agent, &spec.action, &on, &worker)?.allow {
            return Err(Rejection::new("denied", "the agent or its owner cannot perform that task"));
        }
        Ok(())
    };
    let body = serde_json::from_str(cmd.body["args"].as_str().unwrap_or_default()).map_err(|_| invalid("invalid arguments"))?;
    check(name, body)?;
    if name == "desk.commit" {
        check("desk.build", json!({"project":cmd.body["project"],"resource":"compute","amount":1,"commit":"git_pending"}))?;
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub fn command<L: Logic>(
    node: &Node, manifest: &Manifest, cell: &str, caller: &Caller, cmd: &Command, db: &Db, guard: &Guard, logic: &mut L,
) -> Result<i64, Rejection> {
    let org = node.directory().ok_or_else(|| Rejection::new("stale", "this node hasn't read org yet"))?;
    let (who, mut s) = caller.resolve(node, &org)?;
    if cell == "org" && let Caller::Session(id) = caller {
        // The in-memory directory updates after a batch commits. A preceding
        // command in this very transaction may already have ended the key.
        let live = db.query_row("SELECT 1 FROM session WHERE session_id=? AND person_id=? AND ended_at IS NULL",
            (id, &who), |_| Ok(())).is_ok();
        if !live { return Err(Rejection::new("unauthenticated", "this session has ended")); }
    }
    let resource = target(&org, manifest, cell, &who, cmd, db, guard, logic, &mut s)?;
    let action = &manifest.commands[&cmd.name].action;
    let answer = ask(&org, &who, action, &resource, &s)?;
    if answer.allow {
        handoff(node, &org, cmd)?;
        if action == "delegate" {
            preflight(&org, manifest, cell, &who, cmd, db, guard, logic, &s)?;
        }
        return Ok(org.engine.version);
    }
    if s.policy_age > 5 {
        let why = format!("this node last confirmed its rules {} seconds ago, so it can't accept changes", s.policy_age);
        return Err(Rejection::new("stale", why));
    }
    hidden(&org, manifest, &who, cmd, &resource, &s)?;
    let message = match answer.because.first() {
        Some(p) => format!("the policy {p} forbids it"),
        None => format!("no policy lets you {action}"),
    };
    let detail = json!({ "because": answer.because, "could": could(&org, &who, action, &resource, &s)? });
    Err(Rejection { code: "denied".into(), message, detail: Some(detail) })
}

/// A dry run (section 5.6): judges a command as if it had been sent, and changes nothing. Says which
/// policies bear on it, who else could do it, and whether a rule would allow it with nobody deciding.
#[allow(clippy::too_many_arguments)]
pub fn check<L: Logic>(
    node: &Node, manifest: &Manifest, cell: &str, caller: &Caller, cmd: &Command, db: &Db, guard: &Guard, logic: &mut L,
) -> Result<Value, Rejection> {
    let org = node.directory().ok_or_else(|| Rejection::new("stale", "this node hasn't read org yet"))?;
    let (who, mut s) = caller.resolve(node, &org)?;
    let resource = target(&org, manifest, cell, &who, cmd, db, guard, logic, &mut s)?;
    // A preview can assume fresh rules only after checking that this copy
    // may disclose the object, including any mailbox or channel metadata.
    hidden(&org, manifest, &who, cmd, &resource, &s)?;
    s.policy_age = 0;
    let spec = &manifest.commands[&cmd.name];
    let broken = |e: anyhow::Error| Rejection::new("rejected", format!("policy couldn't decide: {e}"));
    let answer = ask(&org, &who, &spec.action, &resource, &s)?;
    if answer.allow {
        handoff(node, &org, cmd)?;
    }
    if answer.allow && spec.action == "delegate" {
        preflight(&org, manifest, cell, &who, cmd, db, guard, logic, &s)?;
    }
    let checks = org.engine.each(&who, &spec.action, &resource, &s).map_err(broken)?;
    let mut auto = Value::Null;
    if let Some(name) = &spec.auto {
        // Only the owner can ask for it, so it's judged as theirs.
        let owner = resource["attrs"]["owner"]["__entity"]["id"].as_str().unwrap_or(&who).to_string();
        let action = &manifest.commands[name].action;
        let s = Session { place: "office".into(), recent: 0, ..s.clone() };
        let now = org.engine.ask(&owner, action, &resource, &s).map_err(broken)?;
        // The most that would go through, found by halving.
        let mut at = resource.clone();
        let mut fits = |n: i64| {
            at["attrs"]["amount"] = json!(n);
            org.engine.ask(&owner, action, &at, &s).is_ok_and(|a| a.allow)
        };
        let (mut low, mut high) = (0, resource["attrs"]["amount"].as_i64().unwrap_or(0));
        while !now.allow && high - low > 1 {
            let mid = low + (high - low) / 2;
            if fits(mid) { low = mid } else { high = mid }
        }
        auto = json!({ "allow": now.allow, "because": now.because, "owner": owner,
            "at_most": if now.allow { resource["attrs"]["amount"].clone() } else if low > 0 { json!(low) } else { Value::Null },
            "checks": org.engine.each(&owner, action, &resource, &s).map_err(broken)? });
    }
    Ok(json!({
        "action": spec.action, "allow": answer.allow, "because": answer.because, "checks": checks, "auto": auto,
        "could": could(&org, &who, &spec.action, &resource, &s)?, "resource": resource, "place": s.place, "recent": s.recent,
        "policy": org.engine.version,
    }))
}

/// The name a wrapped app knows someone by. Agents share one, and the ledger says which it was.
pub fn account(who: &str) -> String {
    who.strip_prefix("person_").unwrap_or("agents").into()
}

/// Whether someone may see a page of a wrapped app. Returns their account, the path and the query.
#[allow(clippy::too_many_arguments)]
pub fn page<L: Logic>(
    node: &Node, manifest: &Manifest, cell: &str, caller: &Caller, target: &str, db: &Db, guard: &Guard, logic: &mut L,
    find: fn(&L, &Db, &str) -> Result<String, Rejection>,
) -> Result<(String, String, String), Rejection> {
    let org = node.directory().ok_or_else(|| Rejection::new("stale", "this node hasn't read org yet"))?;
    let (who, s) = caller.resolve(node, &org)?;
    let missing = || Rejection::new("not_found", "that page isn't one of the pages this app may show");
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let plain = |t: &str| t.bytes().all(|b| b.is_ascii_graphic());
    if !plain(target) || path.contains("..") || path.contains('%') {
        return Err(missing());
    }
    let pages = manifest.wrap.iter().flat_map(|w| &w.pages);
    let mut fits = pages.filter_map(|p| {
        // An item's page can end in its ID: /tktview/4f2a or /tktview?name=4f2a.
        let rest = path.strip_prefix(p.path.as_str())?;
        let tail = p.item.as_ref().and_then(|_| rest.strip_prefix('/'));
        (rest.is_empty() || tail.is_some_and(|t| !t.is_empty() && !t.contains('/'))).then_some((p, tail))
    });
    let (page, tail) = fits.next().ok_or_else(missing)?;
    let (action, resource, label) = match (&page.item, &page.action) {
        (Some(field), _) => {
            // The query may say which item, and nothing else, or the app could show another one than was judged.
            let named = query.strip_prefix(field.as_str()).and_then(|q| q.strip_prefix('='));
            let id = match (tail, named) {
                (Some(id), None) if query.is_empty() => id,
                (None, Some(id)) => id,
                _ => return Err(missing()),
            };
            let object = find(logic, db, id)?;
            let kind = manifest.objects.get(stack_cell::kind_of(&object)).ok_or_else(missing)?;
            (kind.view.clone(), describe(logic, db, guard, &object)?, kind.label.clone())
        }
        (_, Some(action)) => (action.clone(), json!({ "type": "Cell", "id": cell }), "internal".into()),
        _ => return Err(missing()),
    };
    if !stack_policy::readable(&label, s.policy_age) {
        return Err(Rejection::new("stale", "this node's copy of the rules is too old"));
    }
    if !ask(&org, &who, &action, &resource, &s)?.allow {
        return Err(Rejection::new("denied", format!("no policy lets you {action}")));
    }
    Ok((account(&who), path.into(), query.into()))
}

/// Where an object came from and what has happened to it, for anyone who may view it.
#[allow(clippy::too_many_arguments)]
pub fn history<L: Logic>(
    node: &Node, manifest: &Manifest, caller: &Caller, object: &str, db: &Db, guard: &Guard, logic: &mut L,
) -> Result<Value, Rejection> {
    let org = node.directory().ok_or_else(|| Rejection::new("stale", "this node hasn't read org yet"))?;
    let (who, s) = caller.resolve(node, &org)?;
    let missing = || Rejection::new("not_found", "there's no such object");
    let kind = manifest.objects.get(stack_cell::kind_of(object)).ok_or_else(missing)?;
    let resource = describe(logic, db, guard, object)?;
    if !stack_policy::readable(logic.label(stack_cell::kind_of(object)), s.policy_age) || !ask(&org, &who, &kind.view, &resource, &s)?.allow {
        return Err(missing());
    }
    let sql = "SELECT type, actor, on_behalf_of, recorded_at, slot, policy_version, command_id, payload FROM event WHERE object_id = ? ORDER BY ordinal LIMIT 200";
    let read = || -> rusqlite::Result<Vec<Value>> {
        let mut stmt = db.prepare_cached(sql)?;
        let rows = stmt.query_map([object], |r| {
            let payload: Option<String> = r.get(7)?;
            Ok(json!({ "type": r.get::<_, String>(0)?, "actor": r.get::<_, String>(1)?, "for": r.get::<_, Option<String>>(2)?, "at": r.get::<_, i64>(3)?,
                "slot": r.get::<_, i64>(4)?, "policy": r.get::<_, i64>(5)?, "command": r.get::<_, String>(6)?,
                "payload": payload.and_then(|p| serde_json::from_str::<Value>(&p).ok()) }))
        })?;
        rows.collect()
    };
    Ok(Value::Array(read().map_err(|e| Rejection::new("rejected", e.to_string()))?))
}

/// Runs a query, then keeps only what the caller may see.
#[allow(clippy::too_many_arguments)]
pub fn query<L: Logic>(
    node: &Node, manifest: &Manifest, cell: &str, caller: &Caller, name: &str, db: &Db, guard: &Guard, logic: &mut L,
) -> Result<Value, Rejection> {
    let org = node.directory().ok_or_else(|| Rejection::new("stale", "this node hasn't read org yet"))?;
    let (who, s) = caller.resolve(node, &org)?;
    let spec = manifest.queries.get(name).ok_or_else(|| Rejection::new("not_found", "no such query"))?;
    // A stale directory would filter out every channel as though the caller
    // had lost membership. Signal a retry so an empty list isn't cached.
    if s.policy_age > 5 && matches!(name,
        "org.sessions" | "org.audit" | "org.organization" | "desk.calendars" | "desk.routes" | "desk.channels" | "desk.chat" | "desk.artifacts" | "desk.exchanges"
    ) {
        return Err(Rejection::new("stale", "this node needs a current directory"));
    }
    if let Some(action) = &spec.action {
        if !stack_policy::readable("internal", s.policy_age) {
            return Err(Rejection::new("stale", "this node's copy of the rules is too old"));
        }
        let answer = ask(&org, &who, action, &json!({ "type": "Cell", "id": cell }), &s)?;
        if !answer.allow {
            let detail = Some(json!({ "because": answer.because }));
            return Err(Rejection { code: "denied".into(), message: format!("no policy lets you {action}"), detail });
        }
    }
    let text = guard.with(Mode::Read, || logic.answer(db, name, "{}"))?;
    let out: Value = serde_json::from_str(&text).map_err(|e| Rejection::new("rejected", e.to_string()))?;
    if !spec.rows {
        return Ok(out);
    }
    // The live answer may differ, so offers are judged as if this node's rules were current.
    let now = Session { policy_age: 0, ..s.clone() };
    // Many rows are alike to policy, such as messages in one channel, so each question is asked once.
    let mut asked: HashMap<(String, String), Answer> = HashMap::new();
    let mut judge = |action: &str, key: &str, resource: &Value, s: &Session| -> Result<Answer, Rejection> {
        let k = (action.to_string(), key.to_string());
        if let Some(a) = asked.get(&k) {
            return Ok(a.clone());
        }
        let a = ask(&org, &who, action, resource, s)?;
        asked.insert(k, a.clone());
        Ok(a)
    };
    let broken = |e: rusqlite::Error| Rejection::new("rejected", e.to_string());
    let mut labels = db.prepare_cached("SELECT label FROM object WHERE object_id = ?").map_err(broken)?;
    let mut kept = Vec::new();
    for mut row in out.as_array().cloned().unwrap_or_default() {
        let id = row["id"].as_str().unwrap_or_default().to_string();
        let label: String = labels.query_row([&id], |r| r.get(0)).map_err(broken)?;
        let Some(kind) = manifest.objects.get(stack_cell::kind_of(&id)) else { continue };
        // An app can describe its rows as it lists them, which saves a call for each.
        let mut resource = match row.as_object_mut().and_then(|r| r.remove("resource")) {
            Some(r) => r,
            None => describe(logic, db, guard, &id)?,
        };
        profile(&org, &mut resource);
        let key = resource.to_string();
        if !stack_policy::readable(&label, s.policy_age) || !judge(&kind.view, &key, &resource, &s)?.allow {
            continue;
        }
        for offer in &spec.offers {
            // Some actions aren't for every kind of principal, such as an agent setting a budget. That's a no.
            let no = Answer { allow: false, because: Vec::new() };
            row["may"][offer] = json!(judge(&manifest.commands[offer].action, &key, &resource, &now).unwrap_or(no));
        }
        kept.push(row);
    }
    Ok(Value::Array(kept))
}
