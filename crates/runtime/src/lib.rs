//! `runtime`: runs an app as a WebAssembly component that has nothing it wasn't handed (section 5.5).
//!
//! Every call gets a fresh instance. An app that kept state in its own memory would compute
//! different tables on a node that replayed the log than on the node that wrote it (CELL-4).

mod manifest;

use abi::stack::app::types::{self, Value};
use abi::stack::app::{tables, view};
use anyhow::Result;
pub use manifest::{CommandSpec, Creates, Item, Manifest, Measure, Page, Query, Sends, Wrap};
use rusqlite::types::ValueRef;
use stack_cell::{Command, Db, Event, Logic, NewEvent, Rejection};
use std::sync::Arc;
use std::time::Duration;
use wasmtime::component::{Component, HasSelf, Linker};
use wasmtime::{Config, Engine, Store, StoreLimits, StoreLimitsBuilder};

mod abi {
    wasmtime::component::bindgen!({
        path: "../../wit",
        world: "app",
        imports: { "stack:app/tables.execute": trappable },
    });
}

/// How long one call may take before it's stopped. The spec's limits are 50 ms to decide and 10 ms
/// to apply; this is far looser because the slice runs on an emulated CPU.
const TICKS: u64 = 20;
const TICK: Duration = Duration::from_millis(100);

struct State {
    db: Db,
    writable: bool,
    limits: StoreLimits,
}

fn bind(params: Vec<Value>) -> impl rusqlite::Params {
    rusqlite::params_from_iter(params.into_iter().map(|v| match v {
        Value::Null => rusqlite::types::Value::Null,
        Value::Integer(n) => rusqlite::types::Value::Integer(n),
        Value::Text(t) => rusqlite::types::Value::Text(t),
        Value::Bytes(b) => rusqlite::types::Value::Blob(b),
    }))
}

impl types::Host for State {}

impl view::Host for State {
    fn query(&mut self, sql: String, params: Vec<Value>) -> Result<Vec<Vec<Value>>, String> {
        let run = || -> rusqlite::Result<Result<Vec<Vec<Value>>, String>> {
            let mut stmt = self.db.prepare(&sql)?;
            if !stmt.readonly() {
                return Ok(Err("view.query only reads".into()));
            }
            let width = stmt.column_count();
            let mut found = stmt.query(bind(params))?;
            let mut rows = Vec::new();
            while let Some(row) = found.next()? {
                let mut out = Vec::with_capacity(width);
                for i in 0..width {
                    out.push(match row.get_ref(i)? {
                        ValueRef::Null => Value::Null,
                        ValueRef::Integer(n) => Value::Integer(n),
                        ValueRef::Text(t) => Value::Text(String::from_utf8_lossy(t).into()),
                        ValueRef::Blob(b) => Value::Bytes(b.into()),
                        ValueRef::Real(_) => return Ok(Err("floating-point results aren't allowed".into())),
                    });
                }
                rows.push(out);
            }
            Ok(Ok(rows))
        };
        run().unwrap_or_else(|e| Err(e.to_string()))
    }
}

impl tables::Host for State {
    fn execute(&mut self, sql: String, params: Vec<Value>) -> wasmtime::Result<Result<u64, String>> {
        if !self.writable {
            return Err(wasmtime::Error::msg("tables.execute was called outside apply"));
        }
        let done = self.db.execute(&sql, bind(params));
        Ok(done.map(|n| n as u64).map_err(|e| e.to_string()))
    }
}

/// One app, loaded once per process and shared by every cell that runs it.
#[derive(Clone)]
pub struct App(Arc<Inner>);
struct Inner {
    manifest: Arc<Manifest>,
    schema: String,
    projector: String,
    engine: Engine,
    ready: abi::AppPre<State>,
}

impl App {
    /// # Safety
    /// `code` must come from `tools/pack`. Wasmtime trusts precompiled code completely. The full
    /// design checks a signature first (RUN-2); this slice trusts whoever started the node.
    pub unsafe fn load(manifest: &str, schema: &str, code: &[u8]) -> Result<App> {
        let mut config = Config::new();
        config.epoch_interruption(true);
        let engine = Engine::new(&config)?;
        let component = unsafe { Component::deserialize(&engine, code) }?;
        let mut linker = Linker::new(&engine);
        view::add_to_linker::<_, HasSelf<State>>(&mut linker, |s| s)?;
        tables::add_to_linker::<_, HasSelf<State>>(&mut linker, |s| s)?;
        // Fails if the app imports anything else.
        let ready = abi::AppPre::new(linker.instantiate_pre(&component)?)?;
        let ticker = engine.weak();
        std::thread::spawn(move || {
            while let Some(engine) = ticker.upgrade() {
                engine.increment_epoch();
                drop(engine);
                std::thread::sleep(TICK);
            }
        });
        let manifest = Arc::new(Manifest::parse(manifest)?);
        let projector = stack_log::sha256(&[schema.as_bytes(), code].concat());
        Ok(App(Arc::new(Inner { manifest, schema: schema.into(), projector, engine, ready })))
    }

    pub fn shared_manifest(&self) -> Arc<Manifest> {
        self.0.manifest.clone()
    }

    fn call<T>(&self, db: &Db, writable: bool, f: impl FnOnce(&abi::App, &mut Store<State>) -> wasmtime::Result<T>) -> Result<T, String> {
        let limits = StoreLimitsBuilder::new().memory_size(self.0.manifest.limits.memory_mb << 20).build();
        let mut store = Store::new(&self.0.engine, State { db: db.clone(), writable, limits });
        store.limiter(|s| &mut s.limits);
        store.set_epoch_deadline(TICKS);
        let run = self.0.ready.instantiate(&mut store).and_then(|app| f(&app, &mut store));
        run.map_err(|e| format!("the app failed: {e:#}"))
    }
}

fn flatten<T>(r: Result<Result<T, types::Rejection>, String>) -> Result<T, Rejection> {
    r.map_err(|e| Rejection::new("rejected", e))?.map_err(|r| Rejection::new(&r.code, r.message))
}

impl Logic for App {
    fn schema(&self) -> &str {
        &self.0.schema
    }
    fn tables(&self) -> &[String] {
        &self.0.manifest.cells.tables
    }
    fn projector(&self) -> &str {
        &self.0.projector
    }
    fn label(&self, kind: &str) -> &str {
        self.0.manifest.objects.get(kind).map_or("internal", |o| &o.label)
    }

    fn describe(&mut self, db: &Db, object: &str) -> Result<String, Rejection> {
        flatten(self.call(db, false, |app, s| app.call_describe(s, object)))
    }

    fn decide(&mut self, db: &Db, cmd: &Command) -> Result<Vec<NewEvent>, Rejection> {
        let cmd = types::Command {
            id: cmd.id.clone(),
            name: cmd.name.clone(),
            actor: cmd.actor.clone(),
            now: stack_cell::now_micros() / 1_000_000,
            on_behalf_of: cmd.on_behalf_of.clone(),
            body: cmd.body.to_string(),
        };
        let events = flatten(self.call(db, false, |app, s| app.call_decide(s, &cmd)))?;
        Ok(events
            .into_iter()
            .map(|e| NewEvent { kind: e.kind, object: e.object, effective_at: e.effective_at, payload: e.payload })
            .collect())
    }

    fn answer(&mut self, db: &Db, name: &str, args: &str) -> Result<String, Rejection> {
        flatten(self.call(db, false, |app, s| app.call_answer(s, name, args)))
    }

    fn apply(&mut self, db: &Db, e: &Event) -> Result<(), String> {
        let event = types::Event {
            id: e.id.clone(),
            ordinal: e.ordinal as u64,
            kind: e.kind.clone(),
            version: e.version,
            object: e.object.clone(),
            actor: e.actor.clone(),
            recorded_at: e.recorded_at,
            effective_at: e.effective_at,
            payload: e.payload.clone(),
        };
        self.call(db, true, |app, s| app.call_apply(s, &event))?
    }
}
