//! A mail transport receipt and its chat message commit in the same Desk slot.
//! A plain post never creates mail, even when it replies to a mail thread.
use super::*;

fn missing() -> Rejection {
    no("not_found", "there's no such shared mailbox")
}

pub fn routes() -> Result<Json, Rejection> {
    // An administrator can manage routing without reading the channel.
    Ok(json!(rows(
        "SELECT channel_id,name,address,mail_mode FROM channel WHERE kind IN ('group','team') ORDER BY address",
        &[],
        "id name address mail_mode",
    )?))
}

pub fn open_group(group: &str) -> Result<Vec<NewEvent>, Rejection> {
    let slug = group.strip_prefix("group_").ok_or_else(missing)?;
    word(slug)?;
    let id = format!("chan_{group}");
    if channel(&id).is_ok() {
        return Err(broken("this group already has a channel"));
    }
    Ok(vec![event(
        "desk.channel_opened",
        &id,
        json!({
            "id":id, "kind":"group", "name":slug, "topic":"Private group", "mail_mode":"both",
            "address":format!("group-{slug}@halden.test"),
            "members":{"teams":[group],"people":[],"agents":[]}
        }),
    )])
}

pub fn configure(p: &Json) -> Result<Vec<NewEvent>, Rejection> {
    let id = str_of(p, "channel")?;
    let c = channel(id)?;
    if !matches!(c["kind"].as_str(), Some("group" | "team")) {
        return Err(missing());
    }
    Ok(vec![event(
        "desk.channel_mail_changed",
        id,
        json!({"mode":p["mode"]}),
    )])
}

fn shared(address: &str) -> Result<Json, Rejection> {
    let c = one(CHANNELS, "address", address, CHANNEL, "mailbox").map_err(|_| missing())?;
    if !matches!(c["kind"].as_str(), Some("group" | "team")) {
        return Err(missing());
    }
    Ok(c)
}

// Resolve by the address stored on the channel, never by a caller-supplied ACL.
pub fn route(address: &str) -> Result<Json, Rejection> {
    let c = shared(address)?;
    let mut r = resource(&c);
    r["mode"] = c["mail_mode"].clone();
    Ok(r)
}

fn personal(person: &str) -> Result<Json, Rejection> {
    let slug = person.strip_prefix("person_").ok_or_else(missing)?;
    Ok(
        json!({"id":format!("chan_mail_{slug}"), "name":"My mail", "kind":"mail", "topic":"Only you",
        "address":format!("{slug}@halden.test"),"mail_mode":"both",
        "members":{"teams":[],"people":[person],"agents":[]}}),
    )
}

// The node has checked the operator, the recipient directory and mail policy.
// Private receipts belong to the addressee, never to the routing operator.
pub fn receive(cmd: &Command, p: &Json) -> Result<Vec<NewEvent>, Rejection> {
    if p["channel"] != "inbox" {
        return Err(broken("only incoming email can be routed"));
    }
    let address = str_of(p, "mailbox")?;
    let slug = address.strip_suffix("@halden.test").ok_or_else(missing)?;
    if slug.starts_with("group-") || slug.starts_with("channel-") {
        shared(address)?;
        outside::send(cmd, p, &cmd.actor)
    } else {
        outside::send(cmd, p, &format!("person_{}", word(slug)?))
    }
}

fn message(
    cmd: &Command,
    id: &str,
    channel: &Json,
    envelope: &Json,
    text: &str,
    inbound: bool,
) -> NewEvent {
    let mid = new_id(cmd, "msg");
    let root = &envelope["root"];
    event(
        "desk.message_posted",
        &mid,
        json!({
            "id":mid, "channel":channel, "text":text, "for":cmd.on_behalf_of,
            "thread":if *root == mid { Json::Null } else { root.clone() },
            "mail":{"link":id,"endpoint":envelope["endpoint"],"mailbox":envelope["mailbox"],
                "subject":envelope["subject"],"direction":if inbound {"in"} else {"out"}}
        }),
    )
}

pub fn bridge(cmd: &Command, p: &Json, mut envelope: Json) -> Result<Vec<NewEvent>, Rejection> {
    let link = new_id(cmd, "link");
    let inbound = envelope["channel"] == "inbox";
    let private = personal(str_of(&envelope, "owner")?)?;
    let c = match p["mailbox"].as_str() {
        None => private,
        Some(address) if address == private["address"] => private,
        Some(address) => shared(address)?,
    };
    let address = str_of(&c, "address")?;
    let cid = str_of(&c, "id")?;
    let subject = p["subject"].as_str().unwrap_or("(No subject)").trim();
    if subject.is_empty() || subject.chars().any(char::is_control) {
        return Err(broken("use a single line for the subject"));
    }
    if let Some(mid) = p["internet_id"].as_str() {
        if !inbound
            || !mid.split_once('@').is_some_and(|(local, domain)| {
                !local.is_empty() && !domain.is_empty() && !domain.contains('@')
                    && !domain.eq_ignore_ascii_case("halden.test")
            })
            || !mid
                .bytes()
                .all(|b| b.is_ascii_graphic() && !matches!(b, b'<' | b'>'))
        {
            return Err(broken("invalid incoming Message-ID"));
        }
        if !rows(
            "SELECT exchange_id FROM exchange WHERE mailbox=? AND internet_id=?",
            &[text(address), text(mid)],
            "id",
        )?
        .is_empty()
        {
            return Err(broken("this mailbox already received that Message-ID"));
        }
    }
    let mut root = new_id(cmd, "msg");
    let mut title = subject.to_string();
    // Resolve RFC references against the full mailbox, even when the operator
    // cannot read it or the message is outside the client's recent chat page.
    if let Some(parent) = p["in_reply_to"].as_str() {
        if !inbound || p["thread"].is_string() {
            return Err(broken("use one incoming email reference"));
        }
        let original = rows(
            "SELECT e.root,e.subject FROM message m JOIN exchange e ON m.mail_link=e.exchange_id
             WHERE m.channel_id=? AND e.mailbox=? AND e.endpoint=?
             AND coalesce(e.internet_id,m.message_id || '@halden.test')=?",
            &[text(cid), text(address), text(str_of(&envelope, "endpoint")?), text(parent)],
            "root subject",
        )?.pop().ok_or_else(|| no("not_found", "the referenced email is unavailable"))?;
        root = str_of(&original, "root")?.to_owned();
        title = str_of(&original, "subject")?.to_owned();
    }
    if let Some(thread) = p["thread"].as_str() {
        let original = rows("SELECT e.subject,e.endpoint FROM message m JOIN exchange e ON m.mail_link=e.exchange_id
            WHERE m.channel_id=? AND m.message_id=? AND m.thread_id IS NULL AND e.mailbox=?",
            &[text(cid), text(thread), text(address)], "subject endpoint")?.pop().ok_or_else(missing)?;
        if original["endpoint"] != envelope["endpoint"] {
            return Err(broken("a reply must use the original correspondent"));
        }
        root = thread.to_owned();
        title = str_of(&original, "subject")?.to_string();
    }
    envelope["subject"] = json!(title);
    envelope["mailbox"] = json!(address);
    envelope["root"] = json!(root);
    envelope["internet_id"] = p["internet_id"].clone();
    // Keep the signed exchange as the primary result of any scheduled job.
    let mut events = vec![event("desk.exchange_sent", &link, envelope.clone())];
    if c["kind"] == "mail" && channel(cid).is_err() {
        events.push(event("desk.channel_opened", cid, c.clone()));
    }
    events.push(message(
        cmd,
        &link,
        &c["id"],
        &envelope,
        str_of(&envelope, "message")?,
        inbound,
    ));
    Ok(events)
}

pub fn incoming_reply(cmd: &Command, x: &Json, p: &Json) -> Result<NewEvent, Rejection> {
    let c = one(
        CHANNELS,
        "address",
        str_of(x, "mailbox")?,
        CHANNEL,
        "mailbox",
    )?;
    Ok(message(
        cmd,
        str_of(x, "id")?,
        &c["id"],
        x,
        str_of(p, "reply")?.trim(),
        true,
    ))
}

pub fn chat() -> Result<Json, Rejection> {
    // Keep active inbox threads addressable from Activity, even when newer
    // traffic has pushed them off the recent page. Apply the same channel ACL.
    let sql = "WITH recent AS (SELECT message_id,thread_id FROM message ORDER BY ordinal DESC LIMIT 400)
        SELECT m.message_id,m.channel_id,m.thread_id,m.author,m.acting_for,m.said_at,m.text,m.about_id,
               m.mail_link,m.direction,x.endpoint,x.mailbox,x.subject,x.status,x.internet_id
        FROM message m LEFT JOIN exchange x ON m.mail_link=x.exchange_id
        WHERE m.message_id IN (SELECT message_id FROM recent UNION SELECT thread_id FROM recent
            UNION SELECT root FROM exchange WHERE channel='inbox' AND status='Received')
        ORDER BY m.ordinal";
    let mut found = in_channels(rows(
        sql,
        &[],
        "id channel thread author for at text about link direction endpoint mailbox subject status internet_id",
    )?)?;
    for row in &mut found {
        let obj = row.as_object_mut().unwrap();
        let meta: serde_json::Map<_, _> = [
            "link",
            "direction",
            "endpoint",
            "mailbox",
            "subject",
            "status",
            "internet_id",
        ]
        .into_iter()
        .map(|k| (k.to_owned(), obj.remove(k).unwrap_or_default()))
        .collect();
        if !meta["link"].is_null() {
            obj.insert("mail".into(), Json::Object(meta));
        }
    }
    Ok(json!(found))
}
