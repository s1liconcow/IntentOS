//! Turns an event into journal lines, using rules.toml.

use serde::Deserialize;
use serde_json::Value as Json;

#[derive(Deserialize)]
struct Rules {
    rule: Vec<Rule>,
}

#[derive(Deserialize, Clone)]
pub struct Rule {
    pub id: String,
    on: String,
    pub book: String,
    from: toml::value::Datetime,
    lines: Vec<Line>,
    #[cfg_attr(not(test), allow(dead_code))]
    example: toml::Value,
}

#[derive(Deserialize, Clone)]
struct Line {
    account: String,
    amount: String,
}

fn load() -> Result<Vec<Rule>, String> {
    toml::from_str::<Rules>(include_str!("../rules.toml")).map(|r| r.rule).map_err(|e| e.to_string())
}

pub type Lines = Vec<(String, i64)>;

/// The rules in force on `day` for this kind of event, with the lines each one makes.
pub fn lines(kind: &str, day: &str, payload: &Json) -> Result<Vec<(Rule, Lines)>, String> {
    let mut out = Vec::new();
    for rule in load()?.into_iter().filter(|r| r.on == kind && r.from.to_string().as_str() <= day) {
        let lines = rule.lines.iter().map(|l| Ok((l.account.clone(), amount(&l.amount, payload)?))).collect::<Result<_, String>>()?;
        out.push((rule, lines));
    }
    Ok(out)
}

/// `+total` or `-total`: a sign and a payload field.
fn amount(expr: &str, payload: &Json) -> Result<i64, String> {
    let (sign, field) = match expr.split_at_checked(1) {
        Some(("+", f)) => (1, f),
        Some(("-", f)) => (-1, f),
        _ => return Err(format!("{expr} needs a sign")),
    };
    payload[field].as_i64().map(|n| n * sign).ok_or_else(|| format!("the event has no {field}"))
}

/// `2026-12-29` in UTC, from microseconds since 1970.
pub fn day(micros: i64) -> String {
    let z = micros.div_euclid(86_400_000_000) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (d, m) = (doy - (153 * mp + 2) / 5 + 1, if mp < 10 { mp + 3 } else { mp - 9 });
    format!("{:04}-{m:02}-{d:02}", yoe + era * 400 + i64::from(m <= 2))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_rule_matches_its_example_and_balances() {
        for rule in load().unwrap() {
            let example: Json = serde_json::to_value(&rule.example).unwrap();
            let made = lines(&rule.on, "2027-01-01", &example["event"]).unwrap();
            let (_, made) = made.iter().find(|(r, _)| r.id == rule.id).unwrap();
            assert_eq!(made.iter().map(|(_, n)| n).sum::<i64>(), 0);
            for (account, n) in made {
                assert_eq!(example["gives"][account], *n);
            }
        }
        assert!(lines("books.po_approved", "2025-12-31", &serde_json::json!({ "total": 1 })).unwrap().is_empty());
    }

    #[test]
    fn days() {
        assert_eq!(day(0), "1970-01-01");
        assert_eq!(day(951_782_400_000_000), "2000-02-29");
        assert_eq!(day(1_798_563_627_000_000), "2026-12-29");
    }
}
