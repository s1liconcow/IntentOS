//! Simulated transport inside the component. A request never opens a socket.
//! The signed request, delivery and any later reply all refer to one object.
use super::*;
const SELECT: &str =
    "SELECT exchange_id,owner,sent_by,channel,endpoint,message,status,result,mailbox,subject,root,internet_id FROM exchange";
const FIELDS: &str = "id owner sender channel endpoint message status result mailbox subject root internet_id";
fn get(id: &str) -> Result<Json, Rejection> {
    one(SELECT, "exchange_id", id, FIELDS, "exchange")
}
fn describe(x: &Json) -> Result<Json, Rejection> {
    let mut r = json!({"type":"Exchange","id":x["id"],"attrs":{"owner":entity("Person",&x["owner"]),
        "channel":x["channel"],"endpoint":x["endpoint"]}});
    if let Some(address) = x["mailbox"].as_str() {
        let c = one(CHANNELS, "address", address, CHANNEL, "mailbox")?;
        r["mailbox"] = super::resource(&c);
        r["mailbox"]["mode"] = c["mail_mode"].clone();
    }
    Ok(r)
}
pub fn resource(id: &str) -> Result<Json, Rejection> {
    describe(&get(id)?)
}
pub fn list() -> Result<Json, Rejection> {
    let mut result = rows(
        &format!("{SELECT} JOIN object ON exchange_id=object_id ORDER BY changed_at DESC"),
        &[],
        FIELDS,
    )?;
    for x in &mut result {
        x["resource"] = describe(x)?;
    }
    Ok(json!(result))
}
fn current_build(id: &str) -> Result<String, Rejection> {
    let built=rows("SELECT oid FROM revision r JOIN app a ON r.app_id=a.app_id
        WHERE r.git_id=? AND r.merged_by IS NOT NULL AND r.version+1=a.live_version AND r.blocked=0",
        &[text(id)], "oid")?;
    built
        .first()
        .and_then(|r| r["oid"].as_str())
        .map(str::to_owned)
        .ok_or_else(|| broken("select a merged build that is still published in App store"))
}
fn application(public: &str, data: &str) -> Result<Json, Rejection> {
    let mut fields: Json = serde_json::from_str(data).map_err(broken)?;
    let Some(obj) = fields.as_object_mut() else {
        return Err(broken("expected an application"));
    };
    if obj
        .keys()
        .any(|k| !matches!(k.as_str(), "name" | "email" | "skills" | "portfolio"))
        || obj.values().any(|v| {
            v.as_str()
                .is_none_or(|s| s.trim().is_empty() || s.len() > 400)
        })
        || ["name", "email", "skills"]
            .iter()
            .any(|k| !obj.contains_key(*k))
    {
        return Err(broken(
            "send only the candidate name, email, skills and optional portfolio",
        ));
    }
    let r=rows("SELECT record_id FROM listing WHERE public_id=? AND json_extract(projection,'$.page')='jobs'",
        &[text(public)],"role")?.pop().ok_or_else(||broken("this opening is no longer listed"))?;
    fields["role"] = r["role"].clone();
    fields["listing"] = json!(public);
    workflow::validate("app_hr", "candidate", &fields, None)?;
    Ok(fields)
}
pub fn send(cmd: &Command, p: &Json, person: &str) -> Result<Vec<NewEvent>, Rejection> {
    let id = new_id(cmd, "link");
    let channel = str_of(p, "channel")?;
    let endpoint = str_of(p, "endpoint")?;
    let message = str_of(p, "message")?.trim();
    let is_mail = matches!(channel, "email" | "inbox");
    if !is_mail && ["mailbox", "subject", "thread", "internet_id", "in_reply_to"].iter().any(|k| p.get(k).is_some()) {
        return Err(broken("mail headers only apply to email"));
    }
    if message.is_empty() {
        return Err(broken("add a message or instruction"));
    }
    if channel.starts_with("ops_") {
        let preview = procedures::evaluate(channel, endpoint, message, None)?;
        return Ok(vec![event(
            "desk.exchange_sent",
            &id,
            json!({"owner":person,"sender":cmd.actor,
            "channel":channel,"endpoint":endpoint,"message":message,"status":"Review","result":preview}),
        )]);
    }
    // These are literal addresses, never a URL prefix match. New channels fail closed.
    let allowed = match channel {
        "email" | "inbox" | "calendar" => matches!(
            endpoint,
            "orders@northstar.test" | "hiring@isola.test" | "marta@oriel.test"
        ),
        "web" => matches!(
            endpoint,
            "https://northstar.test/catalog" | "https://isola.test/status"
        ),
        "sms" | "voice" => endpoint == "+1 202 555 0147",
        "file" => endpoint == "northstar.test/inbound",
        "post" | "ship" => endpoint == "Northstar receiving",
        "device" => endpoint == "Laptop HR-031",
        "account" | "badge" => endpoint == "Starter HR-031",
        "model" => endpoint == "Local triage",
        "dns" => endpoint == "careers.halden.test",
        "verify" | "benefits" => endpoint == "Demo employee 031",
        "apply" => {
            application(endpoint, message)?;
            true
        }
        "deploy" => {
            current_build(endpoint)?;
            true
        }
        _ => false,
    };
    if !allowed {
        return Err(broken("choose a known demo channel and destination"));
    }
    let inbound = matches!(channel, "apply" | "inbox");
    let status = if inbound { "Received" } else { "Queued" };
    let detail = if inbound {
        "Untrusted input. Review before acting."
    } else {
        "Awaiting the simulator"
    };
    let envelope = json!({"owner":person,"sender":cmd.actor,"channel":channel,
        "endpoint":endpoint,"message":message,"status":status,"result":detail});
    if is_mail {
        return mail::bridge(cmd, p, envelope);
    }
    Ok(vec![event("desk.exchange_sent", &id, envelope)])
}

fn delivery(channel: &str, endpoint: &str, message: &str) -> Result<String, Rejection> {
    let detail = match channel {
        "email" => "Mailbox accepted the message. Awaiting a reply.",
        "calendar" => "Invitation delivered. Awaiting RSVP.",
        "sms" => "Message delivered. Awaiting reply.",
        "voice" => "Connected to the simulated customer line.",
        "ship" => "Carrier scanned the parcel at Northstar receiving.",
        "post" => "Signed for at Northstar receiving.",
        "file" => "One file accepted by Northstar. Awaiting business acknowledgment.",
        "web" if endpoint == "https://northstar.test/catalog" => {
            "200 OK · NS-31 starter laptop · USD 1,250 · 18 available"
        }
        "web" => "200 OK · Isola Hotels · All systems operational",
        "verify" => {
            "Employment reference confirmed. A hiring decision still requires human review."
        }
        "benefits" => "Coverage election accepted. Member DEMO-031.",
        "badge" => "Access issued for floor 41 only.",
        "account" => "Starter mailbox and staff profile provisioned.",
        "device" => "Laptop enrolled. Device encryption and screen lock confirmed.",
        "dns" => "Verified careers.halden.test against the simulated job board.",
        "deploy" => {
            return Ok(format!(
                "Health check passed for deployed build {}",
                current_build(endpoint)?
            ));
        }
        "model" => {
            let lower = message.to_lowercase();
            let category = if lower.contains("invoice") || lower.contains("payment") {
                "Finance"
            } else if lower.contains("interview") || lower.contains("hire") {
                "People"
            } else if lower.contains("error") || lower.contains("outage") {
                "Engineering"
            } else {
                "Service desk"
            };
            return Ok(format!(
                "Suggested queue: {category}. An untrusted suggestion only. No action taken."
            ));
        }
        _ => return Err(broken("this channel cannot deliver")),
    };
    Ok(detail.into())
}
fn changed(id: &str, status: &str, result: &str) -> NewEvent {
    event(
        "desk.exchange_updated",
        id,
        json!({"status":status,"result":result}),
    )
}
pub fn authorize(p: &Json) -> Result<Vec<NewEvent>, Rejection> {
    let id = str_of(p, "exchange")?;
    let x = get(id)?;
    if x["status"] != "Review" {
        return Err(broken("this request is not waiting for sign-off"));
    }
    let result = procedures::evaluate(
        str_of(&x, "channel")?,
        str_of(&x, "endpoint")?,
        str_of(&x, "message")?,
        Some(id),
    )?;
    if x["result"] != result {
        return Err(broken("the agreed result has changed"));
    }
    Ok(vec![changed(id, "Queued", &result)])
}
pub fn reply(cmd: &Command, p: &Json) -> Result<Vec<NewEvent>, Rejection> {
    let id = str_of(p, "exchange")?;
    let x = get(id)?;
    let channel = str_of(&x, "channel")?;
    let (status, detail): (&str, String) = match (str_of(&x, "status")?, str_of(p, "outcome")?) {
        ("Queued", "deliver") if channel.starts_with("ops_") => {
            let result = procedures::evaluate(
                channel,
                str_of(&x, "endpoint")?,
                str_of(&x, "message")?,
                Some(id),
            )?;
            ("Complete", result)
        }
        ("Queued", "deliver") => {
            let status = match channel {
                "email" | "calendar" | "sms" | "voice" | "file" => "Delivered",
                "device" | "account" | "badge" | "benefits" | "deploy" | "dns" => "Active",
                _ => "Complete",
            };
            (
                status,
                delivery(channel, str_of(&x, "endpoint")?, str_of(&x, "message")?)?,
            )
        }
        ("Queued", "fail") => (
            "Failed",
            "Simulator refused delivery. Nothing was sent.".into(),
        ),
        ("Failed", "retry") => ("Queued", "Retry with the original reference".into()),
        ("Delivered", "reply") if matches!(channel, "email" | "sms" | "voice") => {
            let reply = str_of(p, "reply")?.trim();
            if reply.is_empty() {
                return Err(broken("supply a reply"));
            }
            ("Answered", format!("Untrusted reply · {reply}"))
        }
        ("Delivered", "accept") if channel == "calendar" => {
            ("Accepted", "Guest accepted the invitation".into())
        }
        ("Delivered", "decline") if channel == "calendar" => {
            ("Declined", "Guest declined. Propose a new time.".into())
        }
        ("Delivered", "accept") if channel == "file" => {
            ("Accepted", "Trading partner accepted the document".into())
        }
        ("Delivered", "decline") if channel == "file" => {
            ("Declined", "Trading partner rejected the document".into())
        }
        ("Active", "revoke") => (
            "Revoked",
            "Simulator confirmed removal of the active resource".into(),
        ),
        ("Received", "archive") => ("Archived", "Closed without taking action".into()),
        _ => return Err(broken("this response does not apply to the current state")),
    };
    let mut events = vec![changed(id, status, &detail)];
    if channel == "email" && status == "Answered" {
        events.push(mail::incoming_reply(cmd, &x, p)?);
    }
    Ok(events)
}
// A signed desk.create still passes all ordinary Cedar and workflow checks.
// Consume the original public submission in the same transaction.
pub fn import(
    id: &str,
    person: &str,
    app: &str,
    kind: &str,
    fields: &Json,
    rec: &str,
) -> Result<NewEvent, Rejection> {
    let x = get(id)?;
    if x["owner"] != person
        || x["channel"] != "apply"
        || x["status"] != "Received"
        || app != "app_hr"
        || kind != "candidate"
        || application(str_of(&x, "endpoint")?, str_of(&x, "message")?)? != *fields
    {
        return Err(broken("review the current unmodified application first"));
    }
    Ok(changed(id, "Imported", rec))
}
pub fn apply(ev: &Event, p: &Json) -> Result<(), String> {
    let s = |k: &str| text(p[k].as_str().unwrap_or_default());
    if ev.kind == "desk.exchange_sent" {
        tables::execute(
            "INSERT INTO exchange VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            &[
                text(&ev.object),
                s("owner"),
                s("sender"),
                s("channel"),
                s("endpoint"),
                s("message"),
                s("status"),
                s("result"),
                p["mailbox"].as_str().map_or(Value::Null, text),
                p["subject"].as_str().map_or(Value::Null, text),
                p["root"].as_str().map_or(Value::Null, text),
                p["internet_id"].as_str().map_or(Value::Null, text),
            ],
        )?;
    } else {
        tables::execute(
            "UPDATE exchange SET status=?,result=? WHERE exchange_id=?",
            &[s("status"), s("result"), text(&ev.object)],
        )?;
    }
    Ok(())
}
