//! Dropped requests, lost replies, random takeovers and owners that don't know they've been
//! replaced. Every acknowledged command must be in the log exactly once, and every copy must agree.

use bytes::Bytes;
use rusqlite::params;
use serde_json::json;
use stack_cell::*;
use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

struct Rng(u64);
impl Rng {
    fn below(&mut self, n: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % n
    }
}

struct Flaky {
    objects: Mutex<BTreeMap<String, Bytes>>,
    rng: Mutex<Rng>,
    percent: u64,
}
impl Flaky {
    fn etag(b: &Bytes) -> Etag {
        Etag(format!("{:?}", b))
    }
    fn write(&self, key: &str, body: Bytes, ok: impl Fn(Option<&Bytes>) -> Result<(), StoreError>) -> Result<Etag, StoreError> {
        let (fails, before) = {
            let mut rng = self.rng.lock().unwrap();
            (rng.below(100) < self.percent, rng.below(2) == 0)
        };
        if fails && before {
            return Err(StoreError::Unknown("dropped".into()));
        }
        let mut objects = self.objects.lock().unwrap();
        let result = ok(objects.get(key)).map(|()| {
            objects.insert(key.into(), body.clone());
            Self::etag(&body)
        });
        if fails { Err(StoreError::Unknown("reply lost".into())) } else { result }
    }
}
impl LogStore for Flaky {
    fn create(&self, key: &str, body: Bytes) -> Result<Etag, StoreError> {
        self.write(key, body, |old| if old.is_some() { Err(StoreError::Exists) } else { Ok(()) })
    }
    fn replace(&self, key: &str, body: Bytes, etag: &Etag) -> Result<Etag, StoreError> {
        self.write(key, body, |old| if old.map(Self::etag).as_ref() == Some(etag) { Ok(()) } else { Err(StoreError::Mismatch) })
    }
    fn get(&self, key: &str) -> Result<Option<(Bytes, Etag)>, StoreError> {
        Ok(self.objects.lock().unwrap().get(key).map(|b| (b.clone(), Self::etag(b))))
    }
}

struct Tally(Vec<String>);
impl Logic for Tally {
    fn schema(&self) -> &str {
        "CREATE TABLE tally (object_id TEXT PRIMARY KEY, n INTEGER NOT NULL) STRICT, WITHOUT ROWID;"
    }
    fn tables(&self) -> &[String] {
        &self.0
    }
    fn projector(&self) -> &str {
        "test"
    }
    fn label(&self, _: &str) -> &str {
        "internal"
    }
    fn describe(&mut self, _: &Db, _: &str) -> Result<String, Rejection> {
        Ok("{}".into())
    }
    fn answer(&mut self, _: &Db, _: &str, _: &str) -> Result<String, Rejection> {
        Ok("null".into())
    }
    fn decide(&mut self, _: &Db, cmd: &Command) -> Result<Vec<NewEvent>, Rejection> {
        if cmd.body["n"] == 13 {
            return Err(Rejection::new("rejected", "unlucky"));
        }
        Ok(vec![NewEvent { kind: "t.added".into(), object: "tally_1".into(), effective_at: None, payload: cmd.body.to_string() }])
    }
    fn apply(&mut self, db: &Db, e: &Event) -> Result<(), String> {
        let n = serde_json::from_str::<serde_json::Value>(&e.payload).unwrap()["n"].as_i64();
        db.execute("INSERT INTO tally VALUES (?1, ?2) ON CONFLICT DO UPDATE SET n = n + ?2", params![e.object, n])
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
}

fn run(seed: u64) {
    let dir = std::env::temp_dir().join(format!("takeover-{}-{seed}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let store = Arc::new(Flaky { objects: Default::default(), rng: Mutex::new(Rng(seed * 7919 + 1)), percent: 30 });
    let mut rng = Rng(seed + 1);
    let mut files = 0;
    let mut fresh = || {
        files += 1;
        Cell::create(&dir.join(format!("{files}.db")), "t/x", Tally(vec!["tally".into()]), store.clone()).unwrap()
    };
    // Each node is a cell that believes it's the owner, or nothing.
    let mut nodes: Vec<Option<Cell<Tally>>> = vec![None, None, None];
    let (mut acked, mut expected) = (0, 0);
    for c in 0..40i64 {
        let cmd = Command { id: format!("cmd_{c}"), name: "t.add".into(), actor: "a".into(), on_behalf_of: None, body: json!({ "n": c }) };
        // The client retries the same command, against any node, until someone answers.
        loop {
            let n = rng.below(3) as usize;
            if nodes[n].is_none() {
                let mut cell = fresh();
                let seen = read_manifest(&*store, "t/x").unwrap();
                match cell.claim(&format!("n{n}"), seen.as_ref()) {
                    Ok(true) => nodes[n] = Some(cell),
                    _ => continue,
                }
            }
            let cell = nodes[n].as_mut().unwrap();
            let twice = [cmd.clone(), cmd.clone()]; // the same command twice in one batch
            match cell.commit(&twice, Duration::from_millis(60), &mut |_, _, _, _| Ok(1)).unwrap() {
                Commit::Done(answers) => {
                    let first = format!("{:?}", answers[0]);
                    assert_eq!(first, format!("{:?}", answers[1]));
                    match &answers[0] {
                        Ok(_) => (acked, expected) = (acked + 1, expected + c),
                        Err(why) => assert_eq!(why.message, "unlucky"),
                    }
                    break;
                }
                Commit::NotOwner | Commit::Unknown => nodes[n] = None,
            }
        }
    }
    let digests: Vec<String> = (0..2)
        .map(|_| {
            let mut copy = fresh();
            copy.catch_up().unwrap();
            let (events, commands): (i64, i64) =
                copy.db.query_row("SELECT count(*), count(DISTINCT command_id) FROM event", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
            assert_eq!((events, commands), (acked, acked));
            assert_eq!(copy.db.query_row("SELECT n FROM tally", [], |r| r.get::<_, i64>(0)).unwrap(), expected);
            digest(&copy.db, copy.logic.tables()).unwrap()
        })
        .collect();
    assert_eq!(digests[0], digests[1]);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn no_command_is_lost_or_doubled() {
    std::thread::scope(|s| {
        for t in 0..4 {
            s.spawn(move || (0..10).for_each(|i| run(t * 10 + i)));
        }
    });
}

#[test]
fn nothing_shows_before_it_is_stored_and_apps_stay_in_their_tables() {
    let store = Arc::new(Flaky { objects: Default::default(), rng: Mutex::new(Rng(1)), percent: 0 });
    let path = std::env::temp_dir().join(format!("guard-{}.db", std::process::id()));
    let mut cell = Cell::create(&path, "t/x", Tally(vec!["tally".into()]), store.clone()).unwrap();
    assert!(cell.claim("n", None).unwrap());
    let (reader, guard) = open_reader(&path, &["tally".into()]).unwrap();
    let cmd = Command { id: "cmd_1".into(), name: "t.add".into(), actor: "a".into(), on_behalf_of: None, body: json!({"n": 1}) };
    // Someone else takes the next slot, so the commit must leave no trace.
    let key = slot_key("t/x", 2);
    store.create(&key, Bytes::from_static(b"theirs")).unwrap();
    assert!(matches!(cell.commit(&[cmd], Duration::ZERO, &mut |_, _, _, _| Ok(1)).unwrap(), Commit::NotOwner));
    assert_eq!(reader.query_row("SELECT count(*) FROM tally", [], |r| r.get::<_, i64>(0)).unwrap(), 0);

    let may = |mode, sql: &str| cell.guard.with(mode, || cell.db.prepare(sql).is_ok());
    assert!(may(Mode::Read, "SELECT sum(n) FROM tally"));
    assert!(!may(Mode::Read, "SELECT * FROM event"));
    assert!(!may(Mode::Read, "SELECT random()"));
    assert!(!may(Mode::Read, "DELETE FROM tally"));
    assert!(may(Mode::Write, "DELETE FROM tally"));
    assert!(!may(Mode::Write, "DELETE FROM command"));
    assert!(!may(Mode::Write, "UPDATE object SET owner_id = 'me'"));
    assert!(!may(Mode::Write, "PRAGMA foreign_keys = OFF"));
    assert!(!may(Mode::Write, "CREATE TABLE x (a)"));
    assert!(!guard.with(Mode::Read, || reader.prepare("SELECT * FROM cell_meta").is_ok()));
    std::fs::remove_file(path).unwrap();
}
