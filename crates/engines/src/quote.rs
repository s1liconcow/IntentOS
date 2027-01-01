//! Prices a deal from the rate card, and says what each concession costs.

use crate::{Worked, commas, finding, many, need, percent, worked};
use serde::Deserialize;
use serde_json::{Value as Json, json};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Case {
    items: Vec<Item>,
    /// Which of the items are left out.
    without: Vec<usize>,
    sites: i64,
    years: i64,
    /// Whether they pay for the year in advance, and whether we may name them.
    advance: bool,
    reference: bool,
    /// Extra discount, in hundredths of a percent.
    extra: i64,
    /// The least we'll keep of each dollar, in hundredths of a percent.
    keep: i64,
    /// What they say they can spend in a year, in dollars.
    budget: i64,
}
/// Dollars a year for each site, and what it costs us.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Item { name: String, price: i64, cost: i64, /* they won't sign without it */ #[serde(default)] must: bool }

pub fn run(c: Case) -> Result<Worked, String> {
    need((1..=12).contains(&c.items.len()) && (1..=5_000).contains(&c.sites) && (1..=5).contains(&c.years) && (0..=5_000).contains(&c.extra), "a quote has 1 to 12 items, up to 5,000 sites and 1 to 5 years")?;
    need(c.items.iter().all(|i| (0..=1_000_000).contains(&i.price) && (0..=1_000_000).contains(&i.cost)), "a price is out of range")?;
    let on = || c.items.iter().enumerate().filter(|(n, _)| !c.without.contains(n)).map(|(_, i)| i);
    need(on().next().is_some(), "choose at least one product")?;
    let list: i64 = on().map(|i| i.price * c.sites).sum();
    let cost: i64 = on().map(|i| i.cost * c.sites).sum();
    // Each rule takes its share of what the one before it left.
    let volume = match c.sites { 0..=19 => 0, 20..=49 => 500, 50..=99 => 800, _ => 1_200 };
    let rules = [("volume", "Number of sites", volume), ("years", "Length of contract", (c.years - 1) * 400), ("advance", "Paid in advance", if c.advance { 300 } else { 0 }), ("extra", "Extra discount", c.extra)];
    let mut price = list;
    let mut steps = vec![json!({ "id": "list", "name": "Rate card", "price": list, "change": 0 })];
    for (id, name, bps) in rules {
        let off = price * bps / 10_000;
        price -= off;
        steps.push(json!({ "id": id, "name": name, "price": price, "change": -off, "percent": bps }));
    }
    let keeps = if price > 0 { (price - cost) * 10_000 / price } else { 0 };
    // Extra discount has to be paid for with something we want.
    let earned = (c.years - 1) * 200 + if c.advance { 200 } else { 0 } + if c.reference { 300 } else { 0 };
    let mut findings: Vec<Json> = Vec::new();
    if keeps < c.keep {
        findings.push(finding("margin", format!("We'd keep {} of each dollar, and the least we accept is {}", percent(keeps), percent(c.keep))));
    }
    if c.extra > earned {
        findings.push(finding("unearned", format!("An extra {} needs something in return. What they've agreed to is worth {}", percent(c.extra), percent(earned))));
    }
    for i in c.without.iter().filter_map(|n| c.items.get(*n)).filter(|i| i.must) {
        findings.push(finding("must", format!("They won't sign without {}", i.name)));
    }
    if price > c.budget {
        findings.push(finding("budget", format!("It's ${} more a year than they can spend", commas(price - c.budget))));
    }
    let said = if findings.is_empty() { format!("${} a year for {}, keeping {}", commas(price), many(c.years as usize, "year", "years"), percent(keeps)) } else { format!("${} a year, with {} to settle", commas(price), many(findings.len(), "point", "points")) };
    let mut w = worked(findings.len(), said, json!({ "steps": steps, "price": price, "cost": cost, "keeps": keeps, "earned": earned, "whole": price * c.years, "findings": findings }));
    w.amount = Some(price * 100);
    Ok(w)
}
