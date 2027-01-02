//! `cell`: durable SQLite with one writer (spec section 4.1).
//!
//! Not in this slice: segments, snapshots, encryption, erasure and splitting. A node always
//! rebuilds its tables by replaying `log/` from slot 1.

mod guard;
mod store;

use anyhow::{Context, Result, bail, ensure};
use bytes::Bytes;
pub use guard::{Db, Guard, Mode};
use rusqlite::config::DbConfig;
use rusqlite::types::ValueRef;
use rusqlite::{Connection, OpenFlags, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use stack_log::{Envelope, Header, Sealed, Slot, hex, seal, sha256, unhex};
use std::path::Path;
use std::rc::Rc;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
pub use store::{Etag, LogStore, Put, StoreError, check, put_slot};

#[derive(Clone, Debug)]
pub struct Command {
    pub id: String,
    pub name: String,
    pub actor: String,
    pub on_behalf_of: Option<String>,
    pub body: Value,
}

#[derive(Clone, Debug)]
pub struct NewEvent {
    pub kind: String,
    pub object: String,
    pub effective_at: Option<i64>,
    pub payload: String,
}

#[derive(Clone, Debug)]
pub struct Event {
    pub id: String,
    pub ordinal: i64,
    pub kind: String,
    pub version: u32,
    pub object: String,
    pub actor: String,
    pub recorded_at: i64,
    pub effective_at: i64,
    pub payload: String,
}

#[derive(Clone, Debug)]
pub struct Rejection {
    pub code: String,
    pub message: String,
    pub detail: Option<Value>,
}

impl Rejection {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Rejection { code: code.into(), message: message.into(), detail: None }
    }
}

/// What a cell's code provides. `identity` implements it natively; apps implement it in Wasm.
pub trait Logic {
    fn schema(&self) -> &str;
    /// Every table and view the schema creates.
    fn tables(&self) -> &[String];
    /// A digest of the code that builds the tables.
    fn projector(&self) -> &str;
    /// The label a new object of this kind starts with.
    fn label(&self, kind: &str) -> &str;
    fn describe(&mut self, db: &Db, object: &str) -> Result<String, Rejection>;
    fn decide(&mut self, db: &Db, cmd: &Command) -> Result<Vec<NewEvent>, Rejection>;
    /// Answers a named query, as JSON.
    fn answer(&mut self, db: &Db, name: &str, args: &str) -> Result<String, Rejection>;
    /// Must be deterministic (CELL-4).
    fn apply(&mut self, db: &Db, event: &Event) -> Result<(), String>;
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Manifest {
    pub epoch: i64,
    pub owner: String,
    pub merged_to: i64,
}

#[derive(Clone, Debug, Serialize)]
pub struct Receipt {
    pub slot: i64,
    pub events: Vec<String>,
    /// What came of it, if it was passed on to a wrapped app.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub outcome: Option<Value>,
}

pub enum Commit {
    /// One answer per command. Everything accepted is in object storage.
    Done(Vec<Result<Receipt, Rejection>>),
    /// Another node holds the slot. Nothing was accepted; this cell must be dropped.
    NotOwner,
    /// The store never confirmed. The commands may or may not have happened; this cell must be dropped.
    Unknown,
}

pub fn now_micros() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_micros() as i64).unwrap_or(0)
}

pub fn prefix(cell: &str) -> String {
    format!("cells/{}/{cell}", &sha256(cell.as_bytes())[..2])
}
pub fn manifest_key(cell: &str) -> String {
    format!("{}/manifest", prefix(cell))
}
pub fn slot_key(cell: &str, slot: i64) -> String {
    format!("{}/log/{slot:020}", prefix(cell))
}

pub fn read_manifest(store: &dyn LogStore, cell: &str) -> Result<Option<(Manifest, Etag)>> {
    match store.get(&manifest_key(cell))? {
        None => Ok(None),
        Some((bytes, etag)) => Ok(Some((serde_json::from_slice(&bytes).context("manifest")?, etag))),
    }
}

fn configure(db: &Connection) -> rusqlite::Result<()> {
    db.pragma_update(None, "foreign_keys", true)?;
    db.set_db_config(DbConfig::SQLITE_DBCONFIG_TRUSTED_SCHEMA, false)?;
    db.set_db_config(DbConfig::SQLITE_DBCONFIG_DEFENSIVE, true)?;
    db.busy_timeout(Duration::from_secs(5))
}

/// A second, read-only connection. WAL mode means it never sees an uncommitted batch (CELL-1).
pub fn open_reader(path: &Path, tables: &[String]) -> Result<(Db, Guard)> {
    let mut db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    configure(&db)?;
    let guard = Guard::install(&mut db, tables)?;
    Ok((Rc::new(db), guard))
}

pub fn last_slot(db: &Connection) -> rusqlite::Result<i64> {
    db.query_row("SELECT last_slot FROM cell_meta", [], |r| r.get(0))
}

/// CELL-10: two copies at the same slot must have the same digest.
pub fn digest(db: &Connection, tables: &[String]) -> Result<String> {
    let mut all = String::new();
    for table in tables.iter().map(String::as_str).chain(["object"]) {
        let mut stmt = db.prepare(&format!("SELECT * FROM \"{table}\""))?;
        let width = stmt.column_count();
        let mut rows = Vec::new();
        let mut found = stmt.query([])?;
        while let Some(row) = found.next()? {
            let mut line = String::new();
            for i in 0..width {
                match row.get_ref(i)? {
                    ValueRef::Null => line.push_str("~|"),
                    ValueRef::Integer(n) => line.push_str(&format!("{n}|")),
                    ValueRef::Text(t) => line.push_str(&format!("{:?}|", String::from_utf8_lossy(t))),
                    ValueRef::Blob(b) => line.push_str(&format!("x{}|", hex(b))),
                    ValueRef::Real(_) => bail!("{table} holds a floating-point number"),
                }
            }
            rows.push(line);
        }
        rows.sort();
        all.push_str(&format!("{table}\n{}\n", rows.join("\n")));
    }
    Ok(sha256(all.as_bytes()))
}

pub struct Cell<L> {
    pub id: String,
    pub db: Db,
    pub guard: Guard,
    pub logic: L,
    pub epoch: i64,
    pub last_slot: i64,
    pub last_ordinal: i64,
    chain: String,
    last_at: i64,
    store: Arc<dyn LogStore>,
}

impl<L: Logic> Cell<L> {
    /// Creates an empty local file. `path` must not exist yet.
    pub fn create(path: &Path, id: &str, logic: L, store: Arc<dyn LogStore>) -> Result<Self> {
        let mut db = Connection::open(path)?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        db.pragma_update(None, "synchronous", "NORMAL")?;
        configure(&db)?;
        db.execute_batch(include_str!("core.sql"))?;
        let core = Self::names(&db)?;
        db.execute_batch(logic.schema()).context("the app's schema")?;
        for (name, on) in Self::names(&db)? {
            ensure!(
                core.contains(&(name.clone(), on.clone())) || logic.tables().contains(&on),
                "the app's schema creates {name}, which isn't in its manifest"
            );
        }
        let chain = "0".repeat(64);
        db.execute(
            "INSERT INTO cell_meta (id, cell_id, projector, epoch, last_slot, last_ordinal, chain) VALUES (1, ?, ?, 0, 0, 0, ?)",
            params![id, logic.projector(), unhex(&chain)?],
        )?;
        let guard = Guard::install(&mut db, logic.tables())?;
        Ok(Cell {
            id: id.into(),
            db: Rc::new(db),
            guard,
            logic,
            epoch: 0,
            last_slot: 0,
            last_ordinal: 0,
            chain,
            last_at: 0,
            store,
        })
    }

    fn names(db: &Connection) -> rusqlite::Result<Vec<(String, String)>> {
        db.prepare("SELECT name, tbl_name FROM sqlite_schema")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect()
    }

    /// Replays slots until one is missing. Returns how many there were.
    pub fn catch_up(&mut self) -> Result<usize> {
        let mut n = 0;
        while let Some((bytes, _)) = self.store.get(&slot_key(&self.id, self.last_slot + 1))? {
            self.replay(&bytes)?;
            n += 1;
        }
        Ok(n)
    }

    fn replay(&mut self, bytes: &[u8]) -> Result<()> {
        let (slot, hash) = Slot::decode(bytes)?;
        let h = &slot.header;
        ensure!(h.cell == self.id && h.slot == self.last_slot + 1, "slot {} is in the wrong place", h.slot);
        ensure!(h.prev == self.chain, "slot {} doesn't follow the one before it", h.slot);
        ensure!(h.epoch >= self.epoch && h.first_ordinal == self.last_ordinal + 1, "slot {} is out of order", h.slot);
        let before = (self.last_ordinal, self.last_at);
        self.db.execute_batch("BEGIN IMMEDIATE")?;
        let done = (|| {
            for (envelope, sealed) in &slot.events {
                let sealed = sealed.as_ref().context("erased payloads aren't part of this slice")?;
                self.append(h.slot, envelope, sealed).map_err(|r| anyhow::anyhow!("{}", r.message))?;
            }
            self.finish(h.slot, h.epoch, &hash)
        })();
        if done.is_err() {
            self.db.execute_batch("ROLLBACK")?;
            (self.last_ordinal, self.last_at) = before;
        }
        done
    }

    /// Commits the open transaction, which now matches the log up to `slot`.
    fn finish(&mut self, slot: i64, epoch: i64, hash: &str) -> Result<()> {
        self.db.execute(
            "UPDATE cell_meta SET epoch = ?, last_slot = ?, last_ordinal = ?, chain = ?",
            params![epoch, slot, self.last_ordinal, unhex(hash)?],
        )?;
        self.db.execute_batch("COMMIT")?;
        (self.last_slot, self.epoch, self.chain) = (slot, epoch, hash.into());
        Ok(())
    }

    /// Adds one event and applies it. The only path by which tables change, live or in replay.
    fn append(&mut self, slot: i64, e: &Envelope, sealed: &Sealed) -> Result<(), Rejection> {
        let broken = |m: String| Rejection::new("rejected", m);
        let sql = |e: rusqlite::Error| broken(e.to_string());
        if e.ordinal != self.last_ordinal + 1 {
            return Err(broken(format!("event {} is out of order", e.ordinal)));
        }
        let bytes = |s: &str| unhex(s).map_err(|e| broken(e.to_string()));
        self.db
            .prepare_cached(
                "INSERT INTO event (ordinal, slot, event_id, type, type_version, object_id, actor, on_behalf_of,
                   command_id, recorded_at, effective_at, policy_version, label, payload_mac, salt, payload)
                 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            )
            .and_then(|mut s| {
                s.execute(params![
                    e.ordinal, slot, e.id, e.kind, e.v, e.object, e.actor, e.on_behalf_of, e.command, e.at, e.effective,
                    e.policy, e.label, unhex(&e.mac).unwrap_or_default(), unhex(&sealed.salt).unwrap_or_default(),
                    sealed.payload.get()
                ])
            })
            .map_err(sql)?;
        bytes(&sealed.salt)?;
        self.db
            .execute(
                "INSERT INTO command VALUES (?1, ?2, ?3, ?3) ON CONFLICT DO UPDATE SET last_ordinal = ?3",
                params![e.command, slot, e.ordinal],
            )
            .map_err(sql)?;
        // The host keeps the shared header, using nothing but the envelope.
        self.db
            .execute(
                "INSERT INTO object VALUES (?1, ?2, ?3, ?4, 1, ?5, NULL)
                 ON CONFLICT DO UPDATE SET version = version + 1, changed_at = ?5",
                params![e.object, kind_of(&e.object), e.actor, e.label, e.at],
            )
            .map_err(sql)?;
        let event = Event {
            id: e.id.clone(),
            ordinal: e.ordinal,
            kind: e.kind.clone(),
            version: e.v,
            object: e.object.clone(),
            actor: e.actor.clone(),
            recorded_at: e.at,
            effective_at: e.effective,
            payload: sealed.payload.get().into(),
        };
        self.guard.with(Mode::Write, || self.logic.apply(&self.db, &event)).map_err(broken)?;
        (self.last_ordinal, self.last_at) = (e.ordinal, e.at);
        Ok(())
    }

    /// Takes the cell over (spec section 4.1, "Taking over a cell", steps 2 to 5).
    ///
    /// `seen` is the manifest the caller read *before* it started watching the owner's lease, so
    /// that an owner that came back and re-claimed the cell in the meantime wins.
    /// Returns false if another node got there first.
    pub fn claim(&mut self, node: &str, seen: Option<&(Manifest, Etag)>) -> Result<bool> {
        let epoch = seen.map_or(1, |(m, _)| m.epoch + 1);
        let next = Manifest { epoch, owner: node.into(), merged_to: 0 };
        let (key, body) = (manifest_key(&self.id), Bytes::from(serde_json::to_vec(&next)?));
        let swapped = match seen {
            None => self.store.create(&key, body),
            Some((_, etag)) => self.store.replace(&key, body, etag),
        };
        match swapped {
            Ok(_) => {}
            Err(StoreError::Exists | StoreError::Mismatch) => return Ok(false),
            Err(e) => return Err(e.into()),
        }
        loop {
            self.catch_up()?;
            if self.epoch > epoch {
                return Ok(false);
            }
            let slot = Slot { header: self.header("open", epoch, 0, self.last_ordinal + 1), events: vec![] };
            let bytes = Bytes::from(slot.encode()?.0);
            let give_up = Instant::now() + Duration::from_secs(20);
            if let Put::Ours = put_slot(&*self.store, &slot_key(&self.id, self.last_slot + 1), &bytes, give_up)? {
                self.replay(&bytes)?;
                break;
            }
        }
        Ok(read_manifest(&*self.store, &self.id)?.is_some_and(|(m, _)| m.epoch == epoch))
    }

    fn header(&self, kind: &str, epoch: i64, count: usize, first_ordinal: i64) -> Header {
        Header {
            cell: self.id.clone(),
            slot: self.last_slot + 1,
            epoch,
            kind: kind.into(),
            first_ordinal,
            count,
            prev: self.chain.clone(),
        }
    }

    /// Commits a batch. `authorize` returns the policy version that allowed command `i`.
    #[allow(clippy::type_complexity)]
    pub fn commit(
        &mut self,
        batch: &[Command],
        give_up_after: Duration,
        authorize: &mut dyn FnMut(usize, &Db, &Guard, &mut L) -> Result<i64, Rejection>,
    ) -> Result<Commit> {
        let before = (self.last_ordinal, self.last_at);
        self.db.execute_batch("BEGIN IMMEDIATE")?;
        let staged = self.stage(batch, authorize);
        let undo = |cell: &mut Self| {
            (cell.last_ordinal, cell.last_at) = before;
            cell.db.execute_batch("ROLLBACK")
        };
        let (answers, events) = match staged {
            Ok(s) => s,
            Err(e) => {
                undo(self)?;
                return Err(e);
            }
        };
        if events.is_empty() {
            undo(self)?;
            return Ok(Commit::Done(answers));
        }
        let slot = Slot { header: self.header("batch", self.epoch, events.len(), before.0 + 1), events };
        let (bytes, hash) = slot.encode()?;
        // The transaction stays open until the slot is in object storage.
        let key = slot_key(&self.id, slot.header.slot);
        match put_slot(&*self.store, &key, &Bytes::from(bytes), Instant::now() + give_up_after) {
            Ok(Put::Ours) => {
                self.finish(slot.header.slot, self.epoch, &hash)?;
                Ok(Commit::Done(answers))
            }
            Ok(Put::Theirs) => {
                undo(self)?;
                Ok(Commit::NotOwner)
            }
            Err(_) => {
                undo(self)?;
                Ok(Commit::Unknown)
            }
        }
    }

    #[allow(clippy::type_complexity)]
    fn stage(
        &mut self,
        batch: &[Command],
        authorize: &mut dyn FnMut(usize, &Db, &Guard, &mut L) -> Result<i64, Rejection>,
    ) -> Result<(Vec<Result<Receipt, Rejection>>, Vec<(Envelope, Option<Sealed>)>)> {
        let (mut answers, mut all) = (Vec::new(), Vec::new());
        for (i, cmd) in batch.iter().enumerate() {
            if let Some(answer) = self.receipt(cmd)? {
                answers.push(answer);
                continue;
            }
            let mark = (self.last_ordinal, self.last_at);
            self.db.execute_batch("SAVEPOINT cmd")?;
            let mut run = || {
                let policy = authorize(i, &self.db, &self.guard, &mut self.logic)?;
                let new = self.guard.with(Mode::Read, || self.logic.decide(&self.db, cmd))?;
                if new.is_empty() {
                    return Err(Rejection::new("rejected", "the command changes nothing"));
                }
                let mut events = Vec::new();
                for (n, e) in new.into_iter().enumerate() {
                    let event = self.envelope(cmd, n, e, policy)?;
                    self.append(self.last_slot + 1, &event.0, &event.1)?;
                    events.push(event);
                }
                Ok(events)
            };
            match run() {
                Ok(events) => {
                    self.db.execute_batch("RELEASE cmd")?;
                    let ids = events.iter().map(|(e, _)| e.id.clone()).collect();
                    answers.push(Ok(Receipt { slot: self.last_slot + 1, events: ids, outcome: None }));
                    all.extend(events.into_iter().map(|(e, s)| (e, Some(s))));
                }
                Err(why) => {
                    self.db.execute_batch("ROLLBACK TO cmd; RELEASE cmd")?;
                    (self.last_ordinal, self.last_at) = mark;
                    answers.push(Err(why));
                }
            }
        }
        Ok((answers, all))
    }

    pub fn has_run(&self, command: &str) -> bool {
        let found = self.db.query_row("SELECT count(*) FROM command WHERE command_id = ?", [command], |r| r.get(0));
        found.unwrap_or(false)
    }

    /// G-5: a command that already ran gets its first answer again.
    fn receipt(&self, cmd: &Command) -> Result<Option<Result<Receipt, Rejection>>> {
        let found: Option<(i64, i64, i64)> = self
            .db
            .query_row("SELECT slot, first_ordinal, last_ordinal FROM command WHERE command_id = ?", [&cmd.id], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?))
            })
            .optional()?;
        let Some((slot, first, last)) = found else { return Ok(None) };
        let mut stmt = self.db.prepare_cached("SELECT event_id, actor FROM event WHERE ordinal BETWEEN ? AND ? ORDER BY ordinal")?;
        let rows: Vec<(String, String)> =
            stmt.query_map([first, last], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
        Ok(Some(if rows.iter().all(|(_, actor)| *actor == cmd.actor) {
            Ok(Receipt { slot, events: rows.into_iter().map(|(id, _)| id).collect(), outcome: None })
        } else {
            Err(Rejection::new("invalid", "that command ID has been used"))
        }))
    }

    fn envelope(&self, cmd: &Command, n: usize, e: NewEvent, policy: i64) -> Result<(Envelope, Sealed), Rejection> {
        let broken = |m: String| Rejection::new("rejected", m);
        // Parse and reprint, so a payload is always one line of compact JSON.
        let payload: Value = serde_json::from_str(&e.payload).map_err(|e| broken(e.to_string()))?;
        let (sealed, mac) = seal(payload.to_string()).map_err(|e| broken(e.to_string()))?;
        let label: Option<String> = self
            .db
            .query_row("SELECT label FROM object WHERE object_id = ?", [&e.object], |r| r.get(0))
            .optional()
            .map_err(|e| broken(e.to_string()))?;
        let at = now_micros().max(self.last_at);
        let envelope = Envelope {
            ordinal: self.last_ordinal + 1,
            id: format!("evt_{}_{n}", cmd.id.trim_start_matches("cmd_")),
            kind: e.kind,
            v: 1,
            label: label.unwrap_or_else(|| self.logic.label(kind_of(&e.object)).into()),
            object: e.object,
            actor: cmd.actor.clone(),
            on_behalf_of: cmd.on_behalf_of.clone(),
            command: cmd.id.clone(),
            at,
            effective: e.effective_at.unwrap_or(at),
            policy,
            mac,
        };
        Ok((envelope, sealed))
    }
}

/// An object's ID starts with its kind: `po_01k5` is a `po`.
pub fn kind_of(object: &str) -> &str {
    object.split('_').next().unwrap_or(object)
}
