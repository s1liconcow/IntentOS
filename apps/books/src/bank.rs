//! In-process bank and filing simulator. No caller supplies an account number,
//! balance, net pay, settlement amount, tax liability or confirmation number.
use super::*;

const OPENING: i64 = 25_000_000;
const SELECT: &str = "SELECT transfer_id,source,owner,rail,reference,beneficiary,amount,withheld,requester,status,released_by,detail,attempt FROM transfer";
const NAMES: &[&str] = &[
    "id",
    "source",
    "owner",
    "rail",
    "reference",
    "beneficiary",
    "amount",
    "withheld",
    "requester",
    "status",
    "released_by",
    "detail",
    "attempt",
];

fn get(id: &str) -> Result<Json, Rejection> {
    rows(&format!("{SELECT} WHERE transfer_id=?"), &[text(id)], NAMES)?
        .pop()
        .ok_or_else(|| no("not_found", "no bank instruction"))
}
fn policy(row: &Json) -> Json {
    let mut attrs = json!({"owner":{"__entity":{"type":"Person","id":row["owner"]}},
        "rail":row["rail"],"amount":row["amount"].as_i64().unwrap() + row["withheld"].as_i64().unwrap()});
    if row["requester"].is_string() {
        attrs["requester"] = json!({"__entity":{"type":"Person","id":row["requester"]}});
    }
    json!({"type":"Transfer","id":row["id"],"attrs":attrs})
}
pub fn describe(id: &str) -> Result<String, Rejection> {
    Ok(policy(&get(id)?).to_string())
}
pub fn list() -> Result<Json, Rejection> {
    let mut list = rows(
        &format!("{SELECT} JOIN object ON object_id=transfer_id ORDER BY changed_at DESC"),
        &[],
        NAMES,
    )?;
    for t in &mut list {
        t["resource"] = policy(t);
    }
    Ok(json!(list))
}
pub fn feed() -> Result<Json, Rejection> {
    let lines = rows(
        "SELECT s.transfer_id,s.delta,s.posted_on,j.journal_id,s.reference FROM statement s
         LEFT JOIN journal j ON s.source_event=j.source_event AND j.sealed=1 AND j.book='actual'
         ORDER BY s.reference DESC",
        &[],
        &["transfer", "delta", "date", "journal", "reference"],
    )?;
    let balance = OPENING
        + lines
            .iter()
            .filter_map(|r| r["delta"].as_i64())
            .sum::<i64>();
    let held = rows("SELECT COALESCE(sum(amount),0) FROM transfer WHERE status IN ('Submitted','Unknown') AND rail NOT IN ('debit','card')",&[], &["held"])?[0]["held"].as_i64().unwrap();
    Ok(json!({"opening":OPENING,"balance":balance,"available":balance-held,"lines":lines}))
}
fn month(reference: &str) -> bool {
    reference.len() == 7
        && reference.as_bytes()[4] == b'-'
        && reference
            .bytes()
            .enumerate()
            .all(|(i, b)| i == 4 || b.is_ascii_digit())
        && matches!(reference[5..].parse::<u32>(), Ok(1..=12))
}
fn event(kind: &str, id: &str, p: Json) -> Vec<NewEvent> {
    vec![NewEvent {
        kind: kind.into(),
        object: id.into(),
        effective_at: None,
        payload: p.to_string(),
    }]
}
fn prepare(cmd: &Command, b: &Json) -> Result<Vec<NewEvent>, Rejection> {
    let id = format!("pay_{}", cmd.id.trim_start_matches("cmd_"));
    let mut requester = Json::Null;
    let mut withheld = 0;
    let mut rail = b["rail"].as_str().unwrap_or_default();
    let (source, reference, to, amount) = match cmd.name.as_str() {
        "books.pay_vendor" => {
            let po = str_of(b, "po")?;
            let order = order(po)?;
            if order["status"] != "Matched" || !matches!(rail, "ach" | "wire") {
                return Err(broken(
                    "match a received invoice before paying by ACH or wire",
                ));
            }
            // The demo bank recognizes only these enrolled payees. Incoming mail cannot change them.
            let to = match str_of(&order, "vendor")?
                .trim()
                .to_ascii_lowercase()
                .as_str()
            {
                "hetzner" => "Hetzner · 4802",
                "northstar" => "Northstar · 1160",
                "isola hotels" => "Isola Hotels · 2305",
                _ => {
                    return Err(broken(
                        "unverified payee. Use an enrolled demo vendor: Hetzner, Northstar or Isola Hotels",
                    ));
                }
            };
            requester = order["requested_by"].clone();
            (
                po.to_string(),
                str_of(&order, "invoice")?.to_string(),
                to,
                order["amount"].as_i64().unwrap(),
            )
        }
        "books.file_tax" => {
            let parent = str_of(b, "transfer")?;
            let pay = get(parent)?;
            if (pay["rail"] != "payroll" && pay["rail"] != "staff") || pay["status"] != "Reconciled"
            {
                return Err(broken(
                    "reconcile the payroll before preparing the withholding return",
                ));
            }
            rail = "tax";
            (
                format!("tax/{parent}"),
                str_of(&pay, "reference")?.to_owned(),
                "Demo revenue office · 941",
                pay["withheld"].as_i64().unwrap(),
            )
        }
        "books.prepare" => {
            let reference = str_of(b, "reference")?.trim().to_ascii_uppercase();
            let gross = b["amount"]
                .as_i64()
                .ok_or_else(|| broken("enter a positive amount"))?;
            let to = match rail {
                "payroll" | "staff" if month(&reference) => {
                    withheld = (gross + 2) / 5;
                    if rail == "staff" {
                        "Mina Farahani · 3341"
                    } else {
                        "Jordan Rice · 2048"
                    }
                }
                "payroll" | "staff" => return Err(broken("enter a pay period as YYYY-MM")),
                "debit" if reference == "INV-204" && gross == 125000 => {
                    "Isola Hotels · mandate M204"
                }
                "card" if reference == "INV-205" && gross == 85000 => {
                    "Oriel Shipping · checkout C205"
                }
                "issue" if !reference.is_empty() && gross <= 50000 => "Ada · equipment only",
                _ => {
                    return Err(broken(
                        "no matching mandate, hosted checkout or card allowance",
                    ));
                }
            };
            (
                format!("{rail}/{reference}"),
                reference,
                to,
                gross - withheld,
            )
        }
        _ => return Err(broken("unsupported instruction")),
    };
    if !rows(
        "SELECT transfer_id FROM transfer WHERE source=?",
        &[text(&source)],
        &["id"],
    )?
    .is_empty()
    {
        return Err(broken(
            "already prepared. Resolve the existing instruction instead of sending a duplicate",
        ));
    }
    Ok(event(
        "books.transfer_prepared",
        &id,
        json!({"source":source,"owner":cmd.actor,"reference":reference,"rail":rail,
        "beneficiary":to,"requester":requester,"amount":amount,"withheld":withheld}),
    ))
}
pub fn decide(cmd: &Command, b: &Json) -> Result<Vec<NewEvent>, Rejection> {
    if !matches!(cmd.name.as_str(), "books.release" | "books.bank_event") {
        return prepare(cmd, b);
    }
    let id = str_of(b, "transfer")?;
    let t = get(id)?;
    if b["attempt"] != t["attempt"] {
        return Err(broken(
            "this response or signature belongs to an earlier attempt",
        ));
    }
    let rail = str_of(&t, "rail")?;
    let amount = t["amount"].as_i64().unwrap();
    let incoming = matches!(rail, "debit" | "card");
    let mut delta = if incoming { amount } else { -amount };
    let mut kind = "books.transfer_updated";
    let status = str_of(&t, "status")?;
    let release = cmd.name == "books.release";
    let route = if release {
        "release"
    } else {
        str_of(b, "outcome")?
    };
    if !release && route == "release" {
        return Err(broken("a separate signature is required"));
    }
    let (state, note) = match (status, route) {
        ("Prepared" | "Rejected" | "Returned", "release") => {
            if !incoming && amount > feed()?["available"].as_i64().unwrap() {
                return Err(broken("insufficient available funds after pending debits"));
            }
            (
                "Submitted",
                match rail {
                    "tax" => "Withholding return filed. Agency acknowledgment pending",
                    "issue" => "Virtual card issued with a single equipment purchase limit",
                    "payroll" | "staff" => {
                        "Payroll sent. One net deposit, withholding held separately"
                    }
                    _ => "Bank instruction submitted. Await the bank feed",
                },
            )
        }
        ("Submitted", "lost") => (
            "Unknown",
            "Reply lost. Look up this same instruction before retrying",
        ),
        ("Unknown", "lookup") => (
            "Submitted",
            "Original reference found. No second submission",
        ),
        ("Submitted", "reject") => (
            "Rejected",
            "Declined by simulator. No money moved. New signature required",
        ),
        ("Submitted", "settle") => {
            kind = "books.bank_posted";
            (
                "Settled",
                match rail {
                    "tax" => "Return accepted and tax debit posted",
                    "payroll" | "staff" => "Net pay deposited and payslip delivered",
                    "issue" => "Equipment charged. Card closed after capture",
                    "ach" | "wire" => "Vendor credited and remittance sent",
                    _ => "Customer payment posted",
                },
            )
        }
        ("Settled", "match") => (
            "Reconciled",
            "Matched the bank reference and signed amount to the cash journal",
        ),
        ("Settled" | "Reconciled", "return") => {
            if matches!(rail, "payroll" | "staff")
                && !rows(
                    "SELECT transfer_id FROM transfer WHERE source=?",
                    &[text(format!("tax/{id}"))],
                    &["id"],
                )?
                .is_empty()
            {
                return Err(broken(
                    "a return was already prepared for this payroll. Escalate the correction to Finance",
                ));
            }
            kind = "books.bank_reversed";
            delta = -delta;
            (
                "Returned",
                "Reversal posted. Original journal preserved. Review before releasing again",
            )
        }
        _ => {
            return Err(broken(
                "that response does not match the current bank state",
            ));
        }
    };
    if route == "match" {
        let net = rows(
            "SELECT s.delta,p.amount FROM statement s
             JOIN journal j ON s.source_event=j.source_event AND j.sealed=1 AND j.book='actual'
             JOIN posting p USING(journal_id)
             WHERE s.transfer_id=? AND s.attempt=? AND s.reversal=0 AND p.counterparty=s.transfer_id
               AND p.account_id='1000' AND p.currency='USD'",
            &[text(id), Value::Integer(t["attempt"].as_i64().unwrap())],
            &["statement", "cash"],
        )?;
        if net.len() != 1 || net[0]["statement"] != delta || net[0]["cash"] != delta {
            return Err(broken("bank amount and ledger differ"));
        }
    }
    Ok(event(
        kind,
        id,
        json!({"status":state,"detail":note,"released_by":if release {json!(cmd.actor)} else {t["released_by"].clone()},
        "attempt":t["attempt"].as_i64().unwrap()+i64::from(release), "currency":"USD","delta":delta,"rail":rail,"reference":t["reference"]}),
    ))
}
pub fn apply(ev: &Event, p: &Json) -> Result<(), String> {
    let id = text(&ev.object);
    let s = |key: &str| p[key].as_str().map_or(Value::Null, text);
    let n = |key: &str| Value::Integer(p[key].as_i64().unwrap());
    if ev.kind == "books.transfer_prepared" {
        tables::execute(
            "INSERT INTO transfer VALUES (?,?,?,?,?,?,?,?,?,'Prepared',NULL,'Awaiting independent release',0)",
            &[
                id,
                s("source"),
                s("owner"),
                s("rail"),
                s("reference"),
                s("beneficiary"),
                n("amount"),
                n("withheld"),
                s("requester"),
            ],
        )?;
    } else {
        tables::execute(
            "UPDATE transfer SET status=?,released_by=?,detail=?,attempt=? WHERE transfer_id=?",
            &[s("status"), s("released_by"), s("detail"), n("attempt"), id],
        )?;
        if ev.kind == "books.bank_posted" || ev.kind == "books.bank_reversed" {
            tables::execute(
                "INSERT INTO statement VALUES (?,?,?,?,?,?,?)",
                &[
                    text(format!("BNK-{:012}", ev.ordinal)),
                    text(&ev.object),
                    n("attempt"),
                    Value::Integer(i64::from(ev.kind == "books.bank_reversed")),
                    text(rules::day(ev.effective_at)),
                    n("delta"),
                    text(&ev.id),
                ],
            )?;
            post(ev, p)?;
        }
    }
    Ok(())
}
