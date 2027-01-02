//! `policy`: may this principal do this, to this, now? (spec section 5.2)

use anyhow::{Context as _, Result, anyhow, ensure};
use cedar_policy::{
    ActionConstraint, Authorizer, Context, Decision, Effect, Entities, Entity, EntityUid, Policy, PolicySet, PrincipalConstraint, Request,
    ResourceConstraint, Schema, ValidationMode, Validator,
};
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet, HashMap};

pub struct Engine {
    pub version: i64,
    schema: Schema,
    policies: PolicySet,
    /// Each policy on its own, to say which ones a request met.
    rules: Vec<Rule>,
    /// Everyone and everything `org` knows about, by type and ID.
    known: HashMap<String, Value>,
    /// Each principal with its teams and, for an agent, its person. A request needs nobody else.
    near: HashMap<String, Entities>,
}

/// What `policy` needs to know about a request besides who, what and which object.
#[derive(Clone, Debug)]
pub struct Session {
    pub now: i64, // seconds
    pub device_attested: bool,
    pub has_job: bool,
    pub verified_age: i64,
    pub policy_age: i64,
    /// Where the session was started.
    pub place: String,
    /// Changes the principal made in this cell in the last second.
    pub recent: i64,
    /// What the command measures out, if it does.
    pub amount: i64,
    pub unit: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct Answer {
    pub allow: bool,
    /// The policies that decided it. Empty when nothing allowed it.
    pub because: Vec<String>,
}

/// One policy, in the form a person can look through.
#[derive(Clone, Debug, Serialize)]
pub struct Outline {
    pub id: String,
    pub forbids: bool,
    pub kind: String,
    pub about: String,
    pub principal: Option<String>,
    pub resource: Option<String>,
    pub actions: BTreeSet<String>,
    pub teams: BTreeSet<String>,
    pub apps: BTreeSet<String>,
    pub text: String,
}
struct Rule {
    outline: Outline,
    alone: PolicySet,
}

/// Splits `person_ada` into its Cedar type and ID.
pub fn principal(id: &str) -> Value {
    let kind = match id.split('_').next() {
        Some("service") => "Service",
        Some("agent") => "Agent",
        _ => "Person",
    };
    json!({ "type": kind, "id": id })
}

fn uid(v: &Value) -> Result<EntityUid> {
    Ok(EntityUid::from_json(v.clone())?)
}
fn key(v: &Value) -> String {
    format!("{}::{}", v["type"].as_str().unwrap_or_default(), v["id"].as_str().unwrap_or_default())
}
fn name(e: &EntityUid) -> String {
    let id: &str = e.id().as_ref();
    id.into()
}

/// Every action, with the groups it belongs to.
fn actions(schema: &Schema) -> Result<BTreeMap<String, BTreeSet<String>>> {
    let all = schema.action_entities()?;
    let ids: Vec<EntityUid> = all.iter().map(|e| e.uid()).collect();
    Ok(ids.iter().map(|a| (name(a), ids.iter().filter(|g| all.is_ancestor_of(g, a)).map(name).collect())).collect())
}

fn mentions(v: &Value, teams: &mut BTreeSet<String>, apps: &mut BTreeSet<String>) {
    match v {
        Value::Object(o) => {
            if let (Some("Team"), Some(id)) = (o.get("type").and_then(Value::as_str), o.get("id").and_then(Value::as_str)) {
                teams.insert(id.into());
            }
            o.values().for_each(|v| mentions(v, teams, apps));
        }
        Value::Array(a) => a.iter().for_each(|v| mentions(v, teams, apps)),
        Value::String(s) if s.starts_with("app_") => drop(apps.insert(s.clone())),
        _ => {}
    }
}

fn outline(p: &Policy, groups: &BTreeMap<String, BTreeSet<String>>) -> Result<Outline> {
    let note = |k: &str| p.annotation(k).map(String::from).with_context(|| format!("every policy needs an @{k}"));
    let covers = |given: &[EntityUid]| {
        let given: BTreeSet<String> = given.iter().map(name).collect();
        // A group stands for the actions in it, so only those are listed.
        let member = |a: &String, g: &BTreeSet<String>| given.contains(a) || g.iter().any(|g| given.contains(g));
        groups.iter().filter(|(a, g)| !g.is_empty() && member(a, g)).map(|(a, _)| a.clone()).collect()
    };
    let (mut teams, mut apps) = Default::default();
    mentions(&p.to_json()?, &mut teams, &mut apps);
    Ok(Outline {
        id: note("id")?,
        forbids: p.effect() == Effect::Forbid,
        kind: note("kind")?,
        about: note("about")?,
        principal: match p.principal_constraint() {
            PrincipalConstraint::Is(t) | PrincipalConstraint::IsIn(t, _) => Some(t.to_string()),
            PrincipalConstraint::Eq(e) => Some(e.type_name().to_string()),
            _ => None,
        },
        resource: match p.resource_constraint() {
            ResourceConstraint::Is(t) | ResourceConstraint::IsIn(t, _) => Some(t.to_string()),
            ResourceConstraint::Eq(e) => Some(e.type_name().to_string()),
            _ => None,
        },
        actions: match p.action_constraint() {
            ActionConstraint::Any => groups.iter().filter(|(_, g)| !g.is_empty()).map(|(a, _)| a.clone()).collect(),
            ActionConstraint::In(list) => covers(&list),
            ActionConstraint::Eq(a) => covers(&[a]),
        },
        teams,
        apps,
        text: p.to_string(),
    })
}

fn rules(schema: &Schema, live: &str) -> Result<Vec<(Outline, Policy)>> {
    let groups = actions(schema)?;
    let parsed: PolicySet = live.parse().map_err(|e| anyhow!("{e}"))?;
    // Name each policy after its @id, so that a denial can say which one it was.
    let named = parsed.policies().map(|p| {
        let o = outline(p, &groups)?;
        let id = o.id.parse()?;
        Ok((o, p.new_id(id)))
    });
    named.collect()
}

/// The policies as a list, for anyone who wants to read them.
pub fn outlines(schema: &str, live: &str) -> Result<Vec<Outline>> {
    let (schema, _) = Schema::from_cedarschema_str(schema).map_err(|e| anyhow!("{e}"))?;
    Ok(rules(&schema, live)?.into_iter().map(|(o, _)| o).collect())
}

impl Engine {
    pub fn load(version: i64, schema: &str, live: &str, entities: Value) -> Result<Engine> {
        let (schema, _) = Schema::from_cedarschema_str(schema).map_err(|e| anyhow!("{e}"))?;
        let mut policies = PolicySet::new();
        let mut all = Vec::new();
        for (outline, p) in rules(&schema, live)? {
            policies.add(p.clone())?;
            all.push(Rule { outline, alone: PolicySet::from_policies([p])? });
        }
        let checked = Validator::new(schema.clone()).validate(&policies, ValidationMode::Strict);
        ensure!(checked.validation_passed(), "{checked}");
        let known: HashMap<String, Value> = entities.as_array().into_iter().flatten().map(|e| (key(&e["uid"]), e.clone())).collect();
        let mut near = HashMap::new();
        for (id, e) in known.iter().filter(|(id, _)| !id.starts_with("Team::")) {
            let mut list = vec![e];
            let mut at = 0;
            while at < list.len() {
                let e = list[at];
                let owner = &e["attrs"]["owner"]["__entity"];
                for other in e["parents"].as_array().into_iter().flatten().chain([owner]).filter_map(|r| known.get(&key(r))) {
                    if !list.contains(&other) {
                        list.push(other);
                    }
                }
                at += 1;
            }
            near.insert(id.clone(), Entities::from_json_value(json!(list), Some(&schema))?);
        }
        Ok(Engine { version, schema, policies, rules: all, known, near })
    }

    /// `resource` is `{"type", "id", "attrs"}`. Unknown principals and bad attributes are errors, never "allow".
    fn request(&self, who: &str, action: &str, resource: &Value, s: &Session) -> Result<(Request, Entities)> {
        let r = json!({ "type": resource["type"], "id": resource["id"] });
        let action = uid(&json!({ "type": "Action", "id": action }))?;
        let context = json!({
            "now": s.now, "has_job": s.has_job, "device_attested": s.device_attested, "verified_age": s.verified_age, "policy_age": s.policy_age,
            "place": s.place, "recent": s.recent, "amount": s.amount, "unit": s.unit,
        });
        let context = Context::from_json_value(context, Some((&self.schema, &action)))?;
        let request = Request::new(uid(&principal(who))?, action, uid(&r)?, context, Some(&self.schema))?;
        let mut entities = self.near.get(&key(&principal(who))).context("no such principal")?.clone();
        if entities.get(&uid(&r)?).is_none() {
            let entity = match self.known.get(&key(&r)) {
                Some(e) => json!({ "uid": e["uid"], "attrs": e["attrs"], "parents": [] }),
                None => json!({ "uid": r, "attrs": resource.get("attrs").unwrap_or(&json!({})), "parents": [] }),
            };
            entities = entities.add_entities([Entity::from_json_value(entity, Some(&self.schema))?], Some(&self.schema))?;
        }
        Ok((request, entities))
    }

    fn decide(request: &Request, policies: &PolicySet, entities: &Entities) -> Result<Answer> {
        let answer = Authorizer::new().is_authorized(request, policies, entities);
        if let Some(e) = answer.diagnostics().errors().next() {
            return Err(anyhow!("{e}"));
        }
        let mut because: Vec<String> = answer.diagnostics().reason().map(|p| p.to_string()).collect();
        because.sort();
        Ok(Answer { allow: answer.decision() == Decision::Allow, because })
    }

    pub fn ask(&self, who: &str, action: &str, resource: &Value, s: &Session) -> Result<Answer> {
        let (request, entities) = self.request(who, action, resource, s)?;
        Engine::decide(&request, &self.policies, &entities)
    }

    /// Every policy that bears on this request, and whether its conditions were met. A `forbid` that's
    /// met stops the request; one that isn't is a check passed.
    pub fn each(&self, who: &str, action: &str, resource: &Value, s: &Session) -> Result<Vec<Value>> {
        let (request, entities) = self.request(who, action, resource, s)?;
        let (p, r) = (principal(who), &resource["type"]);
        let fits = |want: &Option<String>, got: &Value| want.as_deref().is_none_or(|w| Some(w) == got.as_str());
        let bears = |o: &Outline| o.actions.contains(action) && fits(&o.principal, &p["type"]) && fits(&o.resource, r);
        let checked = self.rules.iter().filter(|r| bears(&r.outline)).map(|r| {
            let met = !Engine::decide(&request, &r.alone, &entities)?.because.is_empty();
            Ok(json!({ "id": r.outline.id, "about": r.outline.about, "kind": r.outline.kind, "forbids": r.outline.forbids, "met": met }))
        });
        checked.collect()
    }
}

/// Which labels a node may still show when its copy of the rules is `age` seconds old.
pub fn readable(label: &str, age: i64) -> bool {
    match label {
        "public" => true,
        "internal" | "confidential" => age <= 3600,
        _ => age <= 5,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn engine() -> Engine {
        let person = |id: &str, cc: &str, limit: i64, team: &str| {
            json!({ "uid": principal(id), "attrs": { "cost_center": cc, "approval_limit": limit },
                    "parents": [{ "type": "Team", "id": team }] })
        };
        let team = |id: &str| json!({ "uid": { "type": "Team", "id": id }, "attrs": {}, "parents": [] });
        let entities = json!([
            person("person_ada", "platform", 0, "eng"), person("person_grace", "platform", 1_000_000, "eng"),
            person("person_mei", "finance", 5_000_000, "finance"), person("person_sam", "it", 0, "it"),
            team("eng"), team("finance"), team("it"),
        ]);
        Engine::load(1, include_str!("../../../policy/schema.cedarschema"), include_str!("../../../policy/live.cedar"), entities).unwrap()
    }

    #[test]
    fn purchase_orders() {
        let e = engine();
        let po = |by: &str, amount: i64| {
            json!({ "type": "PurchaseOrder", "id": "po_1",
                    "attrs": { "requested_by": { "__entity": principal(by) }, "cost_center": "platform", "amount": amount } })
        };
        let ok = Session { now: 0, has_job: false, device_attested: true, verified_age: 0, policy_age: 5, place: "office".into(), recent: 0, amount: 0, unit: String::new() };
        let ask = |who, what, on: &Value, s: &Session| {
            let a = e.ask(who, what, on, s).unwrap();
            (a.allow, a.because.join(","))
        };
        let yes = |id: &str| (true, id.to_string());
        let no = |id: &str| (false, id.to_string());
        assert_eq!(ask("person_ada", "request_po", &po("person_ada", 5), &ok), yes("po.request"));
        assert_eq!(ask("person_mei", "request_po", &po("person_mei", 5), &ok), no(""));
        assert_eq!(ask("person_grace", "approve_po", &po("person_ada", 1_000_000), &ok), yes("po.approve"));
        assert_eq!(ask("person_grace", "approve_po", &po("person_ada", 1_000_001), &ok), no(""));
        assert_eq!(ask("person_grace", "approve_po", &po("person_grace", 5), &ok), no("po.no_self_approval"));
        assert_eq!(ask("person_mei", "approve_po", &po("person_ada", 5), &ok), no(""));
        assert_eq!(ask("person_mei", "view_po", &po("person_ada", 5), &ok), yes("po.view"));
        assert_eq!(ask("person_sam", "view_po", &po("person_ada", 5), &ok), no(""));
        let old = Session { policy_age: 6, ..ok.clone() };
        assert_eq!(ask("person_grace", "approve_po", &po("person_ada", 5), &old), no("write.fresh_and_attested"));
        let other = Session { device_attested: false, ..ok.clone() };
        assert_eq!(ask("person_grace", "approve_po", &po("person_ada", 5), &other), no("write.fresh_and_attested"));
        let ada = json!({ "type": "Person", "id": "person_ada" });
        assert_eq!(ask("person_sam", "end_person", &ada, &ok), yes("person.end"));
        assert_eq!(ask("person_ada", "end_person", &ada, &ok), no(""));
        // Where someone is, and how fast they're going.
        let abroad = Session { place: "abroad".into(), ..ok.clone() };
        assert_eq!(ask("person_grace", "approve_po", &po("person_ada", 5), &abroad), no("place.sign_off"));
        assert_eq!(ask("person_ada", "request_po", &po("person_ada", 5), &abroad), yes("po.request"));
        let fast = Session { recent: 20, ..ok.clone() };
        assert_eq!(ask("person_ada", "request_po", &po("person_ada", 5), &fast), no("person.rate"));
        // Each policy that bears on a request is listed, met or not.
        let each = e.each("person_grace", "approve_po", &po("person_grace", 5), &ok).unwrap();
        let met: Vec<_> = each.iter().filter(|c| c["met"] == true).map(|c| c["id"].as_str().unwrap()).collect();
        assert_eq!(met, ["po.approve", "po.no_self_approval"]);
        assert!(each.iter().any(|c| c["id"] == "place.sign_off" && c["met"] == false));
        assert!(!each.iter().any(|c| c["id"] == "agent.rate" || c["id"] == "po.request"));
        // Someone who isn't in the directory gets nothing, not even an error that says so.
        assert!(!e.ask("person_nobody", "view_po", &po("person_ada", 5), &ok).is_ok_and(|a| a.allow));
    }
    #[test]
    fn budgets_and_agents() {
        let people = json!([
            { "uid": principal("person_ada"), "attrs": { "cost_center": "platform", "approval_limit": 0 }, "parents": [{ "type": "Team", "id": "eng" }] },
            { "uid": principal("agent_pip"), "attrs": { "owner": { "__entity": principal("person_ada") }, "per_second": 3, "assists": true }, "parents": [] },
            { "uid": { "type": "Team", "id": "eng" }, "attrs": {}, "parents": [] },
        ]);
        let e = Engine::load(1, include_str!("../../../policy/schema.cedarschema"), include_str!("../../../policy/live.cedar"), people).unwrap();
        let s = |amount: i64, recent: i64| Session {
            now: 0, has_job: false, device_attested: true, verified_age: 0, policy_age: 0, place: "datacenter".into(), recent, amount, unit: "tokens".into(),
        };
        let meter = json!({ "cap": 100, "used": 90 });
        let project = |cc: &str| json!({ "type": "Project", "id": "proj_x", "attrs": { "cost_center": cc, "tokens": meter, "memory": meter, "compute": meter, "storage": meter } });
        let ask = |on: &Value, s: Session| { let a = e.ask("agent_pip", "use_resource", on, &s).unwrap(); (a.allow, a.because.join(",")) };
        assert_eq!(ask(&project("platform"), s(10, 0)), (true, "agent.use".into()));
        assert_eq!(ask(&project("platform"), s(11, 0)), (false, "budget.tokens".into()));
        assert_eq!(ask(&project("platform"), s(1, 3)), (false, "agent.rate".into()));
        assert_eq!(ask(&project("sales"), s(1, 0)), (false, "".into()));
        let record = |amount: i64, left: i64, total: i64| json!({ "type": "Record", "id": "rec_1", "attrs": { "app": "app_kits", "owner": { "__entity": principal("person_ada") },
            "cost_center": "platform", "amount": amount, "spends": true, "budget_left": left, "auto_total": total } });
        let auto = |r: Value| { let a = e.ask("person_ada", "auto_approve", &r, &s(0, 0)).unwrap(); (a.allow, a.because.join(",")) };
        assert_eq!(auto(record(150_000, 150_000, 350_000)), (true, "auto.small".into()));
        assert_eq!(auto(record(150_001, 900_000, 0)), (false, "".into()));
        assert_eq!(auto(record(150_000, 149_999, 0)), (false, "budget.dollars".into()));
        assert_eq!(auto(record(150_000, 900_000, 350_001)), (false, "auto.person_total".into()));
        let list = outlines(include_str!("../../../policy/schema.cedarschema"), include_str!("../../../policy/live.cedar")).unwrap();
        let find = |id: &str| list.iter().find(|o| o.id == id).unwrap();
        assert!(find("agent.rate").actions.contains("post_message") && !find("agent.rate").actions.contains("view_app"));
        assert_eq!(find("crm.view").teams.iter().collect::<Vec<_>>(), ["finance", "sales"]);
        assert_eq!(find("crm.view").apps.iter().collect::<Vec<_>>(), ["app_crm"]);
    }
}
