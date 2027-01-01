//! Fits interviews into a week: who can ask what, when they're free, and how many rooms there are.

use crate::{Worked, finding, many, need, worked};
use serde::Deserialize;
use serde_json::json;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Case {
    days: Vec<String>,
    hours: Vec<String>,
    rooms: usize,
    people: Vec<Person>,
    candidates: Vec<Candidate>,
    /// Holds that someone has agreed to move, as [person, slot].
    #[serde(default)]
    moved: Vec<(usize, usize)>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Person { id: String, asks: Vec<String>, most: usize, #[serde(default)] busy: Vec<usize>, #[serde(default)] holds: Vec<Hold> }
/// Something in someone's calendar that could move, and how much they'd mind, from 1 to 5.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Hold { slot: usize, what: String, mind: u32 }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Candidate { name: String, #[allow(dead_code)] role: String, asks: Vec<String>, days: Vec<usize>, from: usize, to: usize }

struct Week<'a> { case: &'a Case, busy: Vec<u64>, left: u32, best: Vec<(usize, usize, usize)> }
impl Week<'_> {
    /// Places interview `n` and every one after it. Each candidate comes in on one day.
    fn place(&mut self, all: &[(usize, usize)], n: usize, done: &mut Vec<(usize, usize, usize)>) -> bool {
        if done.len() > self.best.len() {
            self.best = done.clone();
        }
        let Some(&(who, ask)) = all.get(n) else { return true };
        let (c, hours) = (&self.case.candidates[who], self.case.hours.len());
        let same = (0..done.len()).find(|i| all[*i].0 == who).map(|i| done[i].0 / hours);
        for &day in c.days.iter().filter(|d| same.is_none_or(|s| s == **d)) {
            for hour in c.from..=c.to {
                let slot = day * hours + hour;
                let at = |i: &usize| done[*i].0 == slot;
                let here = (0..done.len()).filter(at).count();
                if here >= self.case.rooms || (0..done.len()).filter(at).any(|i| all[i].0 == who) { continue }
                for (p, person) in self.case.people.iter().enumerate() {
                    let met = (0..done.len()).any(|i| done[i].1 == p && (done[i].0 == slot || all[i].0 == who));
                    if met || !person.asks.contains(&c.asks[ask]) || self.busy[p] >> slot & 1 == 1 || done.iter().filter(|d| d.1 == p).count() >= person.most { continue }
                    if self.left == 0 { return false }
                    self.left -= 1;
                    done.push((slot, p, n));
                    if self.place(all, n + 1, done) { return true }
                    done.pop();
                }
            }
        }
        false
    }
}

pub fn run(c: Case) -> Result<Worked, String> {
    let (hours, slots) = (c.hours.len(), c.days.len() * c.hours.len());
    need((1..=64).contains(&slots) && (1..=12).contains(&c.people.len()) && (1..=5).contains(&c.candidates.len()) && (1..=6).contains(&c.rooms), "a week has up to 64 hours, 12 interviewers, 5 candidates and 6 rooms")?;
    need(c.people.iter().all(|p| p.busy.iter().chain(p.holds.iter().map(|h| &h.slot)).all(|s| *s < slots)), "someone is busy at an hour that doesn't exist")?;
    need(c.candidates.iter().all(|x| x.days.iter().all(|d| *d < c.days.len()) && x.from <= x.to && x.to < hours && (1..=6).contains(&x.asks.len())), "a candidate's hours don't fit the week")?;
    // Candidates with the least room to move go first.
    let mut order: Vec<usize> = (0..c.candidates.len()).collect();
    order.sort_by_key(|i| { let x = &c.candidates[*i]; (x.days.len() * (x.to + 1 - x.from), *i) });
    let all: Vec<(usize, usize)> = order.iter().flat_map(|w| (0..c.candidates[*w].asks.len()).map(|a| (*w, a))).collect();
    // Places what it can. An interview that stalls the search is set aside, so the rest still get a time.
    let solve = |moved: &[(usize, usize)], left: u32| {
        let busy: Vec<u64> = c.people.iter().enumerate().map(|(p, x)| {
            let holds = x.holds.iter().map(|h| h.slot).filter(|s| !moved.contains(&(p, *s)));
            x.busy.iter().copied().chain(holds).fold(0u64, |b, s| b | 1 << s)
        }).collect();
        let (mut trying, mut aside): (Vec<usize>, Vec<usize>) = ((0..all.len()).collect(), Vec::new());
        loop {
            let now: Vec<_> = trying.iter().map(|n| all[*n]).collect();
            let mut week = Week { case: &c, busy: busy.clone(), left, best: Vec::new() };
            if week.place(&now, 0, &mut Vec::new()) {
                let plan: Vec<_> = week.best.iter().map(|(slot, p, n)| (*slot, *p, trying[*n])).collect();
                return (plan, aside);
            }
            aside.push(trying.remove(week.best.len()));
        }
    };
    let (placed, missing) = solve(&c.moved, 6_000);
    let ok = missing.is_empty();
    // If it can't be done, which single hold would make it possible?
    let mut fixes = Vec::new();
    let mut helps = Vec::new();
    if !ok {
        for (p, x) in c.people.iter().enumerate() {
            for h in x.holds.iter().filter(|h| !c.moved.contains(&(p, h.slot))) {
                let (got, still) = solve(&[&c.moved[..], &[(p, h.slot)]].concat(), 1_500);
                let fix = json!({ "person": p, "slot": h.slot, "what": h.what, "mind": h.mind, "places": got.len() });
                if still.is_empty() { fixes.push(fix) } else if still.len() < missing.len() { helps.push(fix) }
            }
        }
    }
    let when = |slot: usize| format!("{} at {}", c.days[slot / hours], c.hours[slot % hours]);
    let findings: Vec<_> = missing.iter().map(|n| { let (w, a) = all[*n]; finding("unplaced", format!("{}'s {} interview has nowhere to go", c.candidates[w].name, c.candidates[w].asks[a])) }).collect();
    let said = if ok { format!("All {} interviews fit", all.len()) } else {
        format!("{} of {} interviews fit. {}", placed.len(), all.len(), if fixes.is_empty() { "No single move would fix it".into() } else { format!("{} would fix it", many(fixes.len(), "different move", "different moves")) })
    };
    let plan: Vec<_> = placed.iter().map(|(slot, p, n)| { let (w, a) = all[*n]; json!({ "slot": slot, "person": p, "id": c.people[*p].id, "candidate": w, "ask": c.candidates[w].asks[a], "when": when(*slot) }) }).collect();
    Ok(worked(findings.len(), said, json!({ "plan": plan, "wanted": all.len(), "fixes": fixes, "helps": helps, "findings": findings })))
}
