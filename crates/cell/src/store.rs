//! The object storage operations the protocol needs (spec section 4.1, "Interfaces").

use bytes::Bytes;
use std::time::{Duration, Instant};

#[derive(Debug)]
pub enum StoreError {
    Exists,
    Mismatch,
    Unknown(String),
}

impl std::fmt::Display for StoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            StoreError::Exists => write!(f, "the object already exists"),
            StoreError::Mismatch => write!(f, "the object has changed"),
            StoreError::Unknown(why) => write!(f, "object storage didn't answer: {why}"),
        }
    }
}
impl std::error::Error for StoreError {}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Etag(pub String);

pub trait LogStore: Send + Sync {
    /// Writes `key` only if it doesn't exist.
    fn create(&self, key: &str, body: Bytes) -> Result<Etag, StoreError>;
    /// Writes `key` only if its current etag is `etag`.
    fn replace(&self, key: &str, body: Bytes, etag: &Etag) -> Result<Etag, StoreError>;
    fn get(&self, key: &str) -> Result<Option<(Bytes, Etag)>, StoreError>;
}

pub enum Put {
    Ours,
    Theirs,
}

/// Writes a slot once, however many times the network makes us ask.
pub fn put_slot(store: &dyn LogStore, key: &str, body: &Bytes, give_up: Instant) -> Result<Put, StoreError> {
    let mut wait = Duration::from_millis(20);
    loop {
        match store.create(key, body.clone()) {
            Ok(_) => return Ok(Put::Ours),
            Err(StoreError::Exists) => {
                // Either an earlier try of ours landed, or another node holds the slot.
                if let Ok(found) = store.get(key) {
                    let ours = found.is_some_and(|(bytes, _)| bytes == *body);
                    return Ok(if ours { Put::Ours } else { Put::Theirs });
                }
            }
            Err(_) => {} // unknown outcome: ask again with the same bytes
        }
        if Instant::now() >= give_up {
            return Err(StoreError::Unknown("gave up".into()));
        }
        std::thread::sleep(wait);
        wait = (wait * 2).min(Duration::from_secs(1));
    }
}

/// CELL-8: a node refuses to start unless the store really has conditional writes.
pub fn check(store: &dyn LogStore, node: &str) -> anyhow::Result<()> {
    let key = format!("nodes/{node}/probe");
    let _ = store.create(&key, Bytes::from_static(b"1"));
    anyhow::ensure!(
        matches!(store.create(&key, Bytes::from_static(b"2")), Err(StoreError::Exists)),
        "the store accepted a second create"
    );
    let stale = Etag("\"00000000000000000000000000000000\"".into());
    anyhow::ensure!(
        matches!(store.replace(&key, Bytes::from_static(b"3"), &stale), Err(StoreError::Mismatch)),
        "the store accepted a stale compare-and-swap"
    );
    Ok(())
}
