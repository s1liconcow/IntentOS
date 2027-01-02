//! HTTP Message Signatures (RFC 9421) with a P-256 session key.

use crate::Directory;
use aws_lc_rs::{digest, signature};

/// GW-5: how old a signature may be, in seconds.
const MAX_AGE: i64 = 60;

pub struct Signed<'a> {
    pub method: &'a str,
    pub path: &'a str,
    pub body: &'a [u8],
    pub command_id: Option<&'a str>,
    pub content_digest: Option<&'a str>,
    pub input: &'a str,     // Signature-Input
    pub signature: &'a str, // Signature
}

#[derive(Debug, PartialEq)]
pub struct Refused(pub &'static str);

pub fn content_digest(body: &[u8]) -> String {
    format!("sha-256=:{}:", base64(digest::digest(&digest::SHA256, body).as_ref()))
}

fn base64(bytes: &[u8]) -> String {
    const ABC: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for c in bytes.chunks(3) {
        let n = c.iter().fold(0u32, |n, b| n << 8 | *b as u32) << (8 * (3 - c.len()));
        for i in 0..4 {
            out.push(if i <= c.len() { ABC[(n >> (18 - 6 * i)) as usize & 63] as char } else { '=' });
        }
    }
    out
}

fn unbase64(s: &str) -> Option<Vec<u8>> {
    let (mut out, mut n, mut bits) = (Vec::new(), 0u32, 0);
    for c in s.trim_end_matches('=').bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        };
        (n, bits) = (n << 6 | v as u32, bits + 6);
        if bits >= 8 {
            bits -= 8;
            out.push((n >> bits) as u8);
        }
    }
    Some(out)
}

/// Returns the session ID that signed the request. `now` is in microseconds.
pub fn verify(r: &Signed<'_>, org: &Directory, now: i64) -> Result<String, Refused> {
    // The client may not choose what it signs: only these two lists are accepted.
    let covered = match r.command_id {
        Some(_) => r#"("@method" "@path" "content-digest" "stack-command-id")"#,
        None => r#"("@method" "@path")"#,
    };
    let params = r.input.strip_prefix("sig=").ok_or(Refused("no signature"))?;
    let rest = params.strip_prefix(covered).ok_or(Refused("the signature doesn't cover the request"))?;
    let (created, key) = rest
        .strip_prefix(";created=")
        .and_then(|r| r.split_once(";keyid=\""))
        .and_then(|(c, k)| Some((c.parse::<i64>().ok()?, k.strip_suffix('"')?)))
        .ok_or(Refused("bad signature parameters"))?;
    if (now / 1_000_000).abs_diff(created) > MAX_AGE as u64 {
        return Err(Refused("the signature is too old"));
    }
    let session = org.sessions.get(key).ok_or(Refused("no such session, or it has ended"))?;
    if session.expires_at <= now {
        return Err(Refused("the session has expired"));
    }
    let mut base = format!("\"@method\": {}\n\"@path\": {}\n", r.method, r.path);
    if let Some(id) = r.command_id {
        let digest = content_digest(r.body);
        if r.content_digest != Some(&digest) {
            return Err(Refused("the body doesn't match its digest"));
        }
        base += &format!("\"content-digest\": {digest}\n\"stack-command-id\": {id}\n");
    }
    base += &format!("\"@signature-params\": {params}");
    let sig = r.signature.strip_prefix("sig=:").and_then(|s| s.strip_suffix(':')).and_then(unbase64);
    let public = stack_log::unhex(&session.public_key).map_err(|_| Refused("bad session key"))?;
    signature::UnparsedPublicKey::new(&signature::ECDSA_P256_SHA256_FIXED, public)
        .verify(base.as_bytes(), &sig.ok_or(Refused("bad signature"))?)
        .map_err(|_| Refused("bad signature"))?;
    Ok(key.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::SessionKey;
    use aws_lc_rs::signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, KeyPair};
    use stack_policy::Engine;

    #[test]
    fn only_the_exact_request_passes() {
        let key = EcdsaKeyPair::generate(&ECDSA_P256_SHA256_FIXED_SIGNING).unwrap();
        let public_key = key.public_key().as_ref().iter().map(|b| format!("{b:02x}")).collect();
        let session = SessionKey { person: "person_ada".into(), public_key, place: "office".into(), verified_at: 0, expires_at: i64::MAX };
        let engine = Engine::load(1, "entity Person;", "", serde_json::json!([])).unwrap();
        let org = Directory {
            people: vec![], agents: Default::default(), groups: Default::default(), sample_groups: Default::default(),
            units: Default::default(), organization: Default::default(), sessions: [("ses_1".to_string(), session)].into(), engine,
        };
        let (now, body) = (1_800_000_000_000_000i64, br#"{"name":"x"}"#);
        let digest = content_digest(body);
        let input = r#"sig=("@method" "@path" "content-digest" "stack-command-id");created=1800000000;keyid="ses_1""#;
        let base = format!(
            "\"@method\": POST\n\"@path\": /v1/a\n\"content-digest\": {digest}\n\"stack-command-id\": cmd_1\n\"@signature-params\": {}",
            &input[4..]
        );
        let sig = key.sign(&aws_lc_rs::rand::SystemRandom::new(), base.as_bytes()).unwrap();
        let signature = format!("sig=:{}:", base64(sig.as_ref()));
        let good = || Signed {
            method: "POST", path: "/v1/a", body, command_id: Some("cmd_1"),
            content_digest: Some(&digest), input, signature: &signature,
        };
        assert_eq!(verify(&good(), &org, now), Ok("ses_1".into()));
        assert!(verify(&good(), &org, now + 61_000_000).is_err());
        assert!(verify(&Signed { path: "/v1/b", ..good() }, &org, now).is_err());
        assert!(verify(&Signed { method: "PUT", ..good() }, &org, now).is_err());
        assert!(verify(&Signed { body: b"{}", ..good() }, &org, now).is_err());
        assert!(verify(&Signed { command_id: Some("cmd_2"), ..good() }, &org, now).is_err());
        assert!(verify(&Signed { command_id: None, ..good() }, &org, now).is_err());
        assert!(verify(&Signed { input: &input.replace("ses_1", "ses_2"), ..good() }, &org, now).is_err());
    }
}
