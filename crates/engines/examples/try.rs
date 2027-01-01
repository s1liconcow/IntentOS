//! Reads `{"engine", "input", "before"}` on each line and prints what the engine makes of it.
use serde_json::{Value, json};
use std::io::BufRead;

fn main() {
    for line in std::io::stdin().lock().lines() {
        let ask: Value = serde_json::from_str(&line.unwrap()).unwrap();
        let out = match stack_engines::run(ask["engine"].as_str().unwrap_or_default(), &ask["input"], &ask["before"]) {
            Ok(w) => json!({ "findings": w.findings, "said": w.said, "amount": w.amount, "output": w.output }),
            Err(e) => json!({ "error": e }),
        };
        println!("{out}");
    }
}
