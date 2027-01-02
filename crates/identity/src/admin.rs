//! The directory's transactional account, group and session changes.

use crate::{Group, Person, Security, Unit, effective_security, lineage, text};
use aws_lc_rs::signature::{ECDSA_P256_SHA256_FIXED, ParsedPublicKey};
use rusqlite::{OptionalExtension, params};
use serde_json::{Value, json};
use stack_cell::{Command, Db, NewEvent, Rejection, now_micros};
use std::collections::{BTreeMap, BTreeSet};

const EXECUTIVE: &str = "person_victoria";
const STARTER: &str = "person_mina";
const MAIL_DOMAIN: &str = "halden.test";

pub(crate) fn invalid(message: impl Into<String>) -> Rejection {
    Rejection::new("invalid", message)
}

pub(crate) fn rejected(message: impl Into<String>) -> Rejection {
    Rejection::new("rejected", message)
}

pub(crate) fn denied(message: impl Into<String>) -> Rejection {
    Rejection::new("denied", message)
}

pub(crate) fn sql(error: rusqlite::Error) -> Rejection {
    rejected(error.to_string())
}

fn missing(object: &str) -> Rejection {
    Rejection::new("not_found", format!("there is no such {object}"))
}

fn required_text<'a>(value: &'a str, field: &str) -> Result<&'a str, Rejection> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(invalid(format!("{field} must contain text")));
    }
    Ok(trimmed)
}

pub(crate) fn person_address(id: &str) -> String {
    format!("{}@{MAIL_DOMAIN}", id.strip_prefix("person_").unwrap_or(id))
}

fn slug(body: &Value) -> Result<&str, Rejection> {
    let id = text(body, "slug")?;
    if id.len() > 32
        || !id.starts_with(|c: char| c.is_ascii_lowercase())
        || !id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
    {
        return Err(invalid(
            "the slug must start with a lowercase letter and use only lowercase letters and digits",
        ));
    }
    if [
        "admin",
        "administrator",
        "postmaster",
        "hostmaster",
        "abuse",
        "security",
        "support",
        "root",
        "mailerdaemon",
        "noreply",
        "everyone",
        "group",
        "service",
        "exec",
        "it",
        "eng",
        "finance",
        "people",
        "marketing",
        "sales",
        "platform",
        "pending",
    ]
    .contains(&id)
    {
        return Err(invalid("that slug is reserved"));
    }
    Ok(id)
}

fn privileged(team: &str) -> bool {
    matches!(team, "it" | "exec")
}

pub(crate) fn person(db: &Db, id: &str) -> Result<(Person, String), Rejection> {
    let (attrs, state): (String, String) = db
        .query_row(
            "SELECT attrs, state FROM principal WHERE principal_id = ? AND kind = 'person'",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(sql)?
        .ok_or_else(|| missing("person"))?;
    Ok((Person::read(&attrs).map_err(|e| rejected(e.to_string()))?, state))
}

/// Check transactional state: another command earlier in this batch may already have changed it.
pub(crate) fn admin(db: &Db, actor: &str) -> Result<Person, Rejection> {
    match person(db, actor) {
        Ok((p, state)) if state == "active" && privileged(&p.team) => Ok(p),
        _ => Err(denied("an active directory administrator is required")),
    }
}

pub(crate) fn manages(actor: &Person, target: &Person) -> Result<(), Rejection> {
    if privileged(&target.team) && actor.team != "exec" {
        return Err(denied("an executive must manage administrator accounts"));
    }
    Ok(())
}

fn validate_profile(db: &Db, p: &Person, actor: &Person) -> Result<(), Rejection> {
    if !["eng", "finance", "people", "marketing", "sales", "it", "exec"].contains(&p.team.as_str()) {
        return Err(invalid("choose a directory role"));
    }
    if !["platform", "finance", "people", "marketing", "sales", "it", "exec"].contains(&p.cost_center.as_str()) {
        return Err(invalid("choose a cost center"));
    }
    if !(0..=10_000_000_000).contains(&p.approval_limit) {
        return Err(invalid("choose an approval limit between 0 and 10000000000"));
    }
    let units = read_units(db).map_err(sql)?;
    let already_assigned = person(db, &p.id).is_ok_and(|(previous,_)| previous.ou == p.ou);
    if p.ou == "ou_pending" || !units.contains_key(&p.ou) || (!already_assigned && units.values().any(|u| u.parent.as_ref() == Some(&p.ou))) {
        return Err(invalid("choose a department for this account"));
    }
    manages(actor, p)
}

pub(crate) fn can_end(actor: &Person, target: &Person) -> Result<(), Rejection> {
    if actor.id == target.id || target.id == EXECUTIVE {
        return Err(denied("this account is protected from suspension and closure"));
    }
    manages(actor, target)
}

pub(crate) fn event(kind: &str, object: &str, payload: Value) -> NewEvent {
    NewEvent {
        kind: kind.into(),
        object: object.into(),
        effective_at: None,
        payload: payload.to_string(),
    }
}

fn create_user(db: &Db, body: &Value, actor: &Person) -> Result<NewEvent, Rejection> {
    let slug = slug(body)?;
    let id = format!("person_{slug}");
    let exists: bool = db
        .query_row("SELECT EXISTS(SELECT 1 FROM principal WHERE principal_id = ?)", [&id], |r| r.get(0))
        .map_err(sql)?;
    if exists {
        return Err(rejected("this account ID is already in use"));
    }
    let team = text(body, "team")?;
    let user = Person {
        email: person_address(&id),
        id,
        name: required_text(text(body, "name")?, "name")?.into(),
        title: required_text(text(body, "title")?, "title")?.into(),
        team: team.into(),
        ou: if body.get("ou").is_some() { text(body, "ou")?.into() } else { let id = format!("ou_{team}"); if read_units(db).map_err(sql)?.contains_key(&id) { id } else { "ou_halden".into() } },
        cost_center: text(body, "cost_center")?.into(),
        approval_limit: body["approval_limit"].as_i64().unwrap_or_default(),
        profile: None,
        mail_blocked: false,
        office_only: false,
    };
    validate_profile(db, &user, actor)?;
    Ok(event("org.person_added", &user.id, json!(user)))
}

fn change_user(db: &Db, cmd: &Command, actor: &Person) -> Result<NewEvent, Rejection> {
    let body = &cmd.body;
    let id = text(body, "person")?;
    let (mut user, state) = person(db, id)?;
    if id == actor.id {
        return Err(denied("administrators cannot change their own accounts"));
    }
    manages(actor, &user)?;
    match cmd.name.as_str() {
        "org.update_user" if state != "ended" => {
            if id == STARTER || user.team == "pending" {
                return Err(denied("use the People workflow to change this profile"));
            }
            let prior = json!(user);
            for (name, field) in [
                ("name", &mut user.name),
                ("title", &mut user.title),
                ("team", &mut user.team),
                ("cost_center", &mut user.cost_center),
            ] {
                if let Some(new) = body[name].as_str() {
                    *field = required_text(new, name)?.into();
                }
            }
            if let Some(limit) = body["approval_limit"].as_i64() {
                user.approval_limit = limit;
            }
            if body.get("ou").is_some() {
                user.ou = text(body, "ou")?.into();
            } else if prior["team"] != user.team {
                user.ou = format!("ou_{}", user.team);
                if !read_units(db).map_err(sql)?.contains_key(&user.ou) { user.ou = "ou_halden".into(); }
            }
            validate_profile(db, &user, actor)?;
            if id == EXECUTIVE && user.team != "exec" {
                return Err(denied("the founding executive retains the executive role"));
            }
            if prior == json!(user) {
                return Err(rejected("the profile is unchanged"));
            }
            // A key issued by IT to an ordinary user must never turn into
            // an administrative credential when that user changes role.
            let rekey = privileged(&user.team) && prior["team"] != user.team;
            Ok(event(
                "org.person_updated",
                id,
                json!({ "person": id, "attrs": user, "rekey": rekey }),
            ))
        }
        "org.suspend_user" if state == "active" => {
            can_end(actor, &user)?;
            Ok(event("org.person_suspended", id, json!({ "person": id })))
        }
        "org.restore_user" if state == "suspended" => Ok(event("org.person_restored", id, json!({ "person": id }))),
        "org.set_user_security" if state != "ended" => {
            let Security { mail_blocked, office_only } = security(body)?;
            if mail_blocked == user.mail_blocked && office_only == user.office_only {
                return Err(rejected("the account's security settings are unchanged"));
            }
            user.mail_blocked = mail_blocked;
            user.office_only = office_only;
            Ok(event("org.person_security_changed", id, json!({ "person": id, "attrs": user })))
        }
        _ => Err(rejected("this change is unavailable for the account's current state")),
    }
}

struct SessionInfo {
    person: String,
    place: String,
    expires_at: i64,
    ended_at: Option<i64>,
}

fn session(db: &Db, id: &str) -> Result<SessionInfo, Rejection> {
    db.query_row(
        "SELECT person_id, place, expires_at, ended_at FROM session WHERE session_id = ?",
        [id],
        |r| {
            Ok(SessionInfo {
                person: r.get(0)?,
                place: r.get(1)?,
                expires_at: r.get(2)?,
                ended_at: r.get(3)?,
            })
        },
    )
    .optional()
    .map_err(sql)?
    .filter(|s| s.ended_at.is_none() && s.expires_at > now_micros())
    .ok_or_else(|| missing("live session"))
}

fn revoke_event(id: &str, person: &str) -> NewEvent {
    event("org.session_revoked", id, json!({ "session": id, "person": person }))
}

fn issue_session(db: &Db, body: &Value, actor: &Person) -> Result<Vec<NewEvent>, Rejection> {
    let id = text(body, "session")?;
    if id.len() > 80
        || !id
            .strip_prefix("ses_")
            .is_some_and(|suffix| !suffix.is_empty() && suffix.bytes().all(|b| b.is_ascii_alphanumeric()))
    {
        return Err(invalid("a session ID is ses_ followed by letters and digits"));
    }
    let subject = text(body, "person")?;
    let place = text(body, "place")?;
    let agent = subject.starts_with("agent_");
    let owner = if agent {
        if place != "datacenter" {
            return Err(invalid("agents can only run in the datacenter"));
        }
        db.query_row(
            "SELECT owner_id FROM principal WHERE principal_id=? AND kind='agent' AND state='active'",
            [subject],
            |r| r.get::<_, String>(0),
        )
        .optional()
        .map_err(sql)?
        .ok_or_else(|| missing("active agent"))?
    } else {
        subject.to_owned()
    };
    let (target, state) = person(db, &owner)?;
    let replacement = body["replace"].as_str();
    if actor.id != target.id || (!agent && replacement.is_none()) {
        manages(actor, &target)?;
        if actor.id == target.id {
            return Err(denied("administrators can replace their own session"));
        }
    }
    if state != "active" || target.team == "pending" {
        return Err(rejected("an active account is required to issue a session"));
    }
    if !agent && !matches!(place, "office" | "abroad") {
        return Err(invalid("choose office or abroad for the session"));
    }
    if place == "abroad" && effective_security(&target, &read_groups(db).map_err(sql)?, &read_units(db).map_err(sql)?).office_only {
        return Err(denied("this user can sign in only from the office"));
    }
    let key = text(body, "public_key")?;
    let bad_key = || invalid("provide an uncompressed P-256 public key in hexadecimal");
    let bytes = stack_log::unhex(key).map_err(|_| bad_key())?;
    if bytes.len() != 65 || bytes[0] != 4 || ParsedPublicKey::new(&ECDSA_P256_SHA256_FIXED, &bytes).is_err() {
        return Err(bad_key());
    }
    let key = stack_log::hex(&bytes);
    let exists: bool = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM session WHERE session_id = ? OR lower(public_key) = ?)",
            params![id, key],
            |r| r.get(0),
        )
        .map_err(sql)?;
    if exists {
        return Err(rejected("the session ID or public key is already registered"));
    }
    let mut events = Vec::new();
    if let Some(replace) = replacement {
        let old = session(db, replace)?;
        if old.person != subject || old.place != place {
            return Err(invalid("the session being replaced must belong to the same user and location"));
        }
        events.push(revoke_event(replace, subject));
    }
    events.push(event(
        "org.session_started",
        id,
        json!({ "person": subject, "session": id, "public_key": key, "place": place }),
    ));
    Ok(events)
}

fn revoke_session(db: &Db, body: &Value, actor: &Person) -> Result<NewEvent, Rejection> {
    let id = text(body, "session")?;
    let session = session(db, id)?;
    let (target, _) = person(db, &session.person)?;
    if actor.id != target.id {
        manages(actor, &target)?;
    }
    if session.place == "office" && (actor.id == target.id || target.id == EXECUTIVE) {
        let another: bool = db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM session WHERE person_id = ? AND session_id != ? AND place = 'office'
                AND ended_at IS NULL AND expires_at > ?)",
                params![target.id, id, now_micros()],
                |r| r.get(0),
            )
            .map_err(sql)?;
        if !another {
            return Err(denied("replace the last office session to keep access"));
        }
    }
    Ok(revoke_event(id, &target.id))
}

pub(crate) fn read_groups(db: &Db) -> rusqlite::Result<BTreeMap<String, Group>> {
    let mut stmt = db.prepare("SELECT group_id, slug, name, description, mail_blocked, office_only FROM org_group ORDER BY group_id")?;
    let mut groups = stmt
        .query_map([], |r| {
            let id: String = r.get(0)?;
            let slug: String = r.get(1)?;
            Ok((
                id.clone(),
                Group {
                    id,
                    email: format!("group-{slug}@{MAIL_DOMAIN}"),
                    slug,
                    name: r.get(2)?,
                    description: r.get(3)?,
                    mail_blocked: r.get(4)?,
                    office_only: r.get(5)?,
                    members: Vec::new(),
                },
            ))
        })?
        .collect::<rusqlite::Result<BTreeMap<_, _>>>()?;
    let mut stmt = db.prepare("SELECT group_id, person_id FROM group_member ORDER BY group_id, person_id")?;
    for row in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
        let (group, person) = row?;
        if let Some(group) = groups.get_mut(&group) {
            group.members.push(person);
        }
    }
    Ok(groups)
}

pub(crate) fn read_units(db: &Db) -> rusqlite::Result<BTreeMap<String, Unit>> {
    db.prepare("SELECT unit_id, name, parent, mail_blocked, office_only FROM org_unit")?
        .query_map([], |r| {
            let unit = Unit { id: r.get(0)?, name: r.get(1)?, parent: r.get(2)?, mail_blocked: r.get(3)?, office_only: r.get(4)? };
            Ok((unit.id.clone(), unit))
        })?
        .collect()
}

fn security(body: &Value) -> Result<Security, Rejection> {
    Ok(Security {
        mail_blocked: body["mail_blocked"].as_bool().ok_or_else(|| invalid("mail_blocked must be true or false"))?,
        office_only: body["office_only"].as_bool().ok_or_else(|| invalid("office_only must be true or false"))?,
    })
}

fn change_unit(db: &Db, body: &Value, actor: &Person) -> Result<NewEvent, Rejection> {
    let id = text(body, "unit")?;
    let units = read_units(db).map_err(sql)?;
    let unit = units.get(id).ok_or_else(|| missing("organizational unit"))?;
    let Security { mail_blocked, office_only } = security(body)?;
    // Check the entire subtree, including administrators who could be restored.
    let relaxes = (unit.mail_blocked && !mail_blocked) || (unit.office_only && !office_only);
    let mut stmt = db.prepare("SELECT attrs FROM principal WHERE kind = 'person' AND state != 'ended'").map_err(sql)?;
    for row in stmt.query_map([], |r| r.get::<_, String>(0)).map_err(sql)? {
        let target = Person::read(&row.map_err(sql)?).map_err(|e| rejected(e.to_string()))?;
        if (target.id != actor.id || relaxes) && lineage(&units, &target.ou).any(|u| u.id == id) {
            manages(actor, &target)?;
        }
    }
    if mail_blocked == unit.mail_blocked && office_only == unit.office_only {
        return Err(rejected("the unit's security settings are unchanged"));
    }
    Ok(event("org.unit_security_changed", id, json!({ "unit": id, "mail_blocked": mail_blocked, "office_only": office_only })))
}

fn create_group(db: &Db, body: &Value) -> Result<Option<NewEvent>, Rejection> {
    let slug = slug(body)?;
    let id = format!("group_{slug}");
    let exists: bool = db
        .query_row("SELECT EXISTS(SELECT 1 FROM org_group WHERE group_id = ?)", [&id], |r| r.get(0))
        .map_err(sql)?;
    if exists {
        return Ok(None);
    }
    let name = required_text(text(body, "name")?, "name")?;
    let description = body["description"].as_str().unwrap_or_default().trim();
    if name.chars().count() > 100 || description.chars().count() > 250 {
        return Err(invalid("group name or description is too long"));
    }
    Ok(Some(event(
        "org.group_created",
        &id,
        json!({
            "id": id, "slug": slug, "name": name, "description": description, "email": format!("group-{slug}@{MAIL_DOMAIN}"),
            "mail_blocked": body["mail_blocked"].as_bool().unwrap_or(false), "office_only": body["office_only"].as_bool().unwrap_or(false),
        }),
    )))
}

/// The setup command bypasses the public manifest. Limit it to fresh,
/// unrestricted groups and never add members to a group an admin already owns.
pub(crate) fn seed_groups(db: &Db, body: &Value) -> Result<Vec<NewEvent>, Rejection> {
    let mut created = BTreeSet::new();
    let mut events = Vec::new();
    for group in body["groups"].as_array().ok_or_else(|| invalid("provide a list of groups"))? {
        let fields = group.as_object().ok_or_else(|| invalid("provide group details"))?;
        if fields.keys().any(|key| !matches!(key.as_str(), "slug" | "name" | "description" | "members")) {
            return Err(invalid("unexpected sample group field"));
        }
        text(group, "description")?;
        let Some(new) = create_group(db, group)? else { continue };
        let id = new.object.clone();
        if !created.insert(id.clone()) {
            return Err(invalid("duplicate sample group"));
        }
        events.push(new);
        let mut seen = BTreeSet::new();
        for member in group["members"].as_array().ok_or_else(|| invalid("provide group members"))? {
            let member = member.as_str().filter(|s| s.starts_with("person_") && s.len() <= 80)
                .ok_or_else(|| invalid("provide a person ID"))?;
            if !seen.insert(member) {
                continue;
            }
            match person(db, member) {
                Ok((p, state)) if state == "active" && p.team != "pending" => {
                    events.push(event("org.group_member_added", &id, json!({ "group": id, "person": member })));
                }
                Err(e) if e.code != "not_found" => return Err(e),
                _ => {}
            }
        }
    }
    Ok(events)
}

fn change_group(db: &Db, cmd: &Command, actor: &Person) -> Result<NewEvent, Rejection> {
    let body = &cmd.body;
    let id = text(body, "group")?;
    let group = read_groups(db).map_err(sql)?.remove(id).ok_or_else(|| missing("group"))?;
    if cmd.name == "org.update_group" {
        let name = required_text(body["name"].as_str().unwrap_or(&group.name), "name")?;
        let description = body["description"].as_str().unwrap_or(&group.description).trim();
        let mail_blocked = body["mail_blocked"].as_bool().unwrap_or(group.mail_blocked);
        let office_only = body["office_only"].as_bool().unwrap_or(group.office_only);
        let relaxes = (group.mail_blocked && !mail_blocked) || (group.office_only && !office_only);
        if mail_blocked != group.mail_blocked || office_only != group.office_only {
            for member in &group.members {
                let (target, _) = person(db, member)?;
                if actor.id != target.id || relaxes {
                    manages(actor, &target)?;
                }
            }
        }
        if name == group.name && description == group.description && mail_blocked == group.mail_blocked && office_only == group.office_only
        {
            return Err(rejected("the group is unchanged"));
        }
        return Ok(event(
            "org.group_updated",
            id,
            json!({
                "id": id, "slug": group.slug, "name": name, "description": description, "email": group.email,
                "mail_blocked": mail_blocked, "office_only": office_only,
            }),
        ));
    }
    let member = text(body, "person")?;
    if (group.office_only || group.mail_blocked) && (actor.id != member || cmd.name == "org.remove_group_member") {
        manages(actor, &person(db, member)?.0)?;
    }
    let has_member = group.members.iter().any(|p| p == member);
    let kind = match cmd.name.as_str() {
        "org.add_group_member" if !has_member => {
            let (p, state) = person(db, member)?;
            if state != "active" || p.team == "pending" {
                return Err(rejected("only active, enrolled people can join groups"));
            }
            "org.group_member_added"
        }
        "org.remove_group_member" if has_member => "org.group_member_removed",
        _ => return Err(rejected("the group membership is unchanged")),
    };
    Ok(event(kind, id, json!({ "group": id, "person": member })))
}

pub(crate) fn decide(db: &Db, cmd: &Command) -> Result<Vec<NewEvent>, Rejection> {
    let actor = admin(db, &cmd.actor)?;
    let body = &cmd.body;
    let event = match cmd.name.as_str() {
        "org.create_user" => create_user(db, body, &actor)?,
        "org.update_user" | "org.suspend_user" | "org.restore_user" | "org.set_user_security" => change_user(db, cmd, &actor)?,
        "org.issue_session" => return issue_session(db, body, &actor),
        "org.revoke_session" => revoke_session(db, body, &actor)?,
        "org.set_unit_security" => change_unit(db, body, &actor)?,
        "org.create_group" => create_group(db, body)?.ok_or_else(|| rejected("this group ID is already in use"))?,
        "org.update_group" | "org.add_group_member" | "org.remove_group_member" => change_group(db, cmd, &actor)?,
        _ => return Err(invalid("no such command")),
    };
    Ok(vec![event])
}
