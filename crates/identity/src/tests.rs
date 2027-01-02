use super::*;
use aws_lc_rs::signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair};
use rusqlite::Connection;
use stack_cell::{Guard, Mode, now_micros};
use stack_policy::Session;
use std::rc::Rc;

struct Fixture {
    org: Org,
    db: Db,
    guard: Guard,
    events: Vec<Event>,
}

impl Fixture {
    fn empty() -> Self {
        let org = Org::default();
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys = ON").unwrap();
        db.execute_batch(org.schema()).unwrap();
        let guard = Guard::install(&mut db, org.tables()).unwrap();
        Self { org, db: Rc::new(db), guard, events: Vec::new() }
    }

    fn seeded() -> Self {
        let mut org = Self::empty();
        let p = |id, team| {
            json!({
                "id": id, "name": id, "title": team, "team": team, "approval_limit": 0, "cost_center": "platform",
            })
        };
        org.command(
            SETUP,
            "org.found",
            json!({
                "policy": { "version": 1, "schema": include_str!("../../../policy/schema.cedarschema"),
                    "live": include_str!("../../../policy/live.cedar") },
                "people": [p("person_victoria", "exec"), p("person_sam", "it"), p("person_ada", "eng"), p("person_mina", "pending")],
                "agents": [{ "id": "agent_pip", "name": "Pip", "title": "Assistant", "owner": "person_ada", "scope": [], "per_second": 3 }],
            }),
        );
        org
    }

    fn try_command(&mut self, actor: &str, name: &str, body: Value) -> Result<(), Rejection> {
        let cmd = Command { actor: actor.into(), name: name.into(), body, id: "cmd_test".into(), on_behalf_of: None };
        let events = self.guard.with(Mode::Read, || self.org.decide(&self.db, &cmd))?;
        for e in events {
            let ordinal = self.events.len() as i64 + 1;
            let now = now_micros();
            let event = Event {
                id: format!("evt_{ordinal}"),
                ordinal,
                kind: e.kind,
                version: 1,
                object: e.object,
                actor: actor.into(),
                recorded_at: now,
                effective_at: now,
                payload: e.payload,
            };
            self.apply(&event);
            self.events.push(event);
        }
        Ok(())
    }

    fn command(&mut self, actor: &str, name: &str, body: Value) {
        self.try_command(actor, name, body).unwrap();
    }

    fn apply(&mut self, event: &Event) {
        self.guard.with(Mode::Write, || self.org.apply(&self.db, event)).unwrap();
    }

    fn query(&mut self, name: &str) -> Value {
        serde_json::from_str(&self.guard.with(Mode::Read, || self.org.answer(&self.db, name, "{}")).unwrap()).unwrap()
    }

    fn directory(&self) -> Directory {
        Directory::read(&self.db).unwrap().unwrap()
    }
}

fn office() -> Session {
    Session { now: 0, device_attested: true, has_job: false, verified_age: 0, policy_age: 0, place: "office".into(), recent: 0, cost: 0 }
}

fn enrollment(person: &str, id: &str, place: &str) -> Value {
    let key = EcdsaKeyPair::generate(&ECDSA_P256_SHA256_FIXED_SIGNING).unwrap();
    json!({ "person": person, "session": id, "place": place, "public_key": stack_log::hex(key.public_key().as_ref()) })
}

#[test]
fn unit_membership_includes_ancestors_without_changing_roles() {
    let mut f = Fixture::seeded();
    let units = f.query("org.units");
    let unit = |id: &str| units.as_array().unwrap().iter().find(|u| u["id"] == id).unwrap();
    assert_eq!(unit("ou_halden")["parent"], Value::Null);
    assert_eq!(unit("ou_sales")["parent"], "ou_commercial");
    assert_eq!(unit("ou_marketing")["parent"], "ou_commercial");
    assert_eq!(unit("ou_commercial")["parent"], "ou_halden");
    let people = f.query("org.people");
    assert!(people.as_array().unwrap().iter().any(|p| p["id"] == "person_mina" && p["ou"] == "ou_pending"));
    f.command("person_sam", "org.grant", json!({ "person": "person_mina", "evidence": "hire" }));
    let new = |ou| json!({ "slug": "eli", "name": "Eli", "title": "Analyst", "team": "finance", "cost_center": "finance", "ou": ou });
    for value in ["exec", "group_ops", "ou_halden", "ou_pending", "ou_unknown"] {
        assert_eq!(f.try_command("person_sam", "org.create_user", new(value)).unwrap_err().code, "invalid");
    }
    f.command("person_sam", "org.create_user", new("ou_exec"));
    let org = f.directory();
    let cell = json!({ "type": "Cell", "id": "org" });
    assert_eq!(org.person("person_mina").unwrap().ou, "ou_eng");
    assert!(!org.engine.ask("person_eli", "manage_directory", &cell, &office()).unwrap().allow);
    let move_to = |ou| json!({ "person": "person_eli", "ou": ou });
    assert_eq!(f.try_command("person_sam", "org.update_user", move_to("ou_commercial")).unwrap_err().code, "invalid");
    f.command("person_sam", "org.update_user", move_to("ou_sales"));
    f.command("person_sam", "org.update_user", json!({ "person": "person_eli", "name": "Eli Park" }));
    let member = |org: &Directory, id: &str| {
        let channel = json!({
            "type": "Channel", "id": "chan_demo",
            "attrs": { "open": false, "teams": [{ "__entity": { "type": "Team", "id": id } }], "people": [], "agents": [] },
        });
        org.engine.ask("person_eli", "view_channel", &channel, &office()).unwrap().allow
    };
    let moved = f.directory();
    for id in ["finance", "ou_sales", "ou_commercial", "ou_halden"] {
        assert!(member(&moved, id), "{id}");
    }
    for id in ["sales", "ou_marketing", "ou_exec", "ou_finance"] {
        assert!(!member(&moved, id), "{id}");
    }
    f.command("person_sam", "org.update_user", json!({ "person": "person_eli", "team": "eng" }));
    let changed = f.directory();
    assert_eq!(changed.person("person_eli").unwrap().ou, "ou_eng");
    assert!(!member(&changed, "ou_commercial"));
}

#[test]
fn only_executives_can_lift_an_administrators_inherited_restrictions() {
    let mut f = Fixture::seeded();
    let it = |blocked| json!({ "unit": "ou_it", "mail_blocked": blocked, "office_only": false });
    f.command("person_victoria", "org.set_unit_security", it(true));
    assert_eq!(f.try_command("person_sam", "org.set_unit_security", it(false)).unwrap_err().code, "denied");
    f.command("person_victoria", "org.set_unit_security", it(false));
    f.command("person_sam", "org.create_group", json!({ "slug": "teamx", "name": "Team X" }));
    let member = json!({ "person": "person_sam", "group": "group_teamx" });
    f.command("person_sam", "org.add_group_member", member.clone());
    f.command("person_victoria", "org.update_group", json!({ "group": "group_teamx", "office_only": true }));
    let remove = json!({ "group": "group_teamx", "office_only": false });
    assert_eq!(f.try_command("person_sam", "org.update_group", remove).unwrap_err().code, "denied");
    assert_eq!(f.try_command("person_sam", "org.remove_group_member", member.clone()).unwrap_err().code, "denied");
    assert!(f.directory().office_only("person_sam"));
    f.command("person_victoria", "org.remove_group_member", member);
    assert!(!f.directory().office_only("person_sam"));
}

#[test]
fn inherited_restrictions_follow_people_and_agents_and_replay() {
    let mut f = Fixture::seeded();
    let set = "org.set_unit_security";
    let flags = |unit, mail, office| json!({ "unit": unit, "mail_blocked": mail, "office_only": office });
    let root = flags("ou_halden", true, false);
    assert_eq!(f.try_command("person_sam", set, root.clone()).unwrap_err().code, "denied");
    assert_eq!(f.try_command("person_ada", set, root.clone()).unwrap_err().code, "denied");
    assert_eq!(f.try_command("person_sam", set, flags("ou_fake", false, true)).unwrap_err().code, "not_found");
    assert_eq!(f.try_command("person_sam", set, json!({ "unit": "ou_finance", "office_only": true })).unwrap_err().code, "invalid");
    f.command("person_victoria", set, root.clone());
    assert_eq!(f.try_command("person_victoria", set, root).unwrap_err().code, "rejected");
    f.command("person_sam", set, flags("ou_technology", false, true));
    let audit = f.query("org.audit");
    assert_eq!(audit[0]["type"], "org.unit_security_changed");
    assert_eq!(audit[0]["object"], "ou_technology");
    assert_eq!(audit[0]["actor"], "person_sam");
    let org = f.directory();
    assert!(org.mail_blocked("person_ada") && org.office_only("person_ada"));
    assert!(org.mail_blocked("agent_pip") && org.office_only("agent_pip"));
    assert!(!org.office_only("person_victoria"));
    let people = f.query("org.people");
    let ada = people.as_array().unwrap().iter().find(|p| p["id"] == "person_ada").unwrap();
    assert_eq!(ada["effective_mail_blocked"], true);
    assert_eq!(ada["effective_office_only"], true);
    assert_eq!(ada["office_only"], false);
    let mail = json!({ "type": "Exchange", "id": "exch_demo", "attrs": {
        "owner": { "__entity": stack_policy::principal("person_ada") }, "channel": "email", "endpoint": "marta@oriel.test",
    }});
    assert!(!org.engine.ask("person_ada", "exchange", &mail, &office()).unwrap().allow);
    assert_eq!(
        f.try_command("person_sam", "org.issue_session", enrollment("person_ada", "ses_abroad", "abroad")).unwrap_err().code,
        "denied"
    );
    f.command("person_sam", "org.create_group", json!({ "slug": "ops", "name": "Operations", "mail_blocked": true }));
    f.command("person_sam", "org.add_group_member", json!({ "person": "person_ada", "group": "group_ops" }));
    f.command("person_victoria", set, flags("ou_halden", false, false));
    f.command("person_sam", "org.update_user", json!({ "person": "person_ada", "ou": "ou_sales" }));
    let moved = f.directory();
    assert!(moved.mail_blocked("agent_pip") && !moved.office_only("agent_pip"));
    let mut replay = Fixture::empty();
    for event in &f.events {
        replay.apply(event);
    }
    for query in ["org.people", "org.groups", "org.units", "org.audit"] {
        assert_eq!(f.query(query), replay.query(query));
    }
}

#[test]
fn setup_only_seeds_new_groups_with_enrolled_people() {
    let mut f = Fixture::seeded();
    f.command("person_sam", "org.create_group", json!({ "slug": "ops", "name": "Private" }));
    f.command("person_sam", "org.suspend_user", json!({ "person": "person_ada" }));
    let seed = "org.seed_groups";
    let body = json!({ "groups": [
        { "slug": "ops", "name": "Operations", "description": "", "members": ["person_sam"] },
        { "slug": "events", "name": "Events", "description": "Planning",
          "members": ["person_ada", "person_mina", "person_unknown", "person_sam", "person_sam"] },
    ] });
    assert_eq!(f.try_command("person_victoria", seed, body.clone()).unwrap_err().code, "denied");
    let mut invalid = body.clone();
    invalid["groups"][1]["mail_blocked"] = json!(true);
    assert_eq!(f.try_command(SETUP, seed, invalid).unwrap_err().code, "invalid");
    f.command(SETUP, seed, body.clone());
    let org = f.directory();
    assert_eq!(org.sample_groups, BTreeSet::from(["group_events".into()]));
    assert_eq!(org.groups["group_ops"].name, "Private");
    assert!(org.groups["group_ops"].members.is_empty());
    assert_eq!(org.groups["group_events"].members, ["person_sam"]);
    f.command("person_sam", "org.remove_group_member", json!({ "group": "group_events", "person": "person_sam" }));
    let audit = f.query("org.audit");
    f.command(SETUP, seed, body);
    assert_eq!(audit, f.query("org.audit"));
}

#[test]
fn directory_roles_and_groups_change_independently_and_replay() {
    let mut f = Fixture::seeded();
    let new = |team| json!({ "slug": "eli", "name": "Eli", "title": "Analyst", "team": team, "cost_center": "finance" });
    assert_eq!(f.try_command("person_ada", "org.create_user", new("finance")).unwrap_err().code, "denied");
    assert_eq!(f.try_command("person_sam", "org.create_user", new("it")).unwrap_err().code, "denied");
    f.command("person_sam", "org.create_user", new("finance"));
    let update = json!({ "person": "person_eli", "name": "Eli Park", "approval_limit": 1_000 });
    f.command("person_sam", "org.update_user", update);
    assert_eq!(
        f.try_command("person_sam", "org.update_user", json!({ "person": "person_sam", "team": "exec" })).unwrap_err().code,
        "denied"
    );
    assert_eq!(
        f.try_command("person_sam", "org.update_user", json!({ "person": "person_mina", "team": "eng" })).unwrap_err().code,
        "denied"
    );
    assert_eq!(f.try_command("person_sam", "org.suspend_user", json!({ "person": "person_victoria" })).unwrap_err().code, "denied");
    assert_eq!(f.try_command("person_sam", "org.create_group", json!({ "slug": "ops", "name": "   " })).unwrap_err().code, "invalid");
    f.command("person_sam", "org.create_group", json!({ "slug": "ops", "name": "Operations", "office_only": true }));
    let channel = json!({
        "type": "Channel", "id": "chan_group_ops",
        "attrs": { "open": false, "teams": [{ "__entity": { "type": "Team", "id": "group_ops" } }], "people": [], "agents": [] },
    });
    let allowed = |f: &Fixture| f.directory().engine.ask("person_eli", "view_channel", &channel, &office()).unwrap().allow;
    let membership = json!({ "group": "group_ops", "person": "person_eli" });
    assert!(!allowed(&f));
    f.command("person_sam", "org.add_group_member", membership.clone());
    assert!(allowed(&f));
    f.command("person_sam", "org.update_group", json!({ "group": "group_ops", "mail_blocked": true }));
    let org = f.directory();
    let eli = org.person("person_eli").unwrap();
    assert_eq!((&*eli.email, &*eli.name, eli.approval_limit), ("eli@halden.test", "Eli Park", 1_000));
    assert_eq!(org.group("group_ops").unwrap().email, "group-ops@halden.test");
    assert!(org.office_only("person_eli") && org.mail_blocked("person_eli"));
    assert!(!eli.office_only && !eli.mail_blocked);
    let people = f.query("org.people");
    let row = people.as_array().unwrap().iter().find(|p| p["id"] == "person_eli").unwrap();
    assert_eq!(row["mail_blocked"], false);
    assert_eq!(row["effective_mail_blocked"], true);
    assert_eq!(
        f.try_command("person_sam", "org.issue_session", enrollment("person_eli", "ses_groupabroad", "abroad")).unwrap_err().code,
        "denied"
    );
    let mail = json!({ "type": "Exchange", "id": "exch_demo", "attrs": {
        "owner": { "__entity": stack_policy::principal("person_eli") }, "channel": "email", "endpoint": "marta@oriel.test",
    }});
    assert!(!org.engine.ask("person_eli", "exchange", &mail, &office()).unwrap().allow);
    f.command("person_sam", "org.remove_group_member", membership);
    assert!(!allowed(&f));
    let removed = f.directory();
    assert!(!removed.office_only("person_eli") && !removed.mail_blocked("person_eli"));
    assert!(removed.engine.ask("person_eli", "exchange", &mail, &office()).unwrap().allow);

    let mut replay = Fixture::empty();
    for event in &f.events {
        replay.apply(event);
    }
    for query in ["org.people", "org.groups", "org.sessions", "org.audit"] {
        assert_eq!(f.query(query), replay.query(query));
    }
    let cell = json!({ "type": "Cell", "id": "org" });
    assert!(org.engine.ask("person_sam", "view_directory_security", &cell, &office()).unwrap().allow);
    assert!(!org.engine.ask("person_eli", "view_directory_security", &cell, &office()).unwrap().allow);
    assert!(
        !org.engine.ask("person_sam", "view_directory_security", &cell, &Session { place: "abroad".into(), ..office() }).unwrap().allow
    );
    assert!(!org.engine.ask("person_sam", "view_directory_security", &cell, &Session { policy_age: 6, ..office() }).unwrap().allow);
}

#[test]
fn session_rotation_suspension_and_security() {
    let mut f = Fixture::seeded();
    let first = enrollment("person_ada", "ses_first", "office");
    let key = first["public_key"].as_str().unwrap().to_string();
    f.command("person_sam", "org.issue_session", first);
    let mut bad = enrollment("person_ada", "ses_bad", "office");
    bad["public_key"] = json!(format!("04{}", "00".repeat(64)));
    assert_eq!(f.try_command("person_sam", "org.issue_session", bad).unwrap_err().code, "invalid");
    let peer = enrollment("person_victoria", "ses_exec", "office");
    assert_eq!(f.try_command("person_sam", "org.issue_session", peer).unwrap_err().code, "denied");

    let mut replacement = enrollment("person_ada", "ses_replacement", "office");
    replacement["replace"] = json!("ses_first");
    f.command("person_sam", "org.issue_session", replacement);
    let started = f.directory();
    assert!(!started.sessions.contains_key("ses_first") && started.sessions.contains_key("ses_replacement"));
    assert_eq!(f.query("org.sessions").as_array().unwrap().len(), 2);
    assert!(!f.query("org.sessions").to_string().contains(&key));
    assert!(!f.query("org.audit").to_string().contains(&key));
    f.command("person_sam", "org.set_user_security", json!({ "person": "person_ada", "mail_blocked": true, "office_only": true }));
    let secured = f.directory();
    assert!(secured.mail_blocked("person_ada") && secured.mail_blocked("agent_pip") && secured.office_only("agent_pip"));
    assert_eq!(
        f.try_command("person_sam", "org.issue_session", enrollment("person_ada", "ses_abroad", "abroad")).unwrap_err().code,
        "denied"
    );

    f.command(SETUP, "org.start_session", enrollment("agent_pip", "ses_worker", "datacenter"));
    f.command("person_sam", "org.suspend_user", json!({ "person": "person_ada" }));
    let suspended = f.directory();
    assert!(!suspended.active("person_ada"));
    assert!(!suspended.sessions.contains_key("ses_replacement") && !suspended.sessions.contains_key("ses_worker"));
    f.command("person_sam", "org.restore_user", json!({ "person": "person_ada" }));
    let restored = f.directory();
    assert!(restored.active("person_ada") && restored.sessions.is_empty());
}
