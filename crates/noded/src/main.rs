//! `noded`: runs a node. In this slice every node holds a copy of four cells: `org`, `books/us`, `desk/us` and `legacy/tickets`.

mod actor;
mod gateway;
mod judge;
mod lease;
mod legacy;
mod s3;

use actor::Hooks;
use anyhow::{Context, Result};
use serde::Deserialize;
use serde_json::{Value, json};
use stack_cell::{Cell, Command, LogStore};
use stack_identity::{Directory, Org};
use stack_runtime::{App, Manifest};
use stack_wrap::Wrapped;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, RwLock};
use std::time::Instant;

struct HrEvidence {
    action: String,
    employee: String,
    subject: Option<String>,
}

pub struct Node {
    pub name: String,
    pub data: PathBuf,
    pub store: Arc<dyn LogStore>,
    pub lease: Arc<lease::Lease>,
    directory: RwLock<Option<Arc<Directory>>>,
    // Minimal handoff from the local Desk replica. Never copy review text,
    // candidate contact details or compensation into the directory.
    hr: RwLock<HashMap<String, HrEvidence>>,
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
    #[serde(default)]
    groups: Vec<Value>,
    /// What the `desk` cell starts with: apps, records and messages, and then the cases its engines work out.
    #[serde(default)]
    desk: Value,
}

const OPEN_BOOKS: &str = "cmd_openbooksus";
/// The first of them, and the rest have a number after it.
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

    let tickets = Wrapped::new(Manifest::parse(&text("tickets.toml")?)?, &text("tickets.sql")?)?;
    let program = legacy::Program::new(Manifest::parse(&text("tickets.toml")?)?.wrap.context("tickets.toml has no wrap section")?, PathBuf::from(arg("--legacy")?), data.join("legacy"), arg("--store")?);

    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build()?;
    let store: Arc<dyn LogStore> = Arc::new(s3::S3::new(&arg("--store")?, "stack", rt.handle().clone())?);
    let node = Arc::new(Node {
        name,
        data,
        store: store.clone(),
        lease: Default::default(),
        directory: Default::default(),
        hr: Default::default(),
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
        let parts = match enroll.desk.clone() {
            Value::Array(parts) => parts,
            whole => vec![whole],
        };
        let mut fill: Vec<_> = parts.into_iter().enumerate()
            .map(|(i, part)| setup(if i == 0 { FILL_DESK.into() } else if part.get("calendars").is_some() { "cmd_defaultcalendars".into() } else { format!("{FILL_DESK}{i}") }, "desk.import", part)).collect();
        for group in &enroll.groups {
            let slug = group["slug"].as_str().context("sample group slug")?;
            let id = format!("group_{slug}");
            fill.push(setup(format!("cmd_group{slug}"), "desk.import", json!({"sample_group":id})));
            if let Some(example) = group.get("example") {
                fill.push(setup(format!("cmd_mail{slug}"), "desk.import", json!({
                    "sample_group":id,"example":example,"owner":group["members"][0],
                })));
            }
        }
        let cells = vec![
            start_org(&n, &enroll)?,
            start_app(&n, "books/us", books, vec![setup(OPEN_BOOKS.into(), "books.open_entity", json!({ "accounts": enroll.accounts }))]),
            start_app(&n, "desk/us", desk, fill),
            start_wrapped(&n, "legacy/tickets", tickets, program),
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
        "version": 3,
        "schema": include_str!("../../../policy/schema.cedarschema"),
        "live": include_str!("../../../policy/live.cedar"),
    });
    let upgraded_agents = enroll.agents.clone();
    let mut chores = vec![setup("cmd_foundorg".into(), "org.found", json!({ "policy": policy, "people": enroll.people, "agents": enroll.agents }))];
    if !enroll.groups.is_empty() {
        let groups: Vec<_> = enroll.groups.iter().map(|g| json!({
            "slug":g["slug"], "name":g["name"], "description":g["description"], "members":g["members"]
        })).collect();
        chores.push(setup("cmd_samplegroups".into(), "org.seed_groups", json!({"groups":groups})));
    }
    for s in &enroll.sessions {
        let id = s["session"].as_str().context("session")?.replace('_', "");
        chores.push(setup(format!("cmd_{id}"), "org.start_session", s.clone()));
    }
    let (a, b, owner) = (node.clone(), node.clone(), node.clone());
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
            let mut commands = left.0.clone();
            // Existing desks replay their original policy. Upgrade it once without re-enrolling anyone.
            if cell.has_run("cmd_foundorg") {
                commands.remove(0);
                if owner.directory().is_some_and(|d| d.engine.version < 3) {
                    commands.insert(0, setup("cmd_upgradepolicy3".into(), "org.upgrade_policy", json!({ "policy": policy, "agents": upgraded_agents })));
                }
            }
            commands
        }),
        probe: true,
        wrapped: None,
    };
    let manifest = Arc::new(Manifest::parse(include_str!("../../identity/org.toml"))?);
    Ok(actor::start(node.clone(), "org", manifest, Org::default(), hooks))
}

/// A cell that runs an app. `first` are the commands that fill it, once each.
fn start_app(node: &Arc<Node>, id: &'static str, app: App, first: Vec<Command>) -> actor::Handle {
    let (n, reader) = (node.clone(), node.clone());
    let hooks = Hooks {
        changed: Box::new(move |cell: &Cell<App>| {
            if id == "desk/us" {
                // Only an employee with an approved hire or a shared,
                // signed review for an active employee supplies evidence.
                let mut q = cell.db.prepare_cached(
                    "SELECT e.record_id, 'org.grant', e.title, NULL
                     FROM record e JOIN record c ON c.record_id=json_extract(e.fields,'$.candidate')
                     JOIN record j ON j.record_id=json_extract(c.fields,'$.role')
                     WHERE j.app_id='app_hr' AND j.kind='role' AND j.approved_by IS NOT NULL
                       AND json_extract(j.fields,'$.team')='Engineering' AND e.app_id='app_hr' AND e.kind='employee' AND e.stage IN ('Preboarding','First week','Active')
                       AND c.app_id='app_hr' AND c.kind='candidate' AND c.stage='Hired'
                       AND c.approved_by IS NOT NULL AND e.title=c.title
                     UNION ALL
                     SELECT r.record_id, 'org.promote', e.title, json_extract(r.fields,'$.subject')
                     FROM record r JOIN record e ON e.title=json_extract(r.fields,'$.employee')
                     WHERE r.app_id='app_hr' AND r.kind='performance' AND r.stage='Shared'
                       AND r.approved_by IS NOT NULL AND e.app_id='app_hr' AND e.kind='employee' AND e.stage='Active'
                       AND json_extract(e.fields,'$.manager')=json_extract(r.fields,'$.manager')
                       AND json_type(r.fields,'$.subject')='text'"
                )?;
                let refs = q.query_map([], |r| Ok((r.get(0)?, HrEvidence {
                    action: r.get(1)?, employee: r.get(2)?, subject: r.get(3)?,
                })))?;
                *reader.hr.write().unwrap() = refs.collect::<rusqlite::Result<_>>()?;
            }
            Ok(())
        }),
        current: Box::new(|_| {}),
        chores: Box::new(move |cell| {
            let Some(org) = n.directory() else { return vec![] };
            first.iter().filter(|c| !cell.has_run(&c.id) &&
                c.body["sample_group"].as_str().is_none_or(|id| org.sample_groups.contains(id))).cloned().collect()
        }),
        probe: false,
        wrapped: None,
    };
    actor::start(node.clone(), id, app.shared_manifest(), app, hooks)
}

/// A cell that keeps the ledger of a program outside the platform. Its owner runs the program.
fn start_wrapped(node: &Arc<Node>, id: &'static str, app: Wrapped, program: legacy::Program) -> actor::Handle {
    let (n, program, p) = (node.clone(), Arc::new(program), app.clone());
    let (runs, tries) = (program.clone(), Mutex::new((0, Instant::now())));
    // Whatever goes wrong here is tried again, a little later each time.
    let prepare = move |cell: &Cell<Wrapped>| -> Result<Vec<Command>> {
        let job = |id: &str| id.trim_start_matches("cmd_").to_string();
        let lost: Vec<Command> = stack_wrap::unfinished(&cell.db).iter().map(|id| {
            let why = "the machine stopped while the app was working on it, so look before you send it again";
            setup(format!("cmd_{}end", job(id)), stack_wrap::FINISH, json!({ "job": id, "state": "unknown", "why": why }))
        }).collect();
        if !lost.is_empty() {
            return Ok(lost);
        }
        match stack_wrap::volume(&cell.db) {
            // Each try has a volume of its own, and the one the ledger names is the disk.
            None => Ok(vec![setup(format!("cmd_movein{}", cell.epoch), stack_wrap::IMPORT, runs.import(&format!("tickets-{}-{}", cell.epoch, stack_cell::now_micros()))?)]),
            Some(volume) => runs.start(&volume).map(|_| vec![]),
        }
    };
    let ready = program.clone();
    let hooks = Hooks {
        changed: Box::new(|_: &Cell<Wrapped>| Ok(())),
        current: Box::new(|_| {}),
        chores: Box::new(move |cell| {
            let mut t = tries.lock().unwrap();
            if n.directory().is_none() || !ready.arrived() || ready.running() || Instant::now() < t.1 {
                return vec![];
            }
            prepare(cell).inspect(|_| t.0 = 0).unwrap_or_else(|e| {
                println!("{id}: {e:#}");
                *t = (t.0 + 1, Instant::now() + std::time::Duration::from_secs(1 << t.0.min(4)));
                vec![]
            })
        }),
        probe: false,
        wrapped: Some(actor::Wrapped {
            program: program.clone(),
            send: Box::new(move |_, cmd| {
                let (path, form) = p.form(cmd).expect("only commands with a form get this far");
                let mut body = program.send(&judge::account(&cmd.actor), &path, &form);
                body["job"] = json!(cmd.id);
                let on_behalf_of = Some(cmd.on_behalf_of.clone().unwrap_or_else(|| cmd.actor.clone()));
                Command { on_behalf_of, ..setup(format!("{}end", cmd.id), stack_wrap::FINISH, body) }
            }),
            outcome: stack_wrap::outcome,
            find: Wrapped::find,
        }),
    };
    actor::start(node.clone(), id, app.manifest(), app, hooks)
}
