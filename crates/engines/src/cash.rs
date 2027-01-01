//! Plays the next 13 weeks a few hundred times, with customers paying as late as they usually do.

use crate::{Chance, Worked, commas, finding, need, percent, worked};
use serde::Deserialize;
use serde_json::{Value as Json, json};

const WEEKS: usize = 13;
const PLAYS: usize = 300;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Case {
    /// Dollars, as is everything here.
    opening: i64,
    /// The least the company wants in the bank.
    floor: i64,
    /// The largest chance of going under it that's acceptable, in hundredths of a percent.
    risk: i64,
    money_in: Vec<Flow>,
    money_out: Vec<Flow>,
    levers: Vec<Lever>,
    #[serde(default)]
    pulled: Vec<usize>,
}
/// `late` is the chance, in percent, that it slips a week, and then another.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Flow { who: String, amount: i64, week: usize, #[serde(default)] every: usize, #[serde(default)] late: i64 }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Lever { says: String, cost: i64, /* chase, delay or borrow */ does: String, #[serde(default)] who: String, #[serde(default)] by: i64 }

pub fn run(c: Case) -> Result<Worked, String> {
    need(c.money_in.len() <= 16 && c.money_out.len() <= 16 && c.levers.len() <= 10, "a forecast has up to 16 receipts, 16 payments and 10 options")?;
    need(c.money_in.iter().chain(&c.money_out).all(|f| (0..=100_000_000).contains(&f.amount) && f.week < WEEKS && (0..=90).contains(&f.late)) && (0..=1_000_000_000).contains(&c.opening), "a figure is out of range")?;
    need(c.pulled.iter().all(|i| *i < c.levers.len()), "there's no such option")?;
    let on = |does: &str, who: &str| c.pulled.iter().map(|i| &c.levers[*i]).find(|l| l.does == does && l.who == who);
    let borrowed: i64 = c.pulled.iter().map(|i| &c.levers[*i]).filter(|l| l.does == "borrow").map(|l| l.by).sum();
    let cost: i64 = c.pulled.iter().map(|i| c.levers[*i].cost).sum();
    let weeks = |f: &Flow, push: usize| (0..).map(move |n| (f.week + push) + n * f.every.max(1)).take(if f.every == 0 { 1 } else { WEEKS }).take_while(|w| *w < WEEKS).collect::<Vec<_>>();
    // What's certain is worked out once.
    let mut steady = [0i64; WEEKS];
    steady[0] += borrowed - cost;
    for f in &c.money_out {
        for w in weeks(f, on("delay", &f.who).map_or(0, |l| l.by.clamp(0, 12) as usize)) { steady[w] -= f.amount }
    }
    let mut chance = Chance::from([c.opening, c.floor]);
    let mut seen = vec![[0i64; WEEKS]; PLAYS];
    let mut under = 0;
    for play in &mut seen {
        let mut week = steady;
        for f in &c.money_in {
            // The same draws are made whatever has been chosen, so two plans differ only by what was changed.
            let late = if on("chase", &f.who).is_some() { f.late / 4 } else { f.late };
            for w in weeks(f, 0) {
                let (roll, mut slip, mut odds) = (chance.share() * 100.0, 0, late as f64);
                while roll < odds && slip < 6 { slip += 1; odds *= late as f64 / 100.0 }
                if w + slip < WEEKS { week[w + slip] += f.amount }
            }
        }
        let mut held = c.opening;
        for (w, change) in week.iter().enumerate() { held += change; play[w] = held }
        under += play.iter().any(|h| *h < c.floor) as i64;
    }
    let at = |share: usize| (0..WEEKS).map(|w| { let mut all: Vec<i64> = seen.iter().map(|p| p[w]).collect(); all.sort_unstable(); all[(PLAYS - 1) * share / 100] }).collect::<Vec<_>>();
    let (low, middle, high) = (at(10), at(50), at(90));
    let risk = under * 10_000 / PLAYS as i64;
    let worst = (0..WEEKS).min_by_key(|w| low[*w]).unwrap_or(0);
    let findings: Vec<Json> = if risk > c.risk { vec![finding("risk", format!("There's a {} chance of dropping below ${}, and week {} is the tightest", percent(risk), commas(c.floor), worst + 1))] } else { vec![] };
    let said = format!("{} chance of dropping below ${}{}", percent(risk), commas(c.floor), if cost > 0 { format!(", at a cost of ${}", commas(cost)) } else { String::new() });
    let named: Vec<&str> = c.pulled.iter().map(|i| c.levers[*i].says.as_str()).collect();
    Ok(worked(findings.len(), said, json!({ "low": low, "middle": middle, "high": high, "risk": risk, "worst": worst, "cost": cost, "chosen": named, "plays": PLAYS, "findings": findings })))
}
