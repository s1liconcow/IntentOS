//! Splits a campaign budget, using what each channel brought in before.

use crate::{Worked, commas, finding, many, need, worked};
use serde::Deserialize;
use serde_json::{Value as Json, json};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Case {
    /// Dollars.
    total: i64,
    channels: Vec<Channel>,
    plan: Vec<i64>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Channel { name: String, /* dollars and leads, a month at a time */ past: Vec<(i64, i64)> }

const STEP: i64 = 500;
/// Leads grow with spending and then level off: a × ln(1 + spend / b).
struct Curve { a: f64, b: f64, fit: f64, top: i64 }
impl Curve {
    fn of(past: &[(i64, i64)]) -> Curve {
        let top = past.iter().map(|p| p.0).max().unwrap_or(1).max(1);
        let mean = past.iter().map(|p| p.1 as f64).sum::<f64>() / past.len() as f64;
        let all: f64 = past.iter().map(|p| (p.1 as f64 - mean).powi(2)).sum::<f64>().max(1e-9);
        let try_b = |b: f64| {
            let x = |s: i64| (1.0 + s as f64 / b).ln();
            let a = past.iter().map(|p| x(p.0) * p.1 as f64).sum::<f64>() / past.iter().map(|p| x(p.0).powi(2)).sum::<f64>().max(1e-9);
            let miss: f64 = past.iter().map(|p| (p.1 as f64 - a * x(p.0)).powi(2)).sum();
            Curve { a, b, fit: 1.0 - miss / all, top }
        };
        [0.05, 0.1, 0.2, 0.35, 0.6, 1.0, 1.8, 3.0, 6.0].map(|k| try_b(k * top as f64)).into_iter().reduce(|m, c| if c.fit > m.fit { c } else { m }).expect("nine curves")
    }
    fn leads(&self, spend: i64) -> f64 { self.a * (1.0 + spend as f64 / self.b).ln() }
    /// As far as the past can tell us.
    fn limit(&self) -> i64 { self.top * 5 / 4 / STEP * STEP }
}

pub fn run(c: Case) -> Result<Worked, String> {
    need((2..=8).contains(&c.channels.len()) && c.plan.len() == c.channels.len(), "a plan needs 2 to 8 channels, with an amount for each")?;
    need((STEP..=500_000).contains(&c.total) && c.plan.iter().all(|p| (0..=500_000).contains(p)), "the amounts are out of range")?;
    need(c.channels.iter().all(|x| (3..=24).contains(&x.past.len()) && x.past.iter().all(|p| p.0 >= 0 && p.1 >= 0)), "each channel needs 3 to 24 months of results")?;
    let curves: Vec<Curve> = c.channels.iter().map(|x| Curve::of(&x.past)).collect();
    // Every curve flattens as it goes, so giving each step to whoever gains most from it is the best there is.
    let mut best = vec![0i64; curves.len()];
    for _ in 0..c.total / STEP {
        let gain = |i: usize| curves[i].leads(best[i] + STEP) - curves[i].leads(best[i]);
        match (0..curves.len()).filter(|i| best[*i] + STEP <= curves[*i].limit()).max_by(|i, j| gain(*i).total_cmp(&gain(*j))) { Some(i) => best[i] += STEP, None => break }
    }
    let leads = |plan: &[i64]| plan.iter().zip(&curves).map(|(s, k)| k.leads(*s)).sum::<f64>();
    let (spent, now, most) = (c.plan.iter().sum::<i64>(), leads(&c.plan), leads(&best));
    let mut findings = Vec::new();
    if spent != c.total {
        findings.push(finding("total", format!("It adds up to ${}, and the budget is ${}", commas(spent), commas(c.total))));
    }
    for (i, k) in curves.iter().enumerate().filter(|(i, k)| c.plan[*i] > k.limit()) {
        findings.push(finding("unknown", format!("We've never spent more than ${} on {}, so ${} is a guess", commas(k.top), c.channels[i].name, commas(c.plan[i]))));
    }
    // The one change that would bring in the most.
    let worth = |i: usize, by: i64| curves[i].leads(c.plan[i] + by) - curves[i].leads(c.plan[i]);
    let pairs = (0..curves.len()).flat_map(|i| (0..curves.len()).map(move |j| (i, j))).filter(|(i, j)| i != j);
    let by = (c.total / 20 / STEP).max(1) * STEP;
    let shift = pairs.filter(|(i, j)| c.plan[*i] >= by && c.plan[*j] + by <= curves[*j].limit()).map(|(i, j)| (i, j, worth(j, by) + worth(i, -by))).max_by(|x, y| x.2.total_cmp(&y.2));
    if let Some((i, j, gain)) = shift.filter(|_| most > now * 1.02 && spent <= c.total) {
        findings.push(finding("better", format!("Moving ${} from {} to {} would bring {}", commas(by), c.channels[i].name, c.channels[j].name, many(gain.round().max(1.0) as usize, "more lead", "more leads"))));
    }
    let rows: Vec<Json> = curves.iter().enumerate().map(|(i, k)| json!({
        "a": (k.a * 1000.0) as i64, "b": k.b as i64, "fit": (k.fit * 100.0) as i64, "limit": k.limit(), "leads": k.leads(c.plan[i]).round() as i64,
        // What one more lead would cost from here, in dollars.
        "next": ((k.b + c.plan[i] as f64) / k.a.max(1e-6)).round() as i64,
    })).collect();
    let said = if findings.is_empty() { format!("About {} leads for ${}, within 2% of the best split", commas(now.round() as i64), commas(spent)) } else { format!("About {} leads. The best split would bring {}", commas(now.round() as i64), commas(most.round() as i64)) };
    let mut w = worked(findings.len(), said, json!({ "channels": rows, "leads": now.round() as i64, "most": most.round() as i64, "best": best, "spent": spent, "step": by, "shift": shift.map(|(i, j, g)| json!([i, j, g.round() as i64])), "findings": findings }));
    w.amount = Some(spent * 100);
    Ok(w)
}
