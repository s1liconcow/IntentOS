//! The API (spec section 5.4). Each node answers for the cells it holds; the caller tries another
//! node on `not_owner`. The full design forwards between nodes instead.

use crate::Node;
use crate::actor::{Answer, Handle, Read, Write};
use crate::judge::Caller;
use axum::body::{Bytes, to_bytes};
use axum::extract::{Request, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};
use stack_cell::{Command, Rejection, now_micros};
use stack_identity::{Signed, verify};
use std::sync::Arc;
use tokio::sync::oneshot;

pub struct Gateway {
    pub node: Arc<Node>,
    pub cells: Vec<Handle>,
}

pub async fn serve(State(g): State<Arc<Gateway>>, req: Request) -> Response {
    let (parts, body) = req.into_parts();
    let (method, path) = (parts.method.as_str().to_string(), parts.uri.path().to_string());
    let answer = match to_bytes(body, 64 * 1024).await {
        Err(_) => Err(Rejection::new("invalid", "the body is too large")),
        Ok(body) => match (method.as_str(), path.as_str()) {
            ("GET", "/status") => Ok(status(&g).await),
            ("GET", "/v1/catalog") => Ok(catalog(&g)),
            _ => cell_request(&g, &method, &path, &parts.headers, body).await,
        },
    };
    let (code, body) = match answer {
        Ok(v) => (StatusCode::OK, v),
        Err(r) => {
            let code = match r.code.as_str() {
                "invalid" => 400,
                "unauthenticated" => 401,
                "denied" => 403,
                "not_found" => 404,
                "slow_down" => 429,
                "unknown" | "not_owner" | "stale" | "behind" | "starting" => 503,
                _ => 409,
            };
            (StatusCode::from_u16(code).unwrap(), json!({ "code": r.code, "message": r.message, "detail": r.detail }))
        }
    };
    (code, [(header::CONTENT_TYPE, "application/json")], body.to_string()).into_response()
}

async fn cell_request(g: &Gateway, method: &str, path: &str, headers: &HeaderMap, body: Bytes) -> Answer<Value> {
    let missing = || Rejection::new("not_found", "no such path");
    let rest = path.strip_prefix("/v1/cells/").ok_or_else(missing)?;
    let cell = g.cells.iter().find(|c| rest.strip_prefix(c.id).is_some_and(|r| r.starts_with('/'))).ok_or_else(missing)?;
    let rest = &rest[cell.id.len() + 1..];
    let head = |name: &str| headers.get(name).and_then(|v| v.to_str().ok());
    let is_command = method == "POST" && (rest == "commands" || rest == "check");
    let command_id = head("stack-command-id").filter(|_| is_command);
    let refuse = |why: &str| Rejection::new("unauthenticated", why);
    if is_command && command_id.is_none() {
        return Err(Rejection::new("invalid", "Stack-Command-Id is missing"));
    }
    let org = g.node.directory().ok_or_else(|| Rejection::new("stale", "this node hasn't read org yet"))?;
    let signed = Signed {
        method,
        path,
        body: &body,
        command_id,
        content_digest: head("content-digest"),
        input: head("signature-input").ok_or_else(|| refuse("the request isn't signed"))?,
        signature: head("signature").ok_or_else(|| refuse("the request isn't signed"))?,
    };
    let session = verify(&signed, &org, now_micros()).map_err(|e| refuse(e.0))?;
    let person = org.sessions[&session].person.clone();
    let caller = Caller::Session(session);
    let gone = |_| Rejection::new("unknown", "the node stopped before it answered");

    if let Some(id) = command_id {
        let valid = id.len() <= 64 && id.strip_prefix("cmd_").is_some_and(|r| !r.is_empty() && r.bytes().all(|b| b.is_ascii_alphanumeric()));
        if !valid {
            return Err(Rejection::new("invalid", "a command ID is cmd_ and then letters and digits"));
        }
        let invalid = |m: String| Rejection::new("invalid", m);
        let sent: Value = serde_json::from_slice(&body).map_err(|e| invalid(e.to_string()))?;
        let name = sent["name"].as_str().unwrap_or_default().to_string();
        let spec = cell.manifest.commands.get(&name).ok_or_else(|| invalid("no such command".into()))?;
        spec.check(&sent["body"]).map_err(invalid)?;
        let cmd = Command { id: id.into(), name, on_behalf_of: org.acts_for(&person).map(String::from), actor: person, body: sent["body"].clone() };
        if rest == "check" {
            let (reply, answer) = oneshot::channel();
            cell.read(Read::Check { caller, cmd, reply })?;
            return answer.await.map_err(gone)?;
        }
        let (reply, answer) = oneshot::channel();
        cell.write(Write { caller, cmd, reply })?;
        return Ok(json!(answer.await.map_err(gone)??));
    }
    let at_least = head("stack-at-least").and_then(|v| v.parse().ok()).unwrap_or(0);
    if let Some(object) = rest.strip_prefix("history/").filter(|_| method == "GET") {
        let (reply, answer) = oneshot::channel();
        cell.read(Read::History { caller, object: object.into(), at_least, reply })?;
        return answer.await.map_err(gone)?;
    }
    if let Some(target) = rest.strip_prefix("pages/").filter(|_| method == "GET") {
        // The app's own path and query, in hex, so that the signature covers all of it.
        let target = stack_log::unhex(target).ok().and_then(|b| String::from_utf8(b).ok()).ok_or_else(missing)?;
        let (reply, answer) = oneshot::channel();
        cell.read(Read::Page { caller, target, reply })?;
        return answer.await.map_err(gone)?;
    }
    let name = rest.strip_prefix("queries/").filter(|_| method == "GET").ok_or_else(missing)?;
    let fresh = head("stack-fresh") == Some("true");
    let (reply, answer) = oneshot::channel();
    cell.read(Read::Query { caller, name: name.into(), at_least, fresh, reply })?;
    answer.await.map_err(gone)?
}

/// GW-1: every command and query, generated from the manifests.
fn catalog(g: &Gateway) -> Value {
    let cells = g.cells.iter().map(|c| {
        let commands: Vec<Value> =
            c.manifest.commands.iter().map(|(name, s)| json!({ "name": name, "action": s.action, "body": s.schema(), "sends": s.sends })).collect();
        json!({ "cell": c.id, "commands": commands, "queries": c.manifest.queries.keys().collect::<Vec<_>>() })
    });
    Value::Array(cells.collect())
}

/// What the page's node cards show. A real node would put this behind telemetry.
async fn status(g: &Gateway) -> Value {
    let mut cells = Vec::new();
    for c in &g.cells {
        let (reply, answer) = oneshot::channel();
        let digest = match c.read(Read::Digest { reply }) {
            Ok(()) => answer.await.ok().and_then(Result::ok).unwrap_or(Value::Null),
            Err(_) => Value::Null,
        };
        let s = c.seen.lock().unwrap().clone();
        cells.push(json!({
            "cell": c.id, "slot": s.slot, "epoch": s.epoch, "owner": s.owner, "owning": s.term.is_some(),
            "fresh": c.fresh(&g.node), "copy": digest, "app": c.app(),
        }));
    }
    json!({
        "node": g.node.name,
        "lease_age": g.node.lease.age().map(|a| a.as_secs()),
        "policy": g.node.directory().map(|d| d.engine.version),
        "policy_age": g.node.policy_age(),
        "cells": cells,
    })
}
