//! Reads marketing copy against what the company can prove.

use crate::{Worked, many, need, worked};
use serde::Deserialize;
use serde_json::{Value as Json, json};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Case {
    text: String,
    /// The most words it may have.
    words: usize,
    facts: Vec<Fact>,
    /// Customers, and whether they've agreed to be named.
    names: Vec<Name>,
}
/// `value` is in hundredths, so 2.5 is 250. `unit` is a word such as percent, dollars, hours or sites.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Fact { says: String, value: i64, unit: String, #[allow(dead_code)] source: String }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Name { name: String, agreed: bool, instead: String }

/// Promises nobody can keep, and what to say in their place.
const ABSOLUTE: [(&str, &str); 12] = [
    ("guaranteed", "designed"), ("guarantee", "expect"), ("never", "rarely"), ("always", "usually"), ("the best", "a practical"), ("world-class", "proven"),
    ("world's leading", "growing"), ("revolutionary", "new"), ("zero risk", "less risk"), ("instantly", "quickly"), ("seamless", "simple"), ("everyone", "most teams"),
];
const LONG: usize = 26;

struct Number { from: usize, to: usize, value: i64, unit: String }
/// Finds numbers and what they count: "38%", "$1.2 million", "3x", "2,400 sites".
fn numbers(t: &str) -> Vec<Number> {
    let b = t.as_bytes();
    let (mut out, mut i) = (Vec::new(), 0);
    while i < b.len() {
        if !b[i].is_ascii_digit() || (i > 0 && (b[i - 1].is_ascii_alphanumeric() || b[i - 1] == b'-')) { i += 1; continue }
        let start = i;
        while i < b.len() && (b[i].is_ascii_digit() || (matches!(b[i], b',' | b'.') && b.get(i + 1).is_some_and(u8::is_ascii_digit))) { i += 1 }
        let digits = t[start..i].replace(',', "");
        let (whole, part) = digits.split_once('.').unwrap_or((&digits, ""));
        let part: String = part.chars().chain("00".chars()).take(2).collect();
        let Some(mut value) = whole.parse::<i64>().ok().and_then(|w| w.checked_mul(100)).and_then(|w| w.checked_add(part.parse().unwrap_or(0))) else { continue };
        let (mut from, mut to) = (start, i);
        let rest = t[i..].trim_start_matches([' ', '-']);
        let gap = t.len() - i - rest.len();
        let word: String = rest.chars().take_while(|c| c.is_ascii_alphabetic()).collect::<String>().to_lowercase();
        let mut unit = word.clone();
        if let Some(m) = [("thousand", 1_000), ("million", 1_000_000)].iter().find(|(w, _)| *w == word) {
            value = value.saturating_mul(m.1);
            to = i + gap + word.len();
            unit = t[to..].trim_start().chars().take_while(|c| c.is_ascii_alphabetic()).collect::<String>().to_lowercase();
        }
        if start > 0 && b[start - 1] == b'$' {
            from = start - 1;
            unit = "dollars".into();
        } else if b.get(i) == Some(&b'%') {
            to = i + 1;
            unit = "percent".into();
        } else if word == "percent" {
            to = i + gap + 7;
        } else if word == "x" || word == "times" {
            to = i + gap + word.len();
            unit = "times".into();
        }
        i = to.max(i);
        out.push(Number { from, to, value, unit });
    }
    out
}
fn write(value: i64, unit: &str) -> String {
    let n = crate::commas(value / 100) + &if value % 100 == 0 { String::new() } else { format!(".{}", format!("{:02}", value % 100).trim_end_matches('0')) };
    match unit { "percent" => format!("{n}%"), "dollars" => format!("${n}"), "times" => format!("{n}x"), _ => n }
}
fn places<'a>(text: &'a str, word: &'a str) -> impl Iterator<Item = usize> + 'a {
    let edge = |c: Option<char>| !c.is_some_and(char::is_alphanumeric);
    text.match_indices(word).map(|(i, _)| i).filter(move |i| edge(text[..*i].chars().next_back()) && edge(text[i + word.len()..].chars().next()))
}

pub fn run(c: Case) -> Result<Worked, String> {
    need(c.text.len() <= 4_000 && c.facts.len() <= 40 && c.names.len() <= 20, "the copy can be at most 4,000 characters")?;
    // A browser counts characters its own way, so places in the text are given the same way.
    let place = |i: usize| c.text[..i].encode_utf16().count();
    let low = c.text.to_ascii_lowercase();
    let mut found: Vec<(usize, Json)> = Vec::new();
    let mut add = |kind: &str, from: usize, to: usize, why: String, fix: Option<String>| {
        found.push((from, json!({ "kind": kind, "from": place(from), "to": place(to), "says": &c.text[from..to], "text": why, "fix": fix })));
    };
    let mut proved = Vec::new();
    for n in numbers(&c.text) {
        let same = |f: &&Fact| f.unit == n.unit || f.unit.trim_end_matches('s') == n.unit.trim_end_matches('s');
        if let Some(i) = c.facts.iter().position(|f| f.value == n.value && same(&f)) {
            proved.push(json!({ "from": place(n.from), "to": place(n.to), "fact": i }));
        } else if let Some(f) = c.facts.iter().filter(same).min_by_key(|f| (f.value - n.value).abs()) {
            add("number", n.from, n.to, format!("Nothing we hold says {}. The nearest is {}: {}", &c.text[n.from..n.to], write(f.value, &f.unit), f.says), Some(write(f.value, &f.unit)));
        } else {
            add("number", n.from, n.to, format!("Nothing we hold backs up {}", &c.text[n.from..n.to]), None);
        }
    }
    for (word, fix) in ABSOLUTE {
        for i in places(&low, word) {
            add("promise", i, i + word.len(), format!("\"{}\" is a promise we can't keep", &c.text[i..i + word.len()]), Some(fix.into()));
        }
    }
    for n in c.names.iter().filter(|n| !n.agreed) {
        for i in places(&c.text, &n.name) {
            add("name", i, i + n.name.len(), format!("{} hasn't agreed to be named", n.name), Some(n.instead.clone()));
        }
    }
    let count = |s: &str| s.split_whitespace().count();
    let mut start = 0;
    for (i, ch) in c.text.char_indices().chain([(c.text.len(), '\n')]) {
        let ends = ch == '\n' || (matches!(ch, '.' | '!' | '?') && c.text[i + 1..].chars().next().is_none_or(char::is_whitespace));
        if !ends { continue }
        let (piece, at) = (&c.text[start..i], start + (c.text[start..i].len() - c.text[start..i].trim_start().len()));
        if count(piece) > LONG {
            add("long", at, i, format!("This sentence runs to {} words. Readers lose the thread after {LONG}", count(piece)), None);
        }
        start = (i + ch.len_utf8()).min(c.text.len());
    }
    let words = count(&c.text);
    if words > c.words {
        add("length", c.text.len(), c.text.len(), format!("It's {words} words, and this has room for {}", c.words), None);
    }
    if words == 0 {
        add("length", 0, 0, "There's nothing here yet".into(), None);
    }
    found.sort_by_key(|(at, _)| *at);
    let findings: Vec<Json> = found.into_iter().map(|(_, f)| f).collect();
    let said = if findings.is_empty() { format!("Every claim has a source, in {words} words") } else { format!("{} to fix in {words} words", many(findings.len(), "thing", "things")) };
    Ok(worked(findings.len(), said, json!({ "words": words, "proved": proved, "findings": findings })))
}
