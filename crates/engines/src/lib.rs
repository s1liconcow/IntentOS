//! `engines`: the calculations thin apps can call by name (section 5.8).
//!
//! A thin app carries no code, so it picks one of these instead. Each takes a case as JSON and works it
//! out the same way every time: no clock, no randomness, no model. An agent or a person decides what to
//! try, and the engine says whether it holds up. What it finds wrong is a number that policy can read.

mod cash;
mod copy;
mod hunt;
mod matching;
mod mix;
mod pay;
mod planner;
mod program;
mod quote;
mod release;

use serde::de::DeserializeOwned;
use serde_json::{Value as Json, json};

pub const ENGINES: [&str; 9] = ["hunt", "release", "planner", "pay", "copy", "mix", "matching", "cash", "quote"];

/// What an engine made of a case.
pub struct Worked {
    /// How many things still stand in the way. Nothing can be signed off until it's zero.
    pub findings: u32,
    /// One line for the history.
    pub said: String,
    /// The value the case now has, in minor units, for engines that set one.
    pub amount: Option<i64>,
    pub output: Json,
}
fn worked(findings: usize, said: impl Into<String>, output: Json) -> Worked {
    Worked { findings: findings as u32, said: said.into(), amount: None, output }
}

/// `before` is the engine's last output for this case, or null. Only the engine writes it.
pub fn run(engine: &str, input: &Json, before: &Json) -> Result<Worked, String> {
    match engine {
        "hunt" => hunt::run(read(input)?, before),
        "release" => release::run(read(input)?, before),
        "planner" => planner::run(read(input)?),
        "pay" => pay::run(read(input)?),
        "copy" => copy::run(read(input)?),
        "mix" => mix::run(read(input)?),
        "matching" => matching::run(read(input)?),
        "cash" => cash::run(read(input)?),
        "quote" => quote::run(read(input)?),
        _ => Err(format!("there's no engine called {engine}")),
    }
}

/// What may change once a case has started. The rest is evidence: if whoever works on a case could also
/// edit the facts it's checked against, clearing it would prove nothing.
pub fn levers(engine: &str) -> &'static [&'static str] {
    match engine {
        "hunt" => &["at", "repair"],
        "release" => &["trying", "share", "minutes"],
        "planner" => &["moved"],
        "pay" => &["raises"],
        "copy" => &["text"],
        "mix" => &["plan"],
        "matching" => &["claims"],
        "cash" => &["pulled"],
        "quote" => &["without", "years", "advance", "reference", "extra"],
        _ => &[],
    }
}
pub fn same_evidence(engine: &str, old: &Json, new: &Json) -> Result<(), String> {
    let all = [old, new].into_iter().filter_map(Json::as_object).flat_map(|o| o.keys());
    match all.filter(|k| !levers(engine).contains(&k.as_str())).find(|k| old[k.as_str()] != new[k.as_str()]) {
        Some(k) => Err(format!("{k} is part of the evidence, so it can't change once a case has started")),
        None => Ok(()),
    }
}

fn read<T: DeserializeOwned>(input: &Json) -> Result<T, String> {
    serde_json::from_value(input.clone()).map_err(|e| format!("the case isn't valid: {e}"))
}
fn need(ok: bool, why: &str) -> Result<(), String> {
    if ok { Ok(()) } else { Err(why.into()) }
}
fn finding(kind: &str, text: impl Into<String>) -> Json {
    json!({ "kind": kind, "text": text.into() })
}
fn many(n: usize, one: &str, more: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { more })
}
/// 1234567 as 1,234,567.
fn commas(n: i64) -> String {
    let digits = n.unsigned_abs().to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    if n < 0 { format!("-{out}") } else { out }
}
/// Cents as dollars.
fn cents(n: i64) -> String {
    let part = if n % 100 == 0 { String::new() } else { format!(".{:02}", n.abs() % 100) };
    format!("{}${}{part}", if n < 0 { "-" } else { "" }, commas(n.abs() / 100))
}
/// Hundredths of a percent as a percentage.
fn percent(bps: i64) -> String {
    let tenths = (bps.abs() + 5) / 10;
    let (whole, part) = (tenths / 10, tenths % 10);
    format!("{}{whole}{}%", if bps < 0 { "-" } else { "" }, if part > 0 { format!(".{part}") } else { String::new() })
}

/// Made-up chance that comes out the same on every node, because it starts from the case itself.
struct Chance(u64);
impl Chance {
    fn from(seed: impl IntoIterator<Item = i64>) -> Chance {
        Chance(seed.into_iter().fold(0x9e37_79b9_7f4a_7c15, |h, n| (h ^ n as u64).wrapping_mul(0x0100_0000_01b3).rotate_left(23)) | 1)
    }
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0.wrapping_mul(0x2545_f491_4f6c_dd1d)
    }
    /// From 0 up to 1.
    fn share(&mut self) -> f64 {
        (self.next() >> 11) as f64 / (1u64 << 53) as f64
    }
    /// How many of something that averages `mean`.
    fn count(&mut self, mean: f64) -> i64 {
        let (stop, mut p, mut n) = ((-mean).exp(), 1.0, -1);
        while p > stop && n < 10_000 {
            p *= self.share();
            n += 1;
        }
        n.max(0)
    }
}
