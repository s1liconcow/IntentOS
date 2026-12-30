//! The slot format (spec section 4.1, "What a slot looks like").
//!
//! A slot is a zstd-compressed text file: a header, then an envelope line and a payload line per
//! event, then the SHA-256 of the header and envelope lines.

use anyhow::{Context, Result, bail, ensure};
use aws_lc_rs::{digest, hmac, rand};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Header {
    pub cell: String,
    pub slot: i64,
    pub epoch: i64,
    pub kind: String, // "batch" or "open"
    pub first_ordinal: i64,
    pub count: usize,
    pub prev: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Envelope {
    pub ordinal: i64,
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub v: u32,
    pub object: String,
    pub actor: String,
    #[serde(rename = "for", skip_serializing_if = "Option::is_none", default)]
    pub on_behalf_of: Option<String>,
    pub command: String,
    pub at: i64,
    pub effective: i64,
    pub policy: i64,
    pub label: String,
    pub mac: String,
}

/// The payload exactly as it was hashed, with the salt that keys its HMAC.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Sealed {
    pub salt: String,
    pub payload: Box<serde_json::value::RawValue>,
}

#[derive(Clone, Debug)]
pub struct Slot {
    pub header: Header,
    pub events: Vec<(Envelope, Option<Sealed>)>, // None: the payload was erased
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn unhex(s: &str) -> Result<Vec<u8>> {
    ensure!(s.len().is_multiple_of(2) && s.is_ascii(), "bad hex");
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).context("bad hex")).collect()
}

pub fn sha256(bytes: &[u8]) -> String {
    hex(digest::digest(&digest::SHA256, bytes).as_ref())
}

fn mac(salt: &[u8], payload: &str) -> String {
    hex(hmac::sign(&hmac::Key::new(hmac::HMAC_SHA256, salt), payload.as_bytes()).as_ref())
}

/// Seals a payload under a fresh random salt. Returns it with its HMAC.
pub fn seal(payload: String) -> Result<(Sealed, String)> {
    let mut salt = [0u8; 32];
    rand::fill(&mut salt).map_err(|_| anyhow::anyhow!("no randomness"))?;
    let mac = mac(&salt, &payload);
    let payload = serde_json::value::RawValue::from_string(payload)?;
    Ok((Sealed { salt: hex(&salt), payload }, mac))
}

impl Slot {
    /// The bytes to store, and the slot's hash.
    pub fn encode(&self) -> Result<(Vec<u8>, String)> {
        let header = serde_json::to_string(&self.header)? + "\n";
        let (mut text, mut hashed) = (header.clone(), header);
        for (envelope, sealed) in &self.events {
            let envelope = serde_json::to_string(envelope)? + "\n";
            hashed.push_str(&envelope);
            text.push_str(&envelope);
            text.push_str(&serde_json::to_string(sealed)?);
            text.push('\n');
        }
        let hash = sha256(hashed.as_bytes());
        text.push_str(&hash);
        text.push('\n');
        Ok((zstd::bulk::compress(text.as_bytes(), 3)?, hash))
    }

    /// Reads a slot and checks its hash and every payload's HMAC.
    pub fn decode(bytes: &[u8]) -> Result<(Slot, String)> {
        let text = String::from_utf8(zstd::stream::decode_all(bytes)?)?;
        let lines: Vec<&str> = text.lines().collect();
        ensure!(lines.len() >= 2 && lines.len().is_multiple_of(2), "wrong number of lines");
        let (hash, body) = lines.split_last().unwrap();
        let hashed: String =
            body.iter().enumerate().filter(|(i, _)| i % 2 == 1 || *i == 0).map(|(_, l)| format!("{l}\n")).collect();
        ensure!(sha256(hashed.as_bytes()) == **hash, "slot hash doesn't match");
        let header: Header = serde_json::from_str(body[0])?;
        let mut events = Vec::new();
        for pair in body[1..].chunks(2) {
            let envelope: Envelope = serde_json::from_str(pair[0])?;
            let sealed: Option<Sealed> = serde_json::from_str(pair[1])?;
            if let Some(s) = &sealed
                && mac(&unhex(&s.salt)?, s.payload.get()) != envelope.mac
            {
                bail!("payload of event {} doesn't match its HMAC", envelope.ordinal);
            }
            events.push((envelope, sealed));
        }
        ensure!(events.len() == header.count, "wrong event count");
        Ok((Slot { header, events }, hash.to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The example printed in the spec, byte for byte.
    const EXAMPLE: &str = r#"{"cell":"books/us","slot":1042,"epoch":7,"kind":"batch","first_ordinal":88121,"count":1,"prev":"500d4b94a88629e5a11b97653a4dda6911bf3b1ab3f1f545f75ca2d6b42bf3bf"}
{"ordinal":88121,"id":"evt_01k8","type":"books.bill_matched","v":1,"object":"bill_01k7","actor":"agent_ap","for":"person_ada","command":"cmd_01k8","at":1804204800000000,"effective":1804204800000000,"policy":312,"label":"confidential","mac":"12351fcf900adc5bf8742128c385432f2c4781d7ddf339ec47f8f4ad58d8e268"}
{"salt":"7e2b946c56b563af549db16497318635790dd6dda40c3112e61b71b0aeb204ad","payload":{"bill":"bill_01k7","po":"po_01k5","currency":"USD","amount":500000}}
ac19cf9b9a1b77ee936ff33c3551d0a2e490ed5c8862fae70e2d23b9f4f3eb58
"#;

    #[test]
    fn reads_and_rewrites_the_example_in_the_spec() {
        let (slot, hash) = Slot::decode(&zstd::bulk::compress(EXAMPLE.as_bytes(), 3).unwrap()).unwrap();
        let (bytes, again) = slot.encode().unwrap();
        assert_eq!(hash, again);
        assert_eq!(String::from_utf8(zstd::stream::decode_all(&bytes[..]).unwrap()).unwrap(), EXAMPLE);
    }

    #[test]
    fn a_payload_can_be_erased_but_not_changed() {
        let decode = |text: String| Slot::decode(&zstd::bulk::compress(text.as_bytes(), 3).unwrap());
        assert!(decode(EXAMPLE.replace("500000}", "500001}")).is_err());
        assert!(decode(EXAMPLE.replace("agent_ap", "agent_xx")).is_err());
        let line = EXAMPLE.lines().nth(2).unwrap();
        let (slot, _) = decode(EXAMPLE.replace(line, "null")).unwrap();
        assert!(slot.events[0].1.is_none());
    }
}
