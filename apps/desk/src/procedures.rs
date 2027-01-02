//! Small deterministic counterparties for the demo. The request contains
//! observations, never a computed result or a caller-chosen department.
use super::*;

pub fn evaluate(
    channel: &str,
    code: &str,
    message: &str,
    current: Option<&str>,
) -> Result<String, Rejection> {
    let specs: Json =
        serde_json::from_str(include_str!("../../../web/procedures.json")).map_err(broken)?;
    let spec = &specs[code];
    if channel != format!("ops_{}", str_of(spec, "team")?) {
        return Err(broken("wrong department for this operation"));
    }
    let p: Json = serde_json::from_str(message).map_err(broken)?;
    let reference = str_of(&p, "reference")?;
    if reference.is_empty()
        || reference.len() > 48
        || !reference
            .bytes()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'-')
        || p.as_object().is_none_or(|m| m.len() != 3)
    {
        return Err(broken(
            "use an uppercase reference with letters, numbers or hyphens and both measurements",
        ));
    }
    let number = |key: &str| {
        p[key]
            .as_i64()
            .filter(|v| (0..=10_000_000).contains(v))
            .ok_or_else(|| broken("measurements must be whole numbers from 0 through 10 million"))
    };
    let (a, b) = (number("units")?, number("value")?);
    if !rows(
        "SELECT exchange_id FROM exchange WHERE endpoint=? AND channel=? AND exchange_id<>?
        AND json_valid(message) AND json_extract(message,'$.reference')=? LIMIT 1",
        &[
            text(code),
            text(channel),
            text(current.unwrap_or("")),
            text(reference),
        ],
        "id",
    )?
    .is_empty()
    {
        return Err(broken("this operation already exists for the reference"));
    }
    let prior = |key: &str| -> Result<(i64, i64), Rejection> {
        let prev = rows(
            "SELECT message FROM exchange WHERE channel LIKE 'ops_%' AND endpoint=?
            AND status='Complete' AND json_valid(message) AND json_extract(message,'$.reference')=? LIMIT 1",
            &[text(key), text(reference)],
            "data",
        )?
        .pop()
        .ok_or_else(|| {
            broken(format!(
                "first complete {} for {reference}",
                specs[key]["label"]
            ))
        })?;
        let v: Json = serde_json::from_str(str_of(&prev, "data")?).map_err(broken)?;
        Ok((v["units"].as_i64().unwrap(), v["value"].as_i64().unwrap()))
    };
    let receipt = match code {
        "9" if a > 0 && a <= b => format!(
            "Portal linked for {a} seats. {} seats remain available",
            b - a
        ),
        "15" | "46" if a > 0 && b > 0 => format!(
            "Ticket resolved in {a} min. {}",
            if a > b {
                "Escalation recorded"
            } else {
                "Within SLA"
            }
        ),
        "16" if a >= b => format!("{b} licenses reclaimed. {} remain assigned", a - b),
        "27" if a == 1160 && a == b && reference == "NORTHSTAR" => {
            prior("61")?;
            "Call-back matched the bank directory. Supplier verified".into()
        }
        "33" if a > 0 && a <= b => format!("Ticket issued for USD {a}. USD {} unused", b - a),
        "38" if a == b && a > 0 => {
            format!("Period closed with equal debits and credits of USD {a}")
        }
        "39" if b <= 10_000 => format!("Filing accepted. Tax due {} cents", (a * b + 50) / 100),
        "40" if b > 0 => format!(
            "Asset recorded. Straight-line charge {} cents per month",
            a * 100 / b
        ),
        "41" if a >= b => format!(
            "Insurer acknowledged claim for USD {} after deductible",
            a - b
        ),
        "44" if a > 0 && a <= prior("9")?.0 && b > 0 => {
            format!("Order accepted for {a} seats at USD {} annually", a * b)
        }
        "45" if b > 0 && a >= b && a <= prior("44")?.0 => {
            format!("Tenant active with {a} seats and {b} administrators")
        }
        "47" if a >= b => {
            prior("45")?;
            format!(
                "Renewal stopped with {} days to spare. Access ends at term",
                a - b
            )
        }
        "48" if a >= b => {
            prior("45")?;
            format!("Meter accepted {} units", a - b)
        }
        "49" if a > 0 => {
            let (end, start) = prior("48")?;
            let total = (end - start) * a;
            if b > total {
                return Err(broken("credit exceeds usage"));
            }
            format!("Invoice delivered for {} cents after credit", total - b)
        }
        "53" if a > 0 && b == 0 => format!("Reminder delivered at {a} days overdue"),
        "55" if a >= b => format!("Suppressed {b} withdrawn contacts. {} eligible", a - b),
        "56" if a > 0 => {
            let (all, opt) = prior("55")?;
            if a > all - opt {
                return Err(broken("more conversions than eligible recipients"));
            }
            format!(
                "Aggregate report released. {} cents per conversion",
                b * 100 / a
            )
        }
        "59" if a >= b => format!(
            "Erasure receipt for {} records. {b} preserved under hold",
            a - b
        ),
        "60" | "82" if a >= b => format!(
            "Restricted export delivered with {} rows after exclusions",
            a - b
        ),
        "61" if a == 0 && b > 0 => format!("Screening clear. Renew evidence within {b} days"),
        "62" if a > 0 && a == b => format!("Board acknowledged all {a} signed reports"),
        "65" if a >= b && b > 0 => {
            let (tested, quarantine) = prior("68")?;
            if a != tested || b > tested - quarantine {
                return Err(broken("insufficient released stock"));
            }
            format!(
                "Reserved {b} units. {} inspected and free",
                tested - quarantine - b
            )
        }
        "66" if b > 0 && b <= a && a <= prior("65")?.1 => {
            format!("Carrier accepted {a} units across {b} parcels. Customs released")
        }
        "67" if a >= b && a <= prior("66")?.0 => format!(
            "Received {a} returns. Restocked {} units and quarantined {b}",
            a - b
        ),
        "68" if b <= a => format!("Lot inspected. {} released. {b} quarantined", a - b),
        "69" if a + b <= 480 => {
            format!("Technician checked out. {} minutes including travel", a + b)
        }
        "74" if a == b && a > 0 => format!("Containment confirmed for all {a} affected sessions"),
        "75" if a == b && a > 0 => {
            format!("Rotated credential for {a} workloads. Old credential retired")
        }
        "76" if a == b && a > 0 => format!("Retested {a} dependencies. No open findings"),
        "79" | "84" if a >= b => {
            format!("Accepted {} rows. {b} rows isolated for correction", a - b)
        }
        "83" if a > 0 && a <= b => format!("Restore verified with {} minutes of headroom", b - a),
        _ => {
            return Err(broken(
                "the evidence does not meet the conditions for this operation",
            ));
        }
    };
    Ok(format!("{reference} · {receipt}"))
}
