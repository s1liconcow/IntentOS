//! Finds the change that broke something by running old builds, then tests a repair against everything.

use crate::{Worked, finding, many, need, program, worked};
use serde::Deserialize;
use serde_json::{Value as Json, json};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Case {
    /// The program before the first change.
    lines: Vec<String>,
    changes: Vec<Change>,
    tests: Vec<Test>,
    /// Which build to run. Build 0 is the program before any change.
    at: Option<usize>,
    /// A repair to the newest build.
    repair: Option<Repair>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Change { by: String, says: String, line: Option<usize>, text: Option<String> }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Test { name: String, args: Vec<i64>, want: i64, #[serde(default)] since: usize }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Repair { line: usize, text: String }

impl Case {
    fn build(&self, at: usize) -> Vec<String> {
        let mut lines = self.lines.clone();
        for c in &self.changes[..at] {
            if let (Some(line), Some(text)) = (c.line.and_then(|n| lines.get_mut(n)), &c.text) {
                *line = text.clone();
            }
        }
        lines
    }
}

/// The first test is the complaint. The search is for the build where it stopped passing.
pub fn run(c: Case, before: &Json) -> Result<Worked, String> {
    let head = c.changes.len();
    need((1..=64).contains(&head) && (2..=40).contains(&c.lines.len()) && (1..=20).contains(&c.tests.len()), "a hunt needs 1 to 64 changes, 2 to 40 lines and 1 to 20 tests")?;
    need(c.lines.iter().chain(c.changes.iter().filter_map(|x| x.text.as_ref())).chain(c.repair.iter().map(|r| &r.text)).all(|l| l.len() <= 200), "a line can be at most 200 characters")?;
    let at = if c.repair.is_some() { head } else { c.at.unwrap_or(head) };
    need(at <= head, "there's no such build")?;
    let mut source = c.build(at);
    if let Some(r) = &c.repair {
        *source.get_mut(r.line).filter(|_| r.line > 0).ok_or("there's no such line")? = r.text.clone();
    }
    let results: Vec<Json> = c.tests.iter().map(|t| {
        let got = program::call(&source, &t.args);
        let ok = got == Ok(t.want);
        json!({ "name": t.name, "args": t.args, "want": t.want, "got": got.as_ref().ok(), "error": got.as_ref().err(), "ok": ok, "counts": at >= t.since })
    }).collect();
    let failing = results.iter().filter(|r| r["counts"] == true && r["ok"] == false).count();
    let complaint = results[0]["ok"] == true;

    let mut runs: Vec<Json> = before["runs"].as_array().cloned().unwrap_or_default();
    if c.repair.is_none() {
        runs.retain(|r| r["at"] != at);
        runs.push(json!({ "at": at, "ok": complaint }));
    }
    let seen = |ok: bool| runs.iter().filter(move |r| r["ok"] == ok).filter_map(|r| r["at"].as_u64()).map(|n| n as usize);
    // Build 0 is the one customers had before they complained.
    let low = seen(true).max().unwrap_or(0);
    let high = seen(false).filter(|n| *n > low).min().unwrap_or(head);
    let culprit = (high == low + 1).then_some(high);

    let fixed = c.repair.is_some() && failing == 0;
    let said = if fixed {
        format!("The repair passes all {} tests", results.len())
    } else if let Some(r) = &c.repair {
        format!("With line {} changed, {} of {} tests fail", r.line + 1, failing, results.len())
    } else if let Some(n) = culprit {
        format!("Build {n} broke it: \"{}\", by {}", c.changes[n - 1].says, c.changes[n - 1].by)
    } else {
        format!("Build {at} {}. {} left to search", if complaint { "is fine" } else { "is broken" }, many(high - low, "build", "builds"))
    };
    let findings = if fixed { vec![] } else if c.repair.is_some() {
        results.iter().filter(|r| r["counts"] == true && r["ok"] == false).map(|r| finding("test", format!("{} fails", r["name"].as_str().unwrap_or_default()))).collect()
    } else { vec![finding("bug", "The bug isn't fixed yet")] };
    Ok(worked(findings.len(), said, json!({ "at": at, "head": head, "source": source, "results": results, "runs": runs, "low": low, "high": high, "culprit": culprit, "fixed": fixed, "findings": findings })))
}
