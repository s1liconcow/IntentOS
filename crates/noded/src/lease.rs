//! This node's lease (spec sections 4.1 "Reading" and 4.5).

use bytes::Bytes;
use serde_json::json;
use stack_cell::{Etag, LogStore, StoreError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const RENEW: Duration = Duration::from_secs(5);
/// How long after sending a renewal the owner may still answer `fresh` reads.
const FRESH: Duration = Duration::from_secs(12);
/// How long a lease must sit unchanged before someone else may claim the node's cells.
pub const DEAD: Duration = Duration::from_secs(15);

pub fn key(node: &str) -> String {
    format!("nodes/{node}/lease")
}

#[derive(Default)]
pub struct Lease(Mutex<State>);
#[derive(Default)]
struct State {
    renewed: Option<Instant>, // when the last successful renewal was sent
    term: u64,
}

impl Lease {
    /// The current unbroken run of renewals, or None if the lease has lapsed.
    ///
    /// An owner serves `fresh` reads only in the term in which it claimed the cell. After a lapse
    /// another node may already have taken over, and a new renewal doesn't undo that.
    pub fn term(&self) -> Option<u64> {
        let s = self.0.lock().unwrap();
        s.renewed.filter(|t| t.elapsed() < FRESH).map(|_| s.term)
    }

    pub fn age(&self) -> Option<Duration> {
        self.0.lock().unwrap().renewed.map(|t| t.elapsed())
    }

    fn renewed(&self, sent: Instant) {
        let mut s = self.0.lock().unwrap();
        if s.renewed.is_none_or(|t| t.elapsed() >= FRESH) {
            s.term += 1;
        }
        s.renewed = Some(sent);
    }
}

pub fn keep(lease: Arc<Lease>, store: Arc<dyn LogStore>, node: String) {
    std::thread::spawn(move || {
        let (key, boot) = (key(&node), stack_cell::now_micros());
        let mut etag: Option<Etag> = None;
        for seq in 0..u64::MAX {
            let sent = Instant::now();
            let body = Bytes::from(json!({ "node": node, "boot": boot, "seq": seq }).to_string());
            let done = match &etag {
                Some(e) => store.replace(&key, body, e),
                None => match store.get(&key) {
                    Ok(Some((_, e))) => store.replace(&key, body, &e),
                    Ok(None) => store.create(&key, body),
                    Err(e) => Err(e),
                },
            };
            match done {
                Ok(e) => {
                    etag = Some(e);
                    lease.renewed(sent);
                    std::thread::sleep(RENEW.saturating_sub(sent.elapsed()));
                }
                Err(e) => {
                    if !matches!(e, StoreError::Unknown(_)) {
                        println!("lease: {e}");
                    }
                    etag = None;
                    std::thread::sleep(Duration::from_secs(1));
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_lapse_ends_the_term() {
        let lease = Lease::default();
        assert_eq!(lease.term(), None);
        let long_ago = Instant::now() - Duration::from_secs(13);
        lease.renewed(long_ago);
        assert_eq!(lease.term(), None); // sent too long ago to count
        lease.renewed(Instant::now());
        assert_eq!(lease.term(), Some(2));
        lease.renewed(Instant::now());
        assert_eq!(lease.term(), Some(2));
    }
}
