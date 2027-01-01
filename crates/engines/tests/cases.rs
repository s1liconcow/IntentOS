//! Every engine against the cases the demo starts from. tests/cluster.mjs has the agents clear them.

use serde_json::{Value as Json, json};
use stack_engines::{ENGINES, Worked, run, same_evidence};

fn case(engine: &str) -> Json {
    let text = include_str!("../../../web/cases.js");
    let all: Json = serde_json::from_str(&text[text.find('{').unwrap()..=text.rfind('}').unwrap()]).unwrap();
    all[engine].clone()
}
/// Runs the demo's case with some of it changed.
fn with(engine: &str, change: Json) -> Result<Worked, String> {
    let mut c = case(engine);
    for (k, v) in change.as_object().unwrap() {
        c[k] = v.clone();
    }
    same_evidence(engine, &case(engine), &c)?;
    run(engine, &c, &Json::Null)
}
fn kinds(w: &Worked) -> Vec<String> {
    w.output["findings"].as_array().unwrap().iter().map(|f| f["kind"].as_str().unwrap().into()).collect()
}

#[test]
fn every_case_starts_with_something_to_do() {
    for e in ENGINES {
        let c = case(e);
        let a = run(e, &c, &Json::Null).unwrap();
        assert!(a.findings > 0, "{e} starts out clear");
        assert_eq!(a.findings as usize, kinds(&a).len());
        // The same case always gets the same answer.
        assert_eq!(a.output, run(e, &c, &Json::Null).unwrap().output);
        let mut odd = c.clone();
        odd["policies"] = json!("permit");
        assert!(run(e, &odd, &Json::Null).is_err() && same_evidence(e, &c, &odd).is_err(), "{e} takes anything");
    }
    assert!(run("nope", &json!({}), &Json::Null).is_err());
}

#[test]
fn the_evidence_cannot_change() {
    assert!(with("copy", json!({ "facts": [{ "says": "Made up", "value": 4500, "unit": "percent", "source": "me" }] })).is_err());
    assert!(with("hunt", json!({ "tests": [] })).is_err());
    assert!(with("matching", json!({ "fee": 10_000_000 })).is_err());
    assert!(with("copy", json!({ "text": "Nothing to check here." })).is_ok());
}

#[test]
fn hunt() {
    let c = case("hunt");
    // Halving finds the change, whoever does it. The engine keeps what each build did.
    let mut before = Json::Null;
    let mut steps = 0;
    for _ in 0..8 {
        let at = before["low"].as_u64().map(|l| (l + before["high"].as_u64().unwrap()) / 2);
        let w = run("hunt", &{ let mut c = c.clone(); c["at"] = json!(at); c }, &before).unwrap();
        before = w.output;
        steps += 1;
        if !before["culprit"].is_null() { break }
    }
    assert_eq!((before["culprit"].as_u64(), steps), (Some(14), 5));
    let fix = |line: u64, text: &str| with("hunt", json!({ "repair": { "line": line, "text": text } }));
    assert_eq!(fix(2, "if days <= grace + 5 * (tier == 3): return 0").unwrap().findings, 0);
    // Putting the old line back fixes the complaint and breaks the railways.
    assert_eq!(fix(2, "if days <= grace: return 0").unwrap().findings, 2);
    assert!(fix(2, "return nonsense(").unwrap().findings > 0);
    assert!(fix(0, "fn late_fee()").is_err());
}

#[test]
fn release() {
    let go = |before: &Json, trying: u64, share: u64, minutes: u64| {
        let mut c = case("release");
        (c["trying"], c["share"], c["minutes"]) = (json!(trying), json!(share), json!(minutes));
        run("release", &c, before)
    };
    assert_eq!(go(&Json::Null, 0, 1, 5).unwrap().output["verdict"], "stop");
    assert!(go(&Json::Null, 1, 10, 5).err().unwrap().contains("has to pass at 1% first"));
    let one = go(&Json::Null, 1, 1, 10).unwrap();
    let ten = go(&one.output, 1, 10, 5).unwrap();
    assert!(go(&one.output, 1, 50, 5).is_err()); // no skipping
    let half = go(&ten.output, 1, 50, 5).unwrap();
    assert_eq!((one.findings, ten.findings, half.findings), (1, 1, 0));
}

#[test]
fn planner() {
    let w = with("planner", json!({ "moved": [[4, 19], [1, 12]] })).unwrap();
    assert_eq!(w.findings, 0);
    let c = case("planner");
    let plan = w.output["plan"].as_array().unwrap();
    let n = |p: &Json, k: &str| p[k].as_u64().unwrap() as usize;
    for (i, p) in plan.iter().enumerate() {
        let (slot, who) = (n(p, "slot"), &c["people"][n(p, "person")]);
        assert!(!who["busy"].as_array().unwrap().contains(&json!(slot)) && who["asks"].as_array().unwrap().contains(&p["ask"]));
        let same: Vec<_> = plan[..i].iter().filter(|q| n(q, "slot") == slot).collect();
        assert!(same.len() < 2 && same.iter().all(|q| n(q, "person") != n(p, "person") && n(q, "candidate") != n(p, "candidate")));
    }
}

#[test]
fn money() {
    // Raises: over the pool, and then outside a band.
    let all = |bps: i64| json!({ "raises": vec![bps; 11] });
    assert!(kinds(&with("pay", all(900)).unwrap()).contains(&"pool".into()));
    assert!(kinds(&with("pay", all(0)).unwrap()).contains(&"under".into()));
    // A plan that spends more than there is, or goes past what the past can tell us.
    assert!(kinds(&with("mix", json!({ "plan": [60_000, 30_000, 0, 0, 0] })).unwrap()).len() >= 2);
    // Doing everything on the list makes the cash safer, and costs what it says.
    let w = with("cash", json!({ "pulled": [0, 1, 2, 3, 4] })).unwrap();
    assert!(w.findings == 0 && w.output["cost"] == 7_300);
    // A quote's amount is the engine's, and it's what policy judges.
    let w = with("quote", json!({ "extra": 0, "without": [3], "years": 2, "advance": true })).unwrap();
    assert_eq!((w.findings, w.amount), (0, Some(w.output["price"].as_i64().unwrap() * 100)));
    assert!(kinds(&with("quote", json!({ "without": [2] })).unwrap()).contains(&"must".into()));
}

#[test]
fn matching() {
    let left = |claims: Json| with("matching", json!({ "claims": claims })).unwrap().findings;
    let (none, good) = (left(json!([])), left(json!([{ "kind": "twice", "bank": ["b11"], "books": [] }])));
    assert!(good < none);
    // An explanation the numbers don't bear out doesn't close anything.
    assert!(left(json!([{ "kind": "typo", "bank": ["b10"], "books": ["k11"] }])) >= none);
    assert!(left(json!([{ "kind": "twice", "bank": ["b13"], "books": [] }])) >= none);
}

#[test]
fn copy() {
    let said = |text: &str| kinds(&with("copy", json!({ "text": text })).unwrap());
    assert!(said("Downtime fell by 38% at Isola Hotels.").is_empty());
    assert_eq!(said("Downtime fell by 39 percent at Northgate Rail — always."), ["number", "name", "promise"]);
    assert_eq!(said(""), ["length"]);
    // Places are counted the way a browser counts them.
    let w = with("copy", json!({ "text": "🚆 é Northgate Rail" })).unwrap();
    assert_eq!((w.output["findings"][0]["from"].as_u64(), w.output["findings"][0]["to"].as_u64()), (Some(5), Some(19)));
}
