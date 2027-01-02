//! An app's manifest. Anything it doesn't list isn't available.

use anyhow::{Result, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;

#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Manifest {
    pub app: Name,
    pub cells: Cells,
    #[serde(default)]
    pub objects: BTreeMap<String, Object>,
    #[serde(default)]
    pub commands: BTreeMap<String, CommandSpec>,
    #[serde(default)]
    pub queries: BTreeMap<String, Query>,
    /// Present when the app is an ordinary Linux program (spec section 5.10).
    pub wrap: Option<Wrap>,
    pub limits: Limits,
}
/// How to run a program that knows nothing about the platform, and which of its pages can be reached.
#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Wrap {
    pub run: Vec<String>,
    /// Where the program expects its disk.
    pub data: String,
    pub timeout_s: u64,
    pub item: Item,
    pub pages: Vec<Page>,
}
/// The kind of thing the program keeps, as policy sees it.
#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Item {
    pub kind: String,
    pub r#type: String,
    pub by: String,
    pub attrs: Vec<String>,
    /// The page the program redirects to once a change is made. The item's ID follows.
    pub page: String,
}
/// A page is about one item, named by a query field, or about the whole cell.
#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Page {
    pub path: String,
    pub item: Option<String>,
    pub action: Option<String>,
}
/// The form a command becomes. `$name` stands for a field of the command's body.
#[derive(Deserialize, Serialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Sends {
    pub path: String,
    pub form: BTreeMap<String, String>,
    /// What to remember about the item once the program has accepted it.
    pub keeps: BTreeMap<String, String>,
}
#[derive(Deserialize, Debug)]
pub struct Name {
    pub name: String,
    pub version: String,
}
#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Cells {
    pub class: String,
    pub tables: Vec<String>,
    pub linger_ms: u64,
}
#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Object {
    pub label: String,
    pub view: String,
}
#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct CommandSpec {
    pub action: String,
    /// The body field that names the object to judge. With neither this nor `creates`, it's the cell.
    pub object: Option<String>,
    pub creates: Option<Creates>,
    /// How much of what the command uses, and what that costs, for policy to weigh against a budget.
    pub measure: Option<Measure>,
    /// The command that would do the same thing by rule, with nobody deciding.
    pub auto: Option<String>,
    pub sends: Option<Sends>,
    #[serde(default)]
    pub body: BTreeMap<String, Field>,
}
#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Creates {
    pub kind: String,
    pub r#type: String,
    pub by: String,
    pub attrs: Vec<String>,
}
#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Measure {
    pub amount: String,
    pub unit: String,
    /// The attribute of the command's object that says what one of each unit costs.
    pub prices: String,
}
#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Query {
    #[serde(default)]
    pub rows: bool,
    #[serde(default)]
    pub offers: Vec<String>,
    pub action: Option<String>,
}
#[derive(Deserialize, Debug)]
pub struct Limits {
    pub memory_mb: usize,
}
#[derive(Deserialize, Debug)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Field {
    String {
        min: usize,
        max: usize,
        #[serde(default)]
        optional: bool,
        #[serde(default)]
        one_of: Vec<String>,
    },
    Integer {
        min: i64,
        max: i64,
        #[serde(default)]
        optional: bool,
    },
    Boolean {
        #[serde(default)]
        optional: bool,
    },
}

impl Field {
    fn optional(&self) -> bool {
        matches!(self, Self::String { optional: true, .. } | Self::Integer { optional: true, .. } | Self::Boolean { optional: true })
    }
}

impl Manifest {
    pub fn parse(text: &str) -> Result<Manifest> {
        let m: Manifest = toml::from_str(text)?;
        for (name, q) in &m.queries {
            ensure!(q.rows != q.action.is_some(), "{name} needs either rows or an action");
            ensure!(q.offers.iter().all(|c| m.commands.contains_key(c)), "{name} offers an unknown command");
        }
        for (name, c) in &m.commands {
            let known = |f: &String| c.body.contains_key(f);
            ensure!(c.object.iter().all(known), "{name} names its object by an unknown field");
            ensure!(c.measure.iter().flat_map(|m| [&m.amount, &m.unit]).all(known), "{name} measures an unknown field");
            ensure!(c.auto.iter().all(|a| m.commands.contains_key(a)), "{name} has no such automatic command");
            let templates = c.sends.iter().flat_map(|s| s.form.values().chain(s.keeps.values()));
            ensure!(templates.filter_map(|t| t.strip_prefix('$')).all(|f| c.body.contains_key(f)), "{name} sends an unknown field");
            ensure!(c.sends.is_none() || m.wrap.is_some(), "{name} sends a form, but there's no program to send it to");
            ensure!(c.creates.iter().flat_map(|c| &c.attrs).all(known), "{name} creates from an unknown field");
        }
        for p in m.wrap.iter().flat_map(|w| &w.pages) {
            ensure!(p.item.is_some() != p.action.is_some(), "{} needs either an item or an action", p.path);
        }
        Ok(m)
    }
}

impl CommandSpec {
    /// POL-6: bodies are checked before policy or the app sees them.
    pub fn check(&self, body: &Value) -> Result<(), String> {
        let fields = body.as_object().ok_or("the body must be an object")?;
        if let Some(extra) = fields.keys().find(|k| !self.body.contains_key(*k)) {
            return Err(format!("{extra} isn't a field of this command"));
        }
        for (name, rule) in &self.body {
            let value = match (fields.get(name), rule) {
                (None, _) if rule.optional() => continue,
                (v, _) => v.ok_or(format!("{name} is missing"))?,
            };
            match rule {
                Field::String { min, max, one_of, .. } => {
                    let text = value.as_str().ok_or(format!("{name} must be text"))?;
                    if !one_of.is_empty() && !one_of.iter().any(|o| o == text) {
                        return Err(format!("{name} must be one of {}", one_of.join(", ")));
                    }
                    let n = text.trim().chars().count();
                    if n < *min || n > *max {
                        return Err(format!("{name} must be {min} to {max} characters"));
                    }
                }
                Field::Integer { min, max, .. } => {
                    let n = value.as_i64().ok_or(format!("{name} must be a whole number"))?;
                    if n < *min || n > *max {
                        return Err(format!("{name} must be between {min} and {max}"));
                    }
                }
                Field::Boolean { .. } if !value.is_boolean() => return Err(format!("{name} must be true or false")),
                Field::Boolean { .. } => {}
            }
        }
        Ok(())
    }

    /// The same rules as JSON Schema, for the catalog (GW-1).
    pub fn schema(&self) -> Value {
        let properties: serde_json::Map<String, Value> = self
            .body
            .iter()
            .map(|(name, f)| {
                let schema = match f {
                    Field::String { min, max, one_of, .. } => {
                        let mut s = json!({ "type": "string", "minLength": min, "maxLength": max });
                        if !one_of.is_empty() {
                            s["enum"] = json!(one_of);
                        }
                        s
                    }
                    Field::Integer { min, max, .. } => json!({ "type": "integer", "minimum": min, "maximum": max }),
                    Field::Boolean { .. } => json!({ "type": "boolean" }),
                };
                (name.clone(), schema)
            })
            .collect();
        let required: Vec<_> = self.body.iter().filter(|(_, f)| !f.optional()).map(|(name, _)| name).collect();
        json!({ "type": "object", "required": required, "properties": properties, "additionalProperties": false })
    }
}
