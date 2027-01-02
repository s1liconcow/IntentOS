//! What a thin app may say about itself. Anything not listed here is refused, so a generated
//! manifest can't carry code, a rule or a permission.

use serde::Deserialize;
use serde_json::{Map, Value as Json};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Manifest {
    pub name: String,
    #[allow(dead_code)]
    pub tagline: String,
    pub icon: String,
    pub accent: String,
    /// The workspace it belongs in. It decides where the app is found, and nothing about who may use it.
    #[allow(dead_code)]
    pub team: Option<String>,
    pub kinds: Vec<Kind>,
    pub views: Vec<View>,
    #[serde(default)]
    pub links: Vec<Link>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Kind {
    pub id: String,
    pub name: String,
    /// The field that names a record.
    pub title: String,
    /// The money field that policy judges, if there is one.
    pub amount: Option<String>,
    /// The calculation that works on each record, by name. An app picks one of ours and can't bring its own.
    pub engine: Option<String>,
    pub fields: Vec<Field>,
    pub stages: Vec<String>,
    #[serde(default)]
    pub steps: Vec<Step>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Field {
    pub id: String,
    pub label: String,
    pub r#type: Type,
    #[serde(default)]
    pub options: Vec<String>,
    #[serde(default)]
    pub optional: bool,
}
#[derive(Deserialize, PartialEq, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub enum Type { Text, Number, Money, Date, Choice, Person }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Step {
    pub from: String,
    pub to: String,
    pub label: String,
    /// Someone other than the owner has to take this step.
    #[serde(default)]
    pub approve: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct View {
    pub r#type: Look,
    pub title: String,
    pub kind: Option<String>,
}
#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Look { Board, Table, Calendar, Directory, Bench }
/// Offers to start something in another app, filled in from this record. The person still sends it.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Link {
    pub kind: String,
    pub stage: String,
    pub label: String,
    pub command: String,
    #[allow(dead_code)]
    pub fill: Map<String, Json>,
}

fn word(what: &str, s: &str) -> Result<(), String> {
    let fine = !s.is_empty() && s.len() <= 40 && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_');
    if fine { Ok(()) } else { Err(format!("{what} \"{s}\" must be lowercase letters, digits and underscores")) }
}
fn label(what: &str, s: &str) -> Result<(), String> {
    let n = s.trim().chars().count();
    if (1..=60).contains(&n) { Ok(()) } else { Err(format!("{what} must be 1 to 60 characters")) }
}

impl Manifest {
    pub fn parse(text: &str) -> Result<Manifest, String> {
        let m: Manifest = serde_json::from_str(text).map_err(|e| format!("the manifest isn't valid: {e}"))?;
        label("the app's name", &m.name)?;
        word("icon", &m.icon)?;
        m.team.as_deref().map_or(Ok(()), |t| word("team", t))?;
        let hex = m.accent.strip_prefix('#').is_some_and(|h| h.len() == 6 && h.bytes().all(|b| b.is_ascii_hexdigit()));
        if !hex {
            return Err("accent must be a color such as #7fc4c0".into());
        }
        if m.kinds.is_empty() || m.kinds.len() > 8 || m.views.is_empty() || m.views.len() > 8 {
            return Err("an app needs 1 to 8 kinds of record and 1 to 8 views".into());
        }
        for (i, k) in m.kinds.iter().enumerate() {
            if m.kinds[..i].iter().any(|prior| prior.id == k.id) { return Err("duplicate kind".into()); }
            k.check()?;
        }
        for v in &m.views {
            label("a view's title", &v.title)?;
            match &v.kind {
                Some(k) if v.r#type == Look::Bench && m.kind(k)?.engine.is_none() => return Err(format!("the view {} needs a kind with an engine", v.title)),
                Some(k) => {
                    let kind = m.kind(k)?;
                    if v.r#type == Look::Calendar && !kind.fields.iter().any(|f| f.r#type == Type::Date && !f.optional) {
                        return Err("a calendar needs a required date".into());
                    }
                }
                None if v.r#type != Look::Directory => return Err(format!("the view {} needs a kind", v.title)),
                None => {}
            }
        }
        for k in &m.kinds {
            if !m.views.iter().any(|v| v.r#type != Look::Directory && v.kind.as_ref() == Some(&k.id)) {
                return Err(format!("{} needs a view for its records", k.name));
            }
        }
        for l in &m.links {
            label("a link's label", &l.label)?;
            let k = m.kind(&l.kind)?;
            if !k.stages.contains(&l.stage) || l.command != "books.request_po" {
                return Err(format!("the link {} names an unknown stage or command", l.label));
            }
        }
        Ok(m)
    }
    pub fn kind(&self, id: &str) -> Result<&Kind, String> {
        self.kinds.iter().find(|k| k.id == id).ok_or_else(|| format!("{} has no kind of record called {id}", self.name))
    }
}

impl Kind {
    fn check(&self) -> Result<(), String> {
        word("kind", &self.id)?;
        label("a kind's name", &self.name)?;
        for (i,s) in self.stages.iter().enumerate() {
            label("stage",s)?;
            if s.chars().count() > 40 || self.stages[..i].contains(s) { return Err("invalid or repeated stage".into()); }
        }
        if self.fields.is_empty() || self.fields.len() > 20 || self.stages.is_empty() || self.stages.len() > 8 {
            return Err(format!("{} needs 1 to 20 fields and 1 to 8 stages", self.name));
        }
        for (i, f) in self.fields.iter().enumerate() {
            word("field", &f.id)?;
            label("a field's label", &f.label)?;
            if self.fields[..i].iter().any(|g| g.id == f.id) {
                return Err(format!("{} has two fields called {}", self.name, f.id));
            }
            for (i, option) in f.options.iter().enumerate() {
                label("a choice", option)?;
                if f.options[..i].contains(option) {
                    return Err(format!("{} has a repeated choice", f.label));
                }
            }
            if (f.r#type == Type::Choice) == f.options.is_empty() {
                return Err(format!("{} needs options if it's a choice, and none if it isn't", f.label));
            }
        }
        let find = |id: &str| self.fields.iter().find(|f| f.id == id);
        if !find(&self.title).is_some_and(|f| !f.optional && matches!(f.r#type, Type::Text | Type::Person)) {
            return Err(format!("{} must be named by a required text or person field", self.name));
        }
        if let Some(a) = &self.amount {
            if !find(a).is_some_and(|f| f.r#type == Type::Money && !f.optional) {
                return Err(format!("{}'s amount must be a required money field", self.name));
            }
            // An app can't opt out of a second pair of eyes on money.
            if !self.steps.iter().any(|s| s.approve) {
                return Err(format!("{} involves money, so it needs a step that someone else approves", self.name));
            }
        }
        if let Some(e) = &self.engine {
            if !stack_engines::ENGINES.contains(&e.as_str()) {
                return Err(format!("there's no engine called {e}"));
            }
            // What an engine finds only matters if someone has to sign the record off.
            if !self.signs_off(&self.stages[0]) {
                return Err(format!("{} uses an engine, so it needs an approval from its first stage", self.name));
            }
        }
        for s in &self.steps {
            label("a step's label", &s.label)?;
            if !self.stages.contains(&s.from) || !self.stages.contains(&s.to) || s.from == s.to {
                return Err(format!("the step {} joins stages that don't exist", s.label));
            }
        }
        if self.steps.iter().any(|s| s.approve && s.to == self.stages[0]) {
            return Err(format!("{} would start out approved", self.name));
        }
        // Nor can it offer a way round one.
        if let Some(s) = self.steps.iter().find(|s| !s.approve && self.steps.iter().any(|t| t.approve && t.to == s.to)) {
            return Err(format!("{} needs an approval to reach, so {} must be one too", s.to, s.label));
        }
        let mut reachable = vec![&self.stages[0]];
        loop {
            let before = reachable.len();
            for step in &self.steps {
                if reachable.contains(&&step.from) && !reachable.contains(&&step.to) {
                    reachable.push(&step.to);
                }
            }
            if before == reachable.len() { break; }
        }
        if let Some(stage) = self.stages.iter().find(|s| !reachable.contains(s)) {
            return Err(format!("{} cannot reach {stage}", self.name));
        }
        Ok(())
    }

    /// Checks a new record. Returns its title and the amount that policy should have judged.
    pub fn read(&self, fields: &Map<String, Json>) -> Result<(String, i64), String> {
        if let Some(k) = fields.keys().find(|k| !self.fields.iter().any(|f| f.id == **k)) {
            return Err(format!("{k} isn't a field of {}", self.name));
        }
        for f in &self.fields {
            let Some(v) = fields.get(&f.id).filter(|v| !v.is_null() && v.as_str() != Some("")) else {
                if f.optional { continue }
                return Err(format!("{} is missing", f.label));
            };
            let text = v.as_str().filter(|s| s.chars().count() <= 400);
            let fine = match f.r#type {
                Type::Text => text.is_some_and(|s| !s.trim().is_empty()),
                Type::Person => text.is_some_and(|s| s.starts_with("person_")),
                Type::Choice => text.is_some_and(|s| f.options.iter().any(|o| o == s)),
                Type::Date => text.is_some_and(date),
                Type::Number | Type::Money => v.as_i64().is_some_and(|n| (0..=100_000_000_000).contains(&n)),
            };
            if !fine {
                return Err(format!("{} isn't valid", f.label));
            }
        }
        let title = fields[&self.title].as_str().unwrap_or_default().trim().to_string();
        Ok((title, self.amount.as_ref().map_or(0, |a| fields[a].as_i64().unwrap_or(0))))
    }

    /// Whether a record at this stage is waiting for someone's approval.
    pub fn signs_off(&self, stage: &str) -> bool {
        self.steps.iter().any(|s| s.approve && s.from == stage)
    }

    pub fn step(&self, from: &str, to: &str, approving: bool) -> Result<(), String> {
        match self.steps.iter().find(|s| s.from == from && s.to == to) {
            None => Err(format!("this can't go from {from} to {to}")),
            Some(s) if s.approve && !approving => Err(format!("moving to {to} needs an approval")),
            Some(s) if !s.approve && approving => Err(format!("moving to {to} isn't an approval")),
            Some(_) => Ok(()),
        }
    }
}

fn date(s: &str) -> bool {
    let b = s.as_bytes();
    let n = |r: std::ops::Range<usize>| s.get(r).and_then(|p| p.parse::<u32>().ok());
    b.len() == 10 && b[4] == b'-' && b[7] == b'-' && n(0..4).is_some()
        && b.iter().enumerate().all(|(i,b)| i==4 || i==7 || b.is_ascii_digit())
        && n(5..7).is_some_and(|m| {
            let y = n(0..4).unwrap_or(0);
            let last = match m {
                2 if y%4==0 && (y%100!=0 || y%400==0) => 29,
                2 => 28,
                4|6|9|11 => 30,
                1|3|5|7|8|10|12 => 31,
                _ => 0,
            };
            n(8..10).is_some_and(|d| (1..=last).contains(&d))
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn kit() -> Json {
        json!({ "name": "Kits", "tagline": "t", "icon": "box", "accent": "#7fc4c0",
            "kinds": [{ "id": "kit", "name": "Kit", "title": "who", "amount": "cost", "stages": ["Asked", "Approved", "Sent"],
                "fields": [{ "id": "who", "label": "Who", "type": "person" }, { "id": "cost", "label": "Cost", "type": "money" },
                           { "id": "by", "label": "Needed by", "type": "date", "optional": true }],
                "steps": [{ "from": "Asked", "to": "Approved", "label": "Approve", "approve": true }, { "from": "Approved", "to": "Sent", "label": "Send" }] }],
            "views": [{ "type": "board", "title": "Kits", "kind": "kit" }] })
    }
    fn bad(change: impl Fn(&mut Json)) -> String {
        let mut m = kit();
        change(&mut m);
        Manifest::parse(&m.to_string()).err().expect("it was accepted")
    }

    #[test]
    fn manifests() {
        assert!(Manifest::parse(&kit().to_string()).is_ok());
        assert!(bad(|m| m["policies"] = json!(["permit(principal, action, resource);"])).contains("unknown field"));
        assert!(bad(|m| m["kinds"][0]["steps"][0]["approve"] = json!(false)).contains("someone else approves"));
        assert!(bad(|m| { let s = m["kinds"][0]["steps"].as_array_mut().unwrap(); s.push(json!({ "from": "Sent", "to": "Approved", "label": "Skip" })) }).contains("needs an approval"));
        assert!(bad(|m| m["kinds"][0]["title"] = json!("nope")).contains("must be named"));
        assert!(bad(|m| m["accent"] = json!("red;}")).contains("accent"));
        assert!(bad(|m| m["kinds"][0]["engine"] = json!("nope")).contains("no engine"));
        assert!(bad(|m| m["views"][0]["type"] = json!("bench")).contains("with an engine"));
        assert!(bad(|m| { m["kinds"][0]["engine"] = json!("quote"); m["kinds"][0]["stages"] = json!(["New", "Asked", "Approved", "Sent"]) }).contains("from its first stage"));
        assert!(bad(|m| m["views"][0]["kind"] = json!("nope")).contains("no kind"));
    }

    #[test]
    fn accessible_workflows() {
        assert!(bad(|m| m["views"][0] = json!({"type":"directory","title":"Directory"})).contains("needs a view"));
        assert!(bad(|m| m["kinds"][0]["stages"].as_array_mut().unwrap().push(json!("Lost"))).contains("cannot reach"));
    }

    #[test]
    fn records() {
        let m = Manifest::parse(&kit().to_string()).ok().unwrap();
        let k = m.kind("kit").ok().unwrap();
        let read = |v: Json| k.read(v.as_object().unwrap());
        assert_eq!(read(json!({ "who": "person_ada", "cost": 5, "by": "2027-01-11" })), Ok(("person_ada".into(), 5)));
        assert_eq!(read(json!({ "who": "person_ada" })), Err("Cost is missing".into()));
        assert_eq!(read(json!({ "who": "person_ada", "cost": 5, "by": "soon" })), Err("Needed by isn't valid".into()));
        assert_eq!(read(json!({ "who": "person_ada", "cost": 5, "x": 1 })), Err("x isn't a field of Kit".into()));
        assert!(k.step("Asked", "Approved", false).is_err() && k.step("Asked", "Approved", true).is_ok());
        assert!(k.step("Asked", "Sent", false).is_err() && k.step("Approved", "Sent", false).is_ok());
    }
}
