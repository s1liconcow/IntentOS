//! `noded`: runs a node. In this slice every node holds a copy of three cells: `org`, `books/us` and `desk/us`.

mod actor;
mod gateway;
mod judge;
mod lease;
mod s3;

use actor::Hooks;
use anyhow::{Context, Result};
use serde::Deserialize;
use serde_json::{Value, json};
use stack_cell::{Cell, Command, LogStore};
use stack_identity::{Directory, Org};
use stack_runtime::{App, Manifest};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, RwLock};
use std::time::Instant;

pub struct Node {
    pub name: String,
    pub data: PathBuf,
    pub store: Arc<dyn LogStore>,
    pub lease: Arc<lease::Lease>,
    directory: RwLock<Option<Arc<Directory>>>,
    /// The last moment at which this node's copy of `org` was known to be complete.
    confirmed: Mutex<Option<Instant>>,
}

impl Node {
    pub fn directory(&self) -> Option<Arc<Directory>> {
        self.directory.read().unwrap().clone()
    }
    /// Seconds since then, rounded up.
    pub fn policy_age(&self) -> i64 {
        self.confirmed.lock().unwrap().map_or(i64::MAX / 2, |t| t.elapsed().as_millis().div_ceil(1000) as i64)
    }
}

/// Who may use the stack, handed over by whoever starts the node. Stands in for sign-in.
#[derive(Deserialize)]
struct Enroll {
    people: Vec<Value>,
    sessions: Vec<Value>,
    accounts: Value,
    #[serde(default)]
    agents: Vec<Value>,
    /// What the `desk` cell starts with: apps, records and messages.
    #[serde(default)]
    desk: Value,
}

const OPEN_BOOKS: &str = "cmd_openbooksus";
const FILL_DESK: &str = "cmd_filldeskus";

fn setup(id: String, name: &str, body: Value) -> Command {
    Command { id, name: name.into(), actor: stack_identity::SETUP.into(), on_behalf_of: None, body }
}

fn main() -> Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let arg = |name: &str| -> Result<String> {
        let at = args.iter().position(|a| a == name).with_context(|| format!("{name} is missing"))?;
        args.get(at + 1).cloned().with_context(|| format!("{name} needs a value"))
    };
    let (name, listen, app_dir) = (arg("--node")?, arg("--listen")?, PathBuf::from(arg("--app")?));
    let data = PathBuf::from(arg("--data")?);
    std::fs::create_dir_all(&data)?;
    let enroll: Enroll = serde_json::from_slice(&std::fs::read(arg("--enroll")?)?).context("the enroll file")?;
    let read = |file: &str| std::fs::read(app_dir.join(file)).with_context(|| file.to_string());
    let text = |file: &str| Ok::<_, anyhow::Error>(String::from_utf8(read(file)?)?);
    // SAFETY: the operator chose this directory, and tools/pack wrote what's in it.
    let books = unsafe { App::load(&text("app.toml")?, &text("schema.sql")?, &read("books.cwasm")?) }?;
    let desk = unsafe { App::load(&text("desk.toml")?, &text("desk.sql")?, &read("desk.cwasm")?) }?;

    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
    let store: Arc<dyn LogStore> = Arc::new(s3::S3::new(&arg("--store")?, "stack", rt.handle().clone())?);
    let node = Arc::new(Node {
        name,
        data,
        store: store.clone(),
        lease: Default::default(),
        directory: Default::default(),
        confirmed: Default::default(),
    });

    let (n, ready) = (node.clone(), std::thread::spawn({
        let node = node.clone();
        // On its own thread, because the store's calls block and the runtime starts below.
        move || {
            while let Err(e) = stack_cell::check(&*node.store, &node.name) {
                println!("waiting for object storage: {e}");
                std::thread::sleep(std::time::Duration::from_millis(300));
            }
            lease::keep(node.lease.clone(), node.store.clone(), node.name.clone());
        }
    }));

    rt.block_on(async move {
        let listener = tokio::net::TcpListener::bind(&listen).await?;
        while !ready.is_finished() {
            tokio::time::sleep(std::time::Duration::from_millis(5)).await;
        }
        let cells = vec![
            start_org(&n, &enroll)?,
            start_app(&n, "books/us", books, setup(OPEN_BOOKS.into(), "books.open_entity", json!({ "accounts": enroll.accounts }))),
            start_app(&n, "desk/us", desk, setup(FILL_DESK.into(), "desk.import", enroll.desk)),
        ];
        let gateway = gateway::Gateway { cells, node: n.clone() };
        println!("{} is ready on {listen}", n.name);
        let app = axum::Router::new().fallback(gateway::serve).with_state(Arc::new(gateway));
        axum::serve(listener, app).await?;
        Ok(())
    })
}

fn start_org(node: &Arc<Node>, enroll: &Enroll) -> Result<actor::Handle> {
    let policy = json!({
        "version": 1,
        "schema": include_str!("../../../policy/schema.cedarschema"),
        "live": include_str!("../../../policy/live.cedar"),
    });
    let mut chores = vec![setup("cmd_foundorg".into(), "org.found", json!({ "policy": policy, "people": enroll.people, "agents": enroll.agents }))];
    for s in &enroll.sessions {
        let id = s["session"].as_str().context("session")?.replace('_', "");
        chores.push(setup(format!("cmd_{id}"), "org.start_session", s.clone()));
    }
    let (a, b) = (node.clone(), node.clone());
    let left = Mutex::new((chores, 0));
    let hooks = Hooks {
        changed: Box::new(move |cell: &Cell<Org>| {
            *a.directory.write().unwrap() = Directory::read(&cell.db)?.map(Arc::new);
            Ok(())
        }),
        current: Box::new(move |asked| *b.confirmed.lock().unwrap() = Some(asked)),
        // Once for each time this node becomes the owner.
        chores: Box::new(move |cell| {
            let mut left = left.lock().unwrap();
            if left.1 == cell.epoch {
                return vec![];
            }
            left.1 = cell.epoch;
            left.0.clone()
        }),
        probe: true,
    };
    let manifest = Arc::new(Manifest::parse(include_str!("../../identity/org.toml"))?);
    Ok(actor::start(node.clone(), "org", manifest, Org::default(), hooks))
}

/// A cell that runs an app. `first` is the command that fills it, once.
fn start_app(node: &Arc<Node>, id: &'static str, app: App, first: Command) -> actor::Handle {
    let n = node.clone();
    let hooks = Hooks {
        changed: Box::new(|_: &Cell<App>| Ok(())),
        current: Box::new(|_| {}),
        chores: Box::new(move |cell| {
            if n.directory().is_none() || cell.has_run(&first.id) {
                return vec![];
            }
            vec![first.clone()]
        }),
        probe: false,
    };
    actor::start(node.clone(), id, app.shared_manifest(), app, hooks)
}
