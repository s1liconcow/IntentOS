//! `books`: purchase orders and the commitment book (spec section 6.3), as a sandboxed component.
//!
//! It imports two functions, `view.query` and `tables.execute`. It has no clock, randomness,
//! files or network, and it makes no permission decisions of its own.

mod rules;
mod bank;

wit_bindgen::generate!({ path: "../../wit", world: "app" });

use serde_json::{Value as Json, json};
use stack::app::types::Value;
use stack::app::{tables, view};

struct Books;
export!(Books);

fn text(s: impl Into<String>) -> Value {
    Value::Text(s.into())
}
fn no(code: &str, message: impl Into<String>) -> Rejection {
    Rejection { code: code.into(), message: message.into() }
}
fn broken(e: impl ToString) -> Rejection {
    no("rejected", e.to_string())
}
fn json_of(v: &Value) -> Json {
    match v {
        Value::Null => Json::Null,
        Value::Integer(n) => json!(n),
        Value::Text(t) => json!(t),
        Value::Bytes(_) => Json::Null,
    }
}
/// Rows as JSON objects, with `names` for the columns.
fn rows(sql: &str, params: &[Value], names: &[&str]) -> Result<Vec<Json>, Rejection> {
    let found = view::query(sql, params).map_err(broken)?;
    Ok(found.iter().map(|r| names.iter().map(|n| n.to_string()).zip(r.iter().map(json_of)).collect()).collect())
}
fn str_of<'a>(v: &'a Json, key: &str) -> Result<&'a str, Rejection> {
    v[key].as_str().ok_or_else(|| no("invalid", format!("{key} is missing")))
}

const ORDER: &[&str] = &["id", "vendor", "purpose", "requested_by", "cost_center", "currency", "amount", "approved_by", "status", "reason", "invoice"];

fn order(id: &str) -> Result<Json, Rejection> {
    let sql = "SELECT po_id, vendor, purpose, requested_by, cost_center, currency, amount, approved_by, status, reason, invoice FROM purchase_order WHERE po_id = ?";
    rows(sql, &[text(id)], ORDER)?.pop().ok_or_else(|| no("not_found", "there's no such purchase order"))
}

impl Guest for Books {
    fn describe(object: String) -> Result<String, Rejection> {
        if object.starts_with("pay_") { return bank::describe(&object); }
        let po = order(&object)?;
        Ok(json!({
            "type": "PurchaseOrder",
            "id": object,
            "attrs": {
                "requested_by": { "__entity": { "type": "Person", "id": po["requested_by"] } },
                "cost_center": po["cost_center"],
                "amount": po["amount"],
            },
        })
        .to_string())
    }

    fn decide(cmd: Command) -> Result<Vec<NewEvent>, Rejection> {
        let body: Json = serde_json::from_str(&cmd.body).map_err(broken)?;
        let event = |kind: &str, object: &str, payload: Json| {
            Ok(vec![NewEvent { kind: kind.into(), object: object.into(), effective_at: None, payload: payload.to_string() }])
        };
        match cmd.name.as_str() {
            "books.pay_vendor" | "books.prepare" | "books.release" | "books.bank_event" | "books.file_tax" => bank::decide(&cmd, &body),
            "books.open_entity" => event("books.entity_opened", "entity_us", body),
            "books.request_po" => {
                if rows("SELECT count(*) FROM account", &[], &["n"])?[0]["n"] == 0 {
                    return Err(no("rejected", "this entity's books aren't open yet"));
                }
                if body["currency"] != "USD" {
                    return Err(no("rejected", "this entity's books are in USD"));
                }
                if str_of(&body, "vendor")?.trim().is_empty() || str_of(&body, "purpose")?.trim().is_empty() {
                    return Err(broken("enter the vendor and purpose"));
                }
                // No randomness here, so the order's ID comes from the command's.
                let id = format!("po_{}", cmd.id.trim_start_matches("cmd_"));
                let mut payload = body;
                payload["po"] = json!(id);
                payload["requested_by"] = json!(cmd.actor);
                event("books.po_requested", &id, payload)
            }
            "books.approve_po" | "books.decline_po" | "books.withdraw_po" | "books.receive_po" | "books.match_invoice" => {
                let id = str_of(&body, "po")?;
                let po = order(id)?;
                let kind = match (cmd.name.as_str(), str_of(&po,"status")?) {
                    ("books.approve_po","Requested") => "books.po_approved",
                    ("books.decline_po", "Requested") => {
                        if str_of(&body, "reason")?.trim().is_empty() {
                            return Err(broken("give the requester a reason"));
                        }
                        "books.po_declined"
                    }
                    ("books.withdraw_po","Requested") => "books.po_withdrawn",
                    ("books.receive_po","Approved") => "books.po_received",
                    ("books.match_invoice","Received") => {
                        if body["amount"] != po["amount"] { return Err(broken("invoice amount differs from the approved total")); }
                        let invoice = str_of(&body, "invoice")?.trim();
                        if invoice.is_empty() {
                            return Err(broken("enter the invoice reference"));
                        }
                        let params = [text(str_of(&po, "vendor")?), text(invoice)];
                        let duplicate = "SELECT po_id FROM purchase_order WHERE lower(trim(vendor))=lower(trim(?)) AND lower(invoice)=lower(?)";
                        if !rows(duplicate, &params, &["id"])?.is_empty() {
                            return Err(broken("this invoice has already been matched"));
                        }
                        "books.invoice_matched"
                    }
                    _ => return Err(broken("this action is unavailable at the order's current stage")),
                };
                event(kind, id, json!({ "po": id, "currency": po["currency"], "total": po["amount"], "cost_center": po["cost_center"],
                    "reason":body["reason"],"invoice":body["invoice"].as_str().map(str::trim) }))
            }
            _ => Err(no("invalid", "no such command")),
        }
    }

    fn apply(ev: Event) -> Result<(), String> {
        let p: Json = serde_json::from_str(&ev.payload).map_err(|e| e.to_string())?;
        let s = |k: &str| text(p[k].as_str().unwrap_or_default());
        match ev.kind.as_str() {
            "books.transfer_prepared" | "books.transfer_updated" | "books.bank_posted" | "books.bank_reversed" => return bank::apply(&ev,&p),
            "books.entity_opened" => {
                for a in p["accounts"].as_array().into_iter().flatten() {
                    let v = ["id", "name", "book", "kind"].map(|k| text(a[k].as_str().unwrap_or_default()));
                    tables::execute("INSERT INTO account VALUES (?, ?, ?, ?)", &v)?;
                }
            }
            "books.po_requested" => {
                let amount = Value::Integer(p["amount"].as_i64().ok_or("amount")?);
                let v = [s("po"), s("vendor"), s("purpose"), s("requested_by"), s("cost_center"), s("currency"), amount];
                tables::execute("INSERT INTO purchase_order (po_id,vendor,purpose,requested_by,cost_center,currency,amount) VALUES (?, ?, ?, ?, ?, ?, ?)", &v)?;
            }
            "books.po_approved" => {
                tables::execute("UPDATE purchase_order SET status='Approved', approved_by = ? WHERE po_id = ?", &[text(&ev.actor), s("po")])?;
                post(&ev, &p)?;
            }
            "books.po_declined" => {
                tables::execute("UPDATE purchase_order SET status='Declined', reason=? WHERE po_id=?", &[s("reason"),s("po")])?;
            }
            "books.po_withdrawn" => {
                tables::execute("UPDATE purchase_order SET status='Withdrawn' WHERE po_id=?", &[s("po")])?;
            }
            "books.po_received" => {
                tables::execute("UPDATE purchase_order SET status='Received' WHERE po_id=?", &[s("po")])?;
            }
            "books.invoice_matched" => {
                tables::execute("UPDATE purchase_order SET status='Matched', invoice=? WHERE po_id=?", &[s("invoice"),s("po")])?;
                post(&ev,&p)?;
            }
            other => return Err(format!("unknown event {other}")),
        }
        Ok(())
    }

    fn forget(_: Vec<u64>) -> Result<(), String> {
        Err("erasure isn't part of this slice".into())
    }

    fn answer(name: String, _args: String) -> Result<String, Rejection> {
        let out = match name.as_str() {
            "books.bank" => bank::feed()?,
            "books.transfers" => bank::list()?,
            "books.orders" => {
                let mut names = ORDER.to_vec();
                names.push("changed_at");
                json!(rows(
                    "SELECT p.po_id, p.vendor, p.purpose, p.requested_by, p.cost_center, p.currency, p.amount, p.approved_by, p.status, p.reason, p.invoice, o.changed_at
                       FROM purchase_order p JOIN object o ON o.object_id = p.po_id
                      WHERE o.deleted_at IS NULL ORDER BY o.changed_at DESC LIMIT 100",
                    &[],
                    &names,
                )?)
            }
            "books.ledger" => json!({
                "postings": rows(
                    "SELECT j.journal_id, j.book, j.posted_on, j.source_event, j.rule_id, p.account_id, a.name, p.currency, p.amount, p.cost_center, p.counterparty
                       FROM journal j JOIN posting p ON p.journal_id = j.journal_id
                       JOIN account a ON a.account_id = p.account_id
                      ORDER BY j.posted_on DESC, j.journal_id DESC, p.line LIMIT 100",
                    &[],
                    &["journal", "book", "posted_on", "source_event", "rule", "account", "name", "currency", "amount", "cost_center", "counterparty"],
                )?,
                "balance": rows(
                    "SELECT t.book, t.period_id, t.account_id, a.name, t.net FROM trial_balance t JOIN account a ON a.account_id = t.account_id
                      ORDER BY t.period_id, t.account_id",
                    &[],
                    &["book", "period", "account", "name", "net"],
                )?,
            }),
            _ => return Err(no("not_found", "no such query")),
        };
        Ok(out.to_string())
    }
}

/// Posts one balanced journal for each rule that listens to this event.
fn post(ev: &Event, p: &Json) -> Result<(), String> {
    let day = rules::day(ev.effective_at);
    let period = &day[..7];
    for (rule, lines) in rules::lines(&ev.kind, &day, p)? {
        tables::execute("INSERT OR IGNORE INTO period VALUES (?, 'open')", &[text(period)])?;
        let journal = format!("jrn_{:012}_{}", ev.ordinal, rule.book);
        tables::execute(
            "INSERT INTO journal VALUES (?, ?, ?, ?, ?, ?, NULL, 0)",
            &[text(&journal), text(&rule.book), text(period), text(&day), text(&ev.id), text(&rule.id)],
        )?;
        for (n, (account, amount)) in lines.into_iter().enumerate() {
            tables::execute(
                "INSERT INTO posting VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                &[
                    text(&journal), Value::Integer(n as i64 + 1), text(&rule.book), text(account),
                    text(p["currency"].as_str().unwrap_or_default()), Value::Integer(amount), Value::Integer(amount),
                    p["cost_center"].as_str().map_or(Value::Null, text), text(&ev.object),
                ],
            )?;
        }
        // The trigger refuses to seal a journal that doesn't balance.
        tables::execute("UPDATE journal SET sealed = 1 WHERE journal_id = ?", &[text(&journal)])?;
    }
    Ok(())
}
