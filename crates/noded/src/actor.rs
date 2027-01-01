//! One cell on this node: a writer thread that follows or owns it, and a reader thread.

use crate::judge::{self, Caller};
use crate::legacy::Program;
use crate::{Node, lease};
use anyhow::Result;
use serde_json::{Value, json};
use stack_cell::{
    Cell, Command, Commit, Etag, Logic, Manifest as CellManifest, Receipt, Rejection, digest, last_slot, open_reader, read_manifest,
    slot_key,
};
use stack_runtime::Manifest;
use std::path::PathBuf;
use std::sync::mpsc::{Receiver, RecvTimeoutError, SyncSender, TrySendError, sync_channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::oneshot;

pub type Answer<T> = Result<T, Rejection>;

pub struct Write {
    pub caller: Caller,
    pub cmd: Command,
    pub reply: oneshot::Sender<Answer<Receipt>>,
}

pub enum Read {
    Query { caller: Caller, name: String, at_least: i64, fresh: bool, reply: oneshot::Sender<Answer<Value>> },
    Check { caller: Caller, cmd: Command, reply: oneshot::Sender<Answer<Value>> },
    History { caller: Caller, object: String, at_least: i64, reply: oneshot::Sender<Answer<Value>> },
    /// A page of a wrapped app, by path and query.
    Page { caller: Caller, target: String, reply: oneshot::Sender<Answer<Value>> },
    Digest { reply: oneshot::Sender<Answer<Value>> },
}

/// What the rest of the node can see of a cell.
#[derive(Clone, Default)]
pub struct Seen {
    pub file: Option<PathBuf>,
    pub slot: i64,
    pub epoch: i64,
    pub owner: Option<String>,
    /// The lease term in which this node claimed the cell. None when it's following.
    pub term: Option<u64>,
}

pub struct Handle {
    pub id: &'static str,
    pub manifest: Arc<Manifest>,
    pub seen: Arc<Mutex<Seen>>,
    program: Option<Arc<Program>>,
    writes: SyncSender<Write>,
    reads: SyncSender<Read>,
}

impl Handle {
    pub fn write(&self, w: Write) -> Answer<()> {
        self.writes.try_send(w).map_err(busy)
    }
    pub fn read(&self, r: Read) -> Answer<()> {
        self.reads.try_send(r).map_err(busy)
    }
    /// How the program behind a wrapped cell is doing on this node. Null for any other cell.
    pub fn app(&self) -> Option<&'static str> {
        self.program.as_ref().map(|p| match (p.quick(), p.arrived()) {
            (Some(true), _) => "running",
            (None, _) => "busy",
            (_, true) => "stopped",
            _ => "missing",
        })
    }
    pub fn fresh(&self, node: &Node) -> bool {
        let term = self.seen.lock().unwrap().term;
        term.is_some() && term == node.lease.term()
    }
}

fn busy<T>(e: TrySendError<T>) -> Rejection {
    match e {
        TrySendError::Full(_) => Rejection::new("slow_down", "too many requests are waiting"),
        TrySendError::Disconnected(_) => Rejection::new("not_owner", "the cell isn't running"),
    }
}

/// Work that differs between cells.
#[allow(clippy::type_complexity)]
pub struct Hooks<L> {
    /// Runs after the tables change.
    pub changed: Box<dyn Fn(&Cell<L>) -> Result<()> + Send>,
    /// Runs when the log was seen to end, with the moment the question was asked.
    pub current: Box<dyn Fn(Instant) + Send>,
    /// Commands the owner should run by itself. They have fixed IDs, so repeats do nothing.
    pub chores: Box<dyn Fn(&Cell<L>) -> Vec<Command> + Send>,
    /// Whether the owner keeps checking that nobody has taken the next slot.
    pub probe: bool,
    /// For a cell that keeps the ledger of a program outside the platform.
    pub wrapped: Option<Wrapped<L>>,
}

/// Everything a cell needs in order to pass commands on to a program.
pub struct Wrapped<L> {
    pub program: Arc<Program>,
    /// Sends an accepted command to the program, and returns the command that records what came of it.
    #[allow(clippy::type_complexity)]
    pub send: Box<dyn Fn(&Cell<L>, &Command) -> Command + Send>,
    /// What came of a command, for whoever sent it.
    pub outcome: fn(&stack_cell::Db, &str) -> Option<Value>,
    /// Finds the item that a page is about.
    pub find: fn(&L, &stack_cell::Db, &str) -> Result<String, Rejection>,
}

struct Actor<L> {
    node: Arc<Node>,
    id: &'static str,
    manifest: Arc<Manifest>,
    logic: L,
    hooks: Hooks<L>,
    seen: Arc<Mutex<Seen>>,
    writes: Receiver<Write>,
    files: u32,
}

pub fn start<L: Logic + Clone + Send + 'static>(node: Arc<Node>, id: &'static str, manifest: Arc<Manifest>, logic: L, hooks: Hooks<L>) -> Handle {
    let (writes, inbox) = sync_channel(5000); // GW-2
    let (reads, questions) = sync_channel(5000);
    let seen = Arc::new(Mutex::new(Seen::default()));
    let handle = Handle { id, manifest: manifest.clone(), seen: seen.clone(), program: hooks.wrapped.as_ref().map(|w| w.program.clone()), writes, reads };
    let reader = (node.clone(), manifest.clone(), logic.clone(), seen.clone());
    let pages = hooks.wrapped.as_ref().map(|w| (w.program.clone(), w.find));
    std::thread::spawn(move || read_loop(reader.0, id, reader.1, reader.2, reader.3, pages, questions));
    let actor = Actor { node, id, manifest, logic, hooks, seen, writes: inbox, files: 0 };
    std::thread::spawn(move || actor.run());
    handle
}

const TICK: Duration = Duration::from_secs(1);

impl<L: Logic + Clone> Actor<L> {
    fn run(mut self) {
        loop {
            // Each time round starts from an empty file, so nothing survives losing the cell.
            if let Err(e) = self.life() {
                println!("{}: {e:#}; starting again from the log", self.id);
            }
            if let Some(w) = &self.hooks.wrapped {
                w.program.stop();
            }
            let old = std::mem::take(&mut *self.seen.lock().unwrap());
            if let Some(f) = old.file {
                let _ = std::fs::remove_file(f);
            }
            std::thread::sleep(Duration::from_millis(200));
        }
    }

    fn life(&mut self) -> Result<()> {
        self.files += 1;
        let file = self.node.data.join(format!("{}-{}.db", self.id.replace('/', "-"), self.files));
        let mut cell = Cell::create(&file, self.id, self.logic.clone(), self.node.store.clone())?;
        self.seen.lock().unwrap().file = Some(file);
        let term = self.follow(&mut cell)?;
        println!("{}: owner, epoch {}, slot {}", self.id, cell.epoch, cell.last_slot);
        self.own(&mut cell, term)
    }

    fn publish(&self, cell: &Cell<L>, owner: Option<String>, term: Option<u64>) {
        let mut s = self.seen.lock().unwrap();
        (s.slot, s.epoch, s.owner, s.term) = (cell.last_slot, cell.epoch, owner, term);
    }

    /// Replays the log until this node owns the cell. Returns the lease term it claimed in.
    fn follow(&mut self, cell: &mut Cell<L>) -> Result<u64> {
        let mut owner: Option<String> = None;
        let mut watch: Option<(CellManifest, Etag, Option<Etag>, Instant)> = None;
        loop {
            let asked = Instant::now();
            let before = cell.last_slot;
            match cell.catch_up() {
                Ok(_) => (self.hooks.current)(asked),
                Err(e) if e.is::<stack_cell::StoreError>() => {}
                Err(e) => return Err(e),
            }
            if cell.last_slot != before {
                (self.hooks.changed)(cell)?;
            }
            // Watch the owner's lease. The manifest must be read before the wait starts: an owner
            // that comes back re-claims the cell, which changes the manifest and beats our claim.
            if let (Some(term), Ok(found)) = (self.node.lease.term(), read_manifest(&*self.node.store, self.id)) {
                owner = found.as_ref().map(|(m, _)| m.owner.clone());
                let claim = match &found {
                    None => true,
                    Some((m, _)) if m.owner == self.node.name => true,
                    Some((m, etag)) => match self.node.store.get(&lease::key(&m.owner)) {
                        Err(_) => false,
                        Ok(l) => {
                            let l = l.map(|(_, e)| e);
                            let same = watch.as_ref().is_some_and(|(_, e, was, _)| e == etag && *was == l);
                            if !same {
                                watch = Some((m.clone(), etag.clone(), l, Instant::now()));
                            }
                            same && watch.as_ref().is_some_and(|w| w.3.elapsed() >= lease::DEAD)
                        }
                    },
                };
                if claim {
                    match cell.claim(&self.node.name, found.as_ref()) {
                        Ok(true) => {
                            self.publish(cell, Some(self.node.name.clone()), Some(term));
                            (self.hooks.changed)(cell)?;
                            return Ok(term);
                        }
                        Ok(false) => {}
                        Err(e) => println!("{}: claim: {e:#}", self.id),
                    }
                }
            }
            self.publish(cell, owner.clone(), None);
            let until = Instant::now() + TICK;
            while let Ok(w) = self.writes.recv_timeout(until.saturating_duration_since(Instant::now())) {
                let _ = w.reply.send(Err(not_owner(&owner)));
            }
        }
    }

    fn own(&mut self, cell: &mut Cell<L>, mut term: u64) -> Result<()> {
        let mut next_tick = Instant::now();
        loop {
            // After a lapse, claim the cell again before serving: see `Lease::term`.
            if let Some(now) = self.node.lease.term()
                && now != term
            {
                match read_manifest(&*self.node.store, self.id) {
                    Ok(Some(m)) if m.0.owner == self.node.name && m.0.epoch == cell.epoch => {
                        if !cell.claim(&self.node.name, Some(&m))? {
                            return Ok(());
                        }
                        term = now;
                        println!("{}: claimed again after a lapse, epoch {}", self.id, cell.epoch);
                    }
                    Ok(m) => {
                        println!("{}: {} owns it now", self.id, m.map_or("nobody".into(), |m| m.0.owner));
                        return Ok(());
                    }
                    Err(_) => {}
                }
            }
            self.publish(cell, Some(self.node.name.clone()), Some(term));
            if Instant::now() >= next_tick {
                next_tick = Instant::now() + TICK;
                if self.hooks.probe {
                    let asked = Instant::now();
                    match self.node.store.get(&slot_key(self.id, cell.last_slot + 1)) {
                        Ok(None) => (self.hooks.current)(asked),
                        Ok(Some(_)) => {
                            println!("{}: someone else wrote slot {}", self.id, cell.last_slot + 1);
                            return Ok(());
                        }
                        Err(_) => {}
                    }
                }
                let chores: Vec<Write> = (self.hooks.chores)(cell)
                    .into_iter()
                    .map(|cmd| Write { caller: Caller::Setup, cmd, reply: oneshot::channel().0 })
                    .collect();
                if !chores.is_empty() && !self.commit(cell, chores)? {
                    return Ok(());
                }
            }
            match self.writes.recv_timeout(next_tick.saturating_duration_since(Instant::now())) {
                Ok(first) => {
                    let batch = self.gather(first);
                    let kept = if self.hooks.wrapped.is_some() { self.pass_on(cell, batch)? } else { self.commit(cell, batch)? };
                    if !kept {
                        return Ok(());
                    }
                }
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return Ok(()),
            }
        }
    }

    /// Up to 1,000 commands, waiting a little for more. (The 4 MB limit isn't needed: bodies are capped.)
    fn gather(&self, first: Write) -> Vec<Write> {
        let until = Instant::now() + Duration::from_millis(self.manifest.cells.linger_ms);
        let mut batch = vec![first];
        while batch.len() < 1000 {
            match self.writes.recv_timeout(until.saturating_duration_since(Instant::now())) {
                Ok(w) => batch.push(w),
                Err(_) => break,
            }
        }
        batch
    }

    /// Takes commands to a program one at a time: into the ledger, then to the program, then what came of
    /// it into the ledger. Only then does the caller hear. Returns false if this node has lost the cell.
    fn pass_on(&mut self, cell: &mut Cell<L>, batch: Vec<Write>) -> Result<bool> {
        for w in batch {
            let (program, outcome) = self.hooks.wrapped.as_ref().map(|h| (h.program.clone(), h.outcome)).expect("the caller checked");
            // The same command again gets its first answer. The program never sees it twice.
            let again = cell.has_run(&w.cmd.id);
            if !again && !program.running() {
                let _ = w.reply.send(Err(Rejection::new("starting", "the app is still starting")));
                continue;
            }
            let Write { caller, cmd, reply } = w;
            let (tell, mut heard) = oneshot::channel();
            if !self.commit(cell, vec![Write { caller, cmd: cmd.clone(), reply: tell }])? {
                let _ = reply.send(heard.try_recv().unwrap_or_else(|_| Err(not_owner(&None))));
                return Ok(false);
            }
            let mut answer = heard.try_recv().unwrap_or_else(|_| Err(not_owner(&None)));
            if let (Ok(_), false) = (&answer, again) {
                let finish = (self.hooks.wrapped.as_ref().expect("still there").send)(cell, &cmd);
                if !self.commit(cell, vec![Write { caller: Caller::Setup, cmd: finish, reply: oneshot::channel().0 }])? {
                    // It was sent, and this node can't say how it ended. Asking again will find out.
                    let _ = reply.send(Err(Rejection::new("unknown", "the app ran, but its outcome wasn't saved; send it again to find out")));
                    return Ok(false);
                }
            }
            if let Ok(receipt) = &mut answer {
                receipt.outcome = outcome(&cell.db, &cmd.id);
                receipt.slot = cell.last_slot;
            }
            let _ = reply.send(answer);
        }
        Ok(true)
    }

    /// Returns false if this node has lost the cell, or can't tell.
    fn commit(&mut self, cell: &mut Cell<L>, batch: Vec<Write>) -> Result<bool> {
        let cmds: Vec<Command> = batch.iter().map(|w| w.cmd.clone()).collect();
        let (node, manifest, id) = (&self.node, &self.manifest, self.id);
        let setup = node.directory().map_or(0, |d| d.engine.version);
        let done = cell.commit(&cmds, Duration::from_secs(60), &mut |i, db, guard, logic| match batch[i].caller {
            // `org` can't ask policy about the events that create it.
            Caller::Setup if id == "org" => Ok(setup),
            _ => judge::command(node, manifest, id, &batch[i].caller, &cmds[i], db, guard, logic),
        })?;
        match done {
            Commit::Done(answers) => {
                if answers.iter().any(|a| a.is_ok()) {
                    // Everything the rest of the node knows changes before anyone hears back.
                    (self.hooks.changed)(cell)?;
                }
                self.seen.lock().unwrap().slot = cell.last_slot;
                for (w, a) in batch.into_iter().zip(answers) {
                    if let (Caller::Setup, Err(e)) = (&w.caller, &a) {
                        println!("{id}: {}: {}", w.cmd.name, e.message);
                    }
                    let _ = w.reply.send(a);
                }
                Ok(true)
            }
            Commit::NotOwner => {
                println!("{id}: another node holds slot {}", cell.last_slot + 1);
                for w in batch {
                    let _ = w.reply.send(Err(not_owner(&None)));
                }
                Ok(false)
            }
            Commit::Unknown => {
                for w in batch {
                    let _ = w.reply.send(Err(Rejection::new("unknown", "object storage didn't confirm the write; send it again")));
                }
                Ok(false)
            }
        }
    }
}

fn not_owner(owner: &Option<String>) -> Rejection {
    let mut r = Rejection::new("not_owner", "this node doesn't own that cell");
    r.detail = Some(json!({ "owner": owner }));
    r
}

#[allow(clippy::type_complexity)]
fn read_loop<L: Logic>(
    node: Arc<Node>, id: &'static str, manifest: Arc<Manifest>, mut logic: L, seen: Arc<Mutex<Seen>>,
    pages: Option<(Arc<Program>, fn(&L, &stack_cell::Db, &str) -> Result<String, Rejection>)>, questions: Receiver<Read>,
) {
    let mut open: Option<(PathBuf, stack_cell::Db, stack_cell::Guard)> = None;
    let mut last_digest: Option<(PathBuf, i64, String)> = None;
    for q in questions {
        let s = seen.lock().unwrap().clone();
        if open.as_ref().map(|o| &o.0) != s.file.as_ref() {
            open = s.file.and_then(|f| open_reader(&f, logic.tables()).ok().map(|(db, guard)| (f, db, guard)));
        }
        let Some((file, db, guard)) = &open else {
            let r = Rejection::new("stale", "the cell isn't open yet");
            match q {
                Read::Query { reply, .. } | Read::Check { reply, .. } | Read::History { reply, .. } | Read::Page { reply, .. } => drop(reply.send(Err(r))),
                Read::Digest { reply } => drop(reply.send(Err(r))),
            }
            continue;
        };
        let _ = db.execute_batch("BEGIN");
        let slot = last_slot(db).unwrap_or(0);
        match q {
            Read::Query { caller, name, at_least, fresh, reply } => {
                let is_fresh = || seen.lock().unwrap().term.is_some_and(|t| node.lease.term() == Some(t));
                let answer = if slot < at_least {
                    Err(Rejection::new("behind", format!("this copy has only reached slot {slot}")))
                } else {
                    judge::query(&node, &manifest, id, &caller, &name, db, guard, &mut logic)
                };
                // Checked after reading, so the answer was still fresh when it was read.
                let answer = if fresh && !is_fresh() { Err(not_owner(&None)) } else { answer };
                let _ = reply.send(answer.map(|rows| json!({ "slot": slot, "fresh": is_fresh(), "answer": rows })));
            }
            Read::Check { caller, cmd, reply } => {
                let answer = judge::check(&node, &manifest, id, &caller, &cmd, db, guard, &mut logic);
                let _ = reply.send(answer.map(|a| json!({ "slot": slot, "answer": a })));
            }
            Read::History { caller, object, at_least, reply } => {
                let answer = if slot < at_least {
                    Err(Rejection::new("behind", format!("this copy has only reached slot {slot}")))
                } else {
                    judge::history(&node, &manifest, &caller, &object, db, guard, &mut logic)
                };
                let _ = reply.send(answer.map(|a| json!({ "slot": slot, "answer": a })));
            }
            Read::Page { caller, target, reply } => {
                // Only the owner has the disk, and it might not know yet that it has lost it.
                let fresh = || seen.lock().unwrap().term.is_some_and(|t| node.lease.term() == Some(t));
                let answer = match &pages {
                    None => Err(Rejection::new("not_found", "this app has no pages of its own")),
                    Some(_) if !fresh() => Err(not_owner(&None)),
                    Some((program, _)) if !program.running() => Err(Rejection::new("starting", "the app is still starting")),
                    Some((program, find)) => judge::page(&node, &manifest, id, &caller, &target, db, guard, &mut logic, *find).and_then(|(account, path, query)| {
                        let page = program.page(&account, &path, &query);
                        page.map(|p| p.json()).map_err(|e| Rejection::new("app_failed", format!("{e:#}")))
                    }),
                };
                let answer = if answer.is_ok() && !fresh() { Err(not_owner(&None)) } else { answer };
                let _ = reply.send(answer.map(|a| json!({ "slot": slot, "answer": a })));
            }
            Read::Digest { reply } => {
                if !last_digest.as_ref().is_some_and(|(f, s, _)| f == file && *s == slot) {
                    last_digest = digest(db, logic.tables()).ok().map(|d| (file.clone(), slot, d));
                }
                let _ = reply.send(Ok(json!({ "slot": slot, "digest": last_digest.as_ref().map(|d| &d.2) })));
            }
        }
        let _ = db.execute_batch("COMMIT");
    }
}
