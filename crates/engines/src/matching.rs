//! Matches what the bank says happened with what the books say happened, to the cent.

use crate::{Worked, cents, finding, many, need, worked};
use serde::Deserialize;
use serde_json::{Value as Json, json};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Case {
    bank: Vec<Entry>,
    books: Vec<Entry>,
    /// The last day of the month being closed.
    close: i64,
    /// The largest bank fee that can go through without a bill, in cents.
    fee: i64,
    #[serde(default)]
    claims: Vec<Claim>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Entry { id: String, day: i64, text: String, cents: i64 }
/// Someone's explanation for what didn't match. It counts only if the numbers bear it out.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Claim { kind: String, #[serde(default)] bank: Vec<String>, #[serde(default)] books: Vec<String> }

fn alike(a: &str, b: &str) -> bool {
    let words = |s: &str| s.to_lowercase().split(|c: char| !c.is_alphanumeric()).filter(|w| w.len() > 3).map(String::from).collect::<Vec<_>>();
    let b = words(b);
    words(a).iter().any(|w| b.contains(w))
}
/// Two to four of `from` that add up to `want`.
fn adds_up(from: &[(usize, i64)], want: i64, most: usize) -> Option<Vec<usize>> {
    fn go(from: &[(usize, i64)], want: i64, left: usize, got: &mut Vec<usize>, tries: &mut u32) -> bool {
        if want == 0 && got.len() > 1 { return true }
        if left == 0 || *tries == 0 { return false }
        for (k, (i, c)) in from.iter().enumerate() {
            *tries = tries.saturating_sub(1);
            got.push(*i);
            if go(&from[k + 1..], want - c, left - 1, got, tries) { return true }
            got.pop();
        }
        false
    }
    let mut got = Vec::new();
    go(from, want, most, &mut got, &mut 4_000).then_some(got)
}

/// Checks an explanation. Returns the entry it would add to the books.
fn judge(c: &Claim, bank: &[&Entry], books: &[&Entry], case: &Case, paired: &[(usize, Vec<usize>)]) -> Result<Json, String> {
    let (paid, kept) = (bank.iter().map(|e| e.cents).sum::<i64>(), books.iter().map(|e| e.cents).sum::<i64>());
    let off = paid - kept;
    match c.kind.as_str() {
        "fee" if bank.len() == 1 && books.len() == 1 => {
            need(off < 0 && -off <= case.fee, &format!("A fee would be at most {}, and this is off by {}", cents(case.fee), cents(-off)))?;
            need(alike(&bank[0].text, &books[0].text), "The names don't match")?;
            Ok(json!({ "account": "Bank fees", "cents": off }))
        }
        "typo" if bank.len() == 1 && books.len() == 1 => {
            let sorted = |n: i64| { let mut d: Vec<u8> = n.abs().to_string().into_bytes(); d.sort(); d };
            need(off != 0 && sorted(paid) == sorted(kept), "The digits aren't the same, so it isn't two swapped")?;
            need(alike(&bank[0].text, &books[0].text), "The names don't match")?;
            Ok(json!({ "account": "Correction", "cents": off }))
        }
        "twice" if bank.len() == 1 && books.is_empty() => {
            let same = paired.iter().any(|(b, _)| { let e = &case.bank[*b]; e.cents == bank[0].cents && e.id != bank[0].id && alike(&e.text, &bank[0].text) && (e.day - bank[0].day).abs() <= 10 });
            need(same && bank[0].cents < 0, "No other payment matches it")?;
            Ok(json!({ "account": "Refunds due from suppliers", "cents": off }))
        }
        "later" if bank.is_empty() && !books.is_empty() => {
            need(books.iter().all(|e| case.close - e.day <= 4), "It was booked too long ago to still be on its way")?;
            Ok(json!({ "account": "In transit", "cents": off }))
        }
        "charge" if bank.len() == 1 && books.is_empty() => {
            need(bank[0].cents < 0 && -bank[0].cents <= case.fee && ["fee", "charge"].iter().any(|w| bank[0].text.to_lowercase().contains(w)), "It doesn't read like a bank charge")?;
            Ok(json!({ "account": "Bank fees", "cents": off }))
        }
        _ => Err("That explanation doesn't fit these lines".into()),
    }
}

pub fn run(c: Case) -> Result<Worked, String> {
    need((1..=40).contains(&c.bank.len()) && (1..=60).contains(&c.books.len()) && c.claims.len() <= 20, "a statement has up to 40 bank lines and 60 entries")?;
    need(c.bank.iter().chain(&c.books).all(|e| e.cents.abs() <= 10_000_000_000), "an amount is out of range")?;
    let (mut bank, mut books) = (vec![false; c.bank.len()], vec![false; c.books.len()]);
    let mut pairs: Vec<(usize, Vec<usize>)> = Vec::new();
    // The same amount within a few days. If there's a choice, the one with the same name, then the nearest.
    for (i, b) in c.bank.iter().enumerate() {
        let fits = (0..c.books.len()).filter(|j| !books[*j] && c.books[*j].cents == b.cents && (c.books[*j].day - b.day).abs() <= 5);
        if let Some(j) = fits.min_by_key(|j| (!alike(&b.text, &c.books[*j].text), (c.books[*j].day - b.day).abs())) {
            (bank[i], books[j]) = (true, true);
            pairs.push((i, vec![j]));
        }
    }
    // One payment that covers several entries.
    for (i, b) in c.bank.iter().enumerate() {
        if bank[i] { continue }
        let open: Vec<(usize, i64)> = (0..c.books.len()).filter(|j| !books[*j] && (c.books[*j].cents < 0) == (b.cents < 0) && (c.books[*j].day - b.day).abs() <= 8).map(|j| (j, c.books[j].cents)).collect();
        if let Some(js) = adds_up(&open, b.cents, 4) {
            bank[i] = true;
            js.iter().for_each(|j| books[*j] = true);
            pairs.push((i, js));
        }
    }
    let alone = pairs.len();
    let (mut entries, mut findings) = (Vec::new(), Vec::new());
    for claim in &c.claims {
        let find = |ids: &[String], all: &[Entry], used: &[bool]| ids.iter().map(|id| all.iter().position(|e| e.id == *id).filter(|i| !used[*i])).collect::<Option<Vec<_>>>();
        let (Some(b), Some(k)) = (find(&claim.bank, &c.bank, &bank), find(&claim.books, &c.books, &books)) else {
            findings.push(finding("refused", "An explanation names a line that's already matched"));
            continue;
        };
        match judge(claim, &b.iter().map(|i| &c.bank[*i]).collect::<Vec<_>>(), &k.iter().map(|i| &c.books[*i]).collect::<Vec<_>>(), &c, &pairs) {
            Ok(mut entry) => {
                b.iter().for_each(|i| bank[*i] = true);
                k.iter().for_each(|i| books[*i] = true);
                entry["kind"] = json!(claim.kind);
                entry["bank"] = json!(claim.bank);
                entry["books"] = json!(claim.books);
                entries.push(entry);
            }
            Err(why) => {
                let what = b.iter().map(|i| &c.bank[*i]).chain(k.iter().map(|i| &c.books[*i])).next().map_or("An explanation", |e| &e.text);
                findings.push(finding("refused", format!("{what}: {why}")));
            }
        }
    }
    let left = |all: &[Entry], used: &[bool]| all.iter().zip(used).filter(|(_, u)| !**u).map(|(e, _)| e.id.clone()).collect::<Vec<_>>();
    let (lb, lk) = (left(&c.bank, &bank), left(&c.books, &books));
    for (all, ids, place) in [(&c.bank, &lb, "the books"), (&c.books, &lk, "the bank statement")] {
        for e in all.iter().filter(|e| ids.contains(&e.id)) {
            findings.push(finding("left", format!("{}, {}, isn't in {place}", e.text, cents(e.cents))));
        }
    }
    let (total, kept): (i64, i64) = (c.bank.iter().map(|e| e.cents).sum(), c.books.iter().map(|e| e.cents).sum());
    let explained: i64 = entries.iter().filter_map(|e| e["cents"].as_i64()).sum();
    let said = if findings.is_empty() { format!("All {} bank lines explained, and it balances to the cent", c.bank.len()) } else { format!("{alone} of {} bank lines matched by themselves. {} open", c.bank.len(), many(lb.len() + lk.len(), "line is", "lines are")) };
    let pairs: Vec<Json> = pairs.iter().map(|(i, js)| json!({ "bank": c.bank[*i].id, "books": js.iter().map(|j| &c.books[*j].id).collect::<Vec<_>>() })).collect();
    Ok(worked(findings.len(), said, json!({ "pairs": pairs, "entries": entries, "left": { "bank": lb, "books": lk }, "bank": total, "books": kept, "off": total - kept - explained, "findings": findings })))
}
