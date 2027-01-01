//! Lets a new build take more traffic only when the numbers say it's no worse than the old one.

use crate::{Chance, Worked, finding, need, percent, worked};
use serde::Deserialize;
use serde_json::{Value as Json, json};

const LADDER: [i64; 3] = [1, 10, 50];

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Case {
    /// Requests a minute, across both builds.
    traffic: i64,
    old: Build,
    new: Vec<Build>,
    /// Which new build is being tried, and with how much of the traffic.
    trying: usize,
    share: i64,
    minutes: i64,
    /// The most that errors may rise, in hundredths of a percent, and that the slowest requests may slow, in percent.
    errors: i64,
    slower: i64,
}
/// `errors` and `slowest` drive the pretend traffic. A real one would be measured.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Build { id: String, #[allow(dead_code)] says: String, errors: i64, slowest: i64 }

pub fn run(c: Case, before: &Json) -> Result<Worked, String> {
    need((100..=100_000).contains(&c.traffic) && (1..=30).contains(&c.minutes) && (1..=500).contains(&c.errors) && (1..=200).contains(&c.slower), "those limits aren't usable")?;
    need([&c.old].into_iter().chain(&c.new).all(|b| (0..=5_000).contains(&b.errors) && (1..=10_000).contains(&b.slowest)), "a build's numbers are out of range")?;
    let new = c.new.get(c.trying).ok_or("there's no such build")?;
    let rung = LADDER.iter().position(|s| *s == c.share).ok_or("the share is 1, 10 or 50 percent")?;
    let mut passed: Vec<Json> = before["passed"].as_array().cloned().unwrap_or_default();
    let has = |passed: &[Json], share: i64| passed.iter().any(|p| p["build"] == new.id.as_str() && p["share"] == share);
    need(rung == 0 || has(&passed, LADDER[rung - 1]), &format!("{} has to pass at {}% first", new.id, LADDER[rung.max(1) - 1]))?;

    let (many_new, many_old) = (c.traffic * c.share / 100, c.traffic * (100 - c.share) / 100);
    let (mut bad, mut slow, mut points) = ([0i64; 2], [0f64; 2], Vec::new());
    for minute in 1..=c.minutes {
        let mut row = json!({ "minute": minute });
        for (i, (b, n)) in [(&c.old, many_old), (new, many_new)].into_iter().enumerate() {
            let mut chance = Chance::from(b.id.bytes().map(i64::from).chain([c.share, minute, i as i64]));
            bad[i] += chance.count((n * b.errors) as f64 / 10_000.0);
            let slowest = b.slowest as f64 * (0.96 + 0.08 * chance.share());
            slow[i] += slowest;
            row[["old", "new"][i]] = json!({ "errors": bad[i] * 1_000_000 / (n * minute).max(1), "slowest": slowest as i64 });
        }
        points.push(row);
    }
    let (n, m) = ((many_old * c.minutes) as f64, (many_new * c.minutes) as f64);
    let (p, q) = (bad[0] as f64 / n, bad[1] as f64 / m);
    let pooled = (bad[0] + bad[1]) as f64 / (n + m);
    let spread = (pooled * (1.0 - pooled) * (1.0 / n + 1.0 / m)).sqrt().max(1e-9);
    let (rise, limit) = (q - p, c.errors as f64 / 10_000.0);
    // Above this, the rise could be as large as the limit and we wouldn't know.
    let most = rise + 2.33 * spread;
    let slower = ((slow[1] / slow[0] - 1.0) * 100.0).round() as i64;

    let worse = rise / spread > 2.58 && rise > limit / 3.0;
    let verdict = if worse || slower > c.slower { "stop" } else if most > limit { "wait" } else { "go" };
    let more = if verdict == "wait" && limit > rise { ((2.33 * spread / (limit - rise)).powi(2) * c.minutes as f64).ceil() as i64 } else { 0 };
    if verdict == "go" && !has(&passed, c.share) {
        passed.push(json!({ "build": new.id, "share": c.share }));
    }
    let done = has(&passed, 50) && verdict == "go";
    let bps = |x: f64| (x * 10_000.0).round() as i64;
    let said = match verdict {
        "stop" if worse => format!("Stop. {} fails {} of requests, and {} fails {}", new.id, percent(bps(q)), c.old.id, percent(bps(p))),
        "stop" => format!("Stop. {}'s slowest requests take {slower}% longer", new.id),
        "wait" => format!("Too soon to say after {} minutes. It needs about {more}", c.minutes),
        _ if done => format!("{} passed at 1%, 10% and 50%", new.id),
        _ => format!("{} passed at {}%. It can take {}%", new.id, c.share, LADDER[(rung + 1).min(2)]),
    };
    let findings = if done { vec![] } else {
        vec![finding(verdict, match verdict { "stop" => "This build is worse than the one it replaces", "wait" => "There isn't enough traffic yet to say it's safe", _ => "It hasn't passed at 50% yet" })]
    };
    Ok(worked(findings.len(), said, json!({ "build": new.id, "share": c.share, "points": points, "old": bps(p), "new": bps(q), "most": bps(most), "slower": slower, "verdict": verdict, "more": more, "passed": passed, "requests": [n as i64, m as i64], "failed": bad, "findings": findings })))
}
