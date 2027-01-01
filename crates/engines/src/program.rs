//! A very small language, so that a build can really be run: whole numbers, `let`, `if` and `return`.
//! It can't loop, so every program ends.

use std::collections::HashMap;

#[derive(Clone, PartialEq, Debug)]
enum Token { Number(i64), Name(String), Sign(&'static str) }
const SIGNS: [&str; 18] = ["<=", ">=", "==", "!=", "<", ">", "=", "+", "-", "*", "/", "%", "(", ")", ",", ":", "and", "or"];

fn tokens(line: &str) -> Result<Vec<Token>, String> {
    let (mut out, mut rest) = (Vec::new(), line.split('#').next().unwrap_or_default().trim());
    while let Some(c) = rest.chars().next() {
        let taken = if c.is_ascii_digit() {
            let n = rest.find(|c: char| !c.is_ascii_digit()).unwrap_or(rest.len());
            out.push(Token::Number(rest[..n].parse().map_err(|_| "that number is too large")?));
            n
        } else if c.is_ascii_alphabetic() || c == '_' {
            let n = rest.find(|c: char| !c.is_ascii_alphanumeric() && c != '_').unwrap_or(rest.len());
            out.push(match SIGNS.iter().find(|s| **s == &rest[..n]) { Some(s) => Token::Sign(s), None => Token::Name(rest[..n].into()) });
            n
        } else {
            let s = SIGNS.iter().find(|s| rest.starts_with(**s)).ok_or_else(|| format!("I don't understand \"{c}\""))?;
            out.push(Token::Sign(s));
            s.len()
        };
        rest = rest[taken..].trim_start();
    }
    Ok(out)
}

struct Line<'a> { tokens: &'a [Token], at: usize, names: &'a HashMap<String, i64>, depth: u32 }
impl Line<'_> {
    fn sign(&mut self, s: &str) -> bool {
        let yes = matches!(self.tokens.get(self.at), Some(Token::Sign(t)) if *t == s);
        self.at += yes as usize;
        yes
    }
    fn must(&mut self, s: &str) -> Result<(), String> {
        if self.sign(s) { Ok(()) } else { Err(format!("expected \"{s}\"")) }
    }
    fn value(&mut self) -> Result<i64, String> {
        self.depth += 1;
        if self.depth > 40 {
            return Err("that line is too deep".into());
        }
        let v = match self.tokens.get(self.at).cloned() {
            Some(Token::Number(n)) => { self.at += 1; n }
            Some(Token::Name(f)) if matches!(self.tokens.get(self.at + 1), Some(Token::Sign("("))) => {
                self.at += 2;
                let a = self.above(0)?;
                self.must(",")?;
                let b = self.above(0)?;
                self.must(")")?;
                match f.as_str() { "min" => a.min(b), "max" => a.max(b), _ => return Err(format!("there's no function called {f}")) }
            }
            Some(Token::Name(n)) => { self.at += 1; *self.names.get(&n).ok_or_else(|| format!("{n} isn't set"))? }
            Some(Token::Sign("-")) => { self.at += 1; self.value()?.checked_neg().ok_or("that number is too large")? }
            Some(Token::Sign("(")) => { self.at += 1; let v = self.above(0)?; self.must(")")?; v }
            _ => return Err("the line stops too soon".into()),
        };
        self.depth -= 1;
        Ok(v)
    }
    /// Reads operators that bind more tightly than `least`.
    fn above(&mut self, least: u8) -> Result<i64, String> {
        let mut a = self.value()?;
        while let Some(Token::Sign(s)) = self.tokens.get(self.at) {
            let power = match *s { "or" => 1, "and" => 2, "<" | ">" | "<=" | ">=" | "==" | "!=" => 3, "+" | "-" => 4, "*" | "/" | "%" => 5, _ => break };
            if power <= least { break }
            let s = *s;
            self.at += 1;
            let b = self.above(power)?;
            a = match s {
                "or" => Some((a != 0 || b != 0) as i64), "and" => Some((a != 0 && b != 0) as i64),
                "<" => Some((a < b) as i64), ">" => Some((a > b) as i64), "<=" => Some((a <= b) as i64), ">=" => Some((a >= b) as i64),
                "==" => Some((a == b) as i64), "!=" => Some((a != b) as i64),
                "+" => a.checked_add(b), "-" => a.checked_sub(b), "*" => a.checked_mul(b), "/" => a.checked_div(b), _ => a.checked_rem(b),
            }.ok_or("the sum can't be worked out")?;
        }
        Ok(a)
    }
}

/// Runs a program whose first line is `fn name(a, b)`.
pub fn call(lines: &[String], args: &[i64]) -> Result<i64, String> {
    let head = tokens(lines.first().map(String::as_str).unwrap_or_default().trim_start_matches("fn"))?;
    let wanted: Vec<String> = head.iter().skip(1).filter_map(|t| match t { Token::Name(n) => Some(n.clone()), _ => None }).collect();
    if wanted.len() != args.len() {
        return Err(format!("it takes {} values", wanted.len()));
    }
    let mut names: HashMap<String, i64> = wanted.into_iter().zip(args.iter().copied()).collect();
    for (i, text) in lines.iter().enumerate().skip(1) {
        if let Some(v) = statement(&tokens(text).map_err(|e| format!("line {}: {e}", i + 1))?, &mut names).map_err(|e| format!("line {}: {e}", i + 1))? {
            return Ok(v);
        }
    }
    Err("it never returns".into())
}
fn statement(t: &[Token], names: &mut HashMap<String, i64>) -> Result<Option<i64>, String> {
    let name = |i: usize| match t.get(i) { Some(Token::Name(n)) => n.as_str(), _ => "" };
    let whole = |from: usize, names: &HashMap<String, i64>| -> Result<(i64, usize), String> {
        let mut l = Line { tokens: t, at: from, names, depth: 0 };
        Ok((l.above(0)?, l.at))
    };
    let end = |at: usize| if at == t.len() { Ok(()) } else { Err("there's something extra at the end".to_string()) };
    match name(0) {
        _ if t.is_empty() => Ok(None),
        "return" => { let (v, at) = whole(1, names)?; end(at)?; Ok(Some(v)) }
        "if" => {
            let (v, at) = whole(1, names)?;
            if t.get(at) != Some(&Token::Sign(":")) {
                return Err("expected \":\"".into());
            }
            if v != 0 { statement(&t[at + 1..], names) } else { Ok(None) }
        }
        _ => {
            let at = (name(0) == "let") as usize;
            if name(at).is_empty() || t.get(at + 1) != Some(&Token::Sign("=")) {
                return Err("expected let, if or return".into());
            }
            if at == 0 && !names.contains_key(name(0)) {
                return Err(format!("{} isn't set", name(0)));
            }
            let (v, to) = whole(at + 2, names)?;
            end(to)?;
            names.insert(name(at).into(), v);
            Ok(None)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::call;
    fn go(body: &str, args: &[i64]) -> Result<i64, String> {
        call(&body.lines().map(String::from).collect::<Vec<_>>(), args)
    }
    #[test]
    fn programs() {
        assert_eq!(go("fn f(a, b)\nreturn a - b - 1 * 2", &[10, 3]), Ok(5));
        assert_eq!(go("fn f(a)\nif a <= 5 + 5 * (a == 9): return 0 # grace\nlet b = a * 2\nb = b + 1\nreturn min(b, 30)", &[9]), Ok(0));
        assert_eq!(go("fn f(a)\nif a < 5 or a > 7 and 0: return 1\nreturn 2", &[9]), Ok(2));
        assert!(go("fn f(a)\nreturn a / 0", &[1]).unwrap_err().contains("line 2"));
        assert!(go("fn f(a)\nreturn b", &[1]).unwrap_err().contains("b isn't set"));
        assert!(go("fn f(a)\nlet x = 1", &[1]).unwrap_err().contains("never returns"));
        assert!(go(&format!("fn f(a)\nreturn {}1", "(".repeat(90)), &[1]).is_err());
    }
}
