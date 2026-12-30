//! An app's manifest. Anything it doesn't list isn't available.

use anyhow::{Result, ensure};
use serde::Deserialize;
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
    pub limits: Limits,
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
    /// The fields that say how much of what the command uses, for policy to weigh against a budget.
    pub measure: Option<Measure>,
    /// The command that would do the same thing by rule, with nobody deciding.
    pub auto: Option<String>,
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
    },
    Integer { min: i64, max: i64 },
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
            ensure!(c.creates.iter().flat_map(|c| &c.attrs).all(known), "{name} creates from an unknown field");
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
                (None, Field::String { optional: true, .. }) => continue,
                (v, _) => v.ok_or(format!("{name} is missing"))?,
            };
            match rule {
                Field::String { min, max, .. } => {
                    let n = value.as_str().ok_or(format!("{name} must be text"))?.trim().chars().count();
                    if n < *min || n > *max {
                        return Err(format!("{name} must be {min} to {max} characters"));
                    }
                }
                Field::Integer { min, max } => {
                    let n = value.as_i64().ok_or(format!("{name} must be a whole number"))?;
                    if n < *min || n > *max {
                        return Err(format!("{name} must be between {min} and {max}"));
                    }
                }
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
                    Field::String { min, max, .. } => json!({ "type": "string", "minLength": min, "maxLength": max }),
                    Field::Integer { min, max } => json!({ "type": "integer", "minimum": min, "maximum": max }),
                };
                (name.clone(), schema)
            })
            .collect();
        let optional = |f: &Field| matches!(f, Field::String { optional: true, .. });
        let required: Vec<_> = self.body.iter().filter(|(_, f)| !optional(f)).map(|(name, _)| name).collect();
        json!({ "type": "object", "required": required, "properties": properties, "additionalProperties": false })
    }
}
