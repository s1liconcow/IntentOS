//! Checks a round of raises: the money, the bands, and whether people doing the same job are paid alike.

use crate::{Worked, commas, finding, many, need, percent, worked};
use serde::Deserialize;
use serde_json::{Value as Json, json};
use std::collections::BTreeMap;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Case {
    /// Dollars a year, for everyone together.
    pool: i64,
    bands: BTreeMap<String, (i64, i64)>,
    people: Vec<Person>,
    /// The raise for each person, in hundredths of a percent.
    raises: Vec<i64>,
    /// How far apart two people with the same level and rating may be, in hundredths of a percent.
    apart: i64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Person { name: String, level: String, rating: u8, salary: i64 }

pub fn run(c: Case) -> Result<Worked, String> {
    need((1..=40).contains(&c.people.len()) && c.raises.len() == c.people.len(), "every person needs a raise, even if it's zero")?;
    need(c.raises.iter().all(|r| (0..=3_000).contains(r)), "a raise is from 0 to 30 percent")?;
    need(c.people.iter().all(|p| (1..=10_000_000).contains(&p.salary) && c.bands.contains_key(&p.level)), "someone has no band")?;
    let new: Vec<i64> = c.people.iter().zip(&c.raises).map(|(p, r)| (p.salary * (10_000 + r) + 5_000) / 10_000).collect();
    let cost: i64 = new.iter().zip(&c.people).map(|(n, p)| n - p.salary).sum();
    let mut findings = Vec::new();
    let mut add = |kind: &str, who: Vec<usize>, by: i64, text: String| {
        let mut f: Json = finding(kind, text);
        f["who"] = json!(who);
        f["by"] = json!(by);
        findings.push(f);
    };
    if cost > c.pool {
        add("pool", vec![], cost - c.pool, format!("It costs ${} more than the pool", commas(cost - c.pool)));
    }
    for (i, p) in c.people.iter().enumerate() {
        let (low, high) = c.bands[&p.level];
        if new[i] < low {
            add("under", vec![i], low - new[i], format!("{} would be ${} under the band for {}", p.name, commas(low - new[i]), p.level));
        }
        if new[i] > high {
            add("over", vec![i], new[i] - high, format!("{} would be ${} over the band for {}", p.name, commas(new[i] - high), p.level));
        }
    }
    for i in 0..c.people.len() {
        for j in 0..c.people.len() {
            let (a, b) = (&c.people[i], &c.people[j]);
            if a.level != b.level { continue }
            let gap = new[i] * 10_000 / new[j] - 10_000;
            if i != j && a.rating == b.rating && gap > c.apart {
                add("gap", vec![i, j], new[i] * 10_000 / (10_000 + c.apart) + 1 - new[j], format!("{} would earn {} more than {}, for the same level and rating", a.name, percent(gap), b.name));
            }
            if a.rating < b.rating && c.raises[i] > c.raises[j] && new[i] > new[j] {
                add("order", vec![i, j], c.raises[i] - c.raises[j], format!("{} gets a bigger raise than {}, who is rated higher and paid less", a.name, b.name));
            }
        }
    }
    let said = if findings.is_empty() { format!("${} of ${}, and everyone is in band and paid alike", commas(cost), commas(c.pool)) } else { format!("{}, for ${} of ${}", many(findings.len(), "problem", "problems"), commas(cost), commas(c.pool)) };
    Ok(worked(findings.len(), said, json!({ "new": new, "cost": cost, "findings": findings })))
}
