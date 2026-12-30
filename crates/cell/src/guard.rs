//! CELL-9: an app can touch only its own tables, enforced by SQLite's authorizer callback.

use rusqlite::Connection;
use rusqlite::hooks::{AuthAction, AuthContext, Authorization};
use std::rc::Rc;
use std::sync::Arc;
use std::sync::atomic::{AtomicU8, Ordering};

#[derive(Clone, Copy, PartialEq, Debug)]
#[repr(u8)]
pub enum Mode {
    Host = 0,
    Read = 1,
    Write = 2,
}

/// What app SQL may call. Nothing here reads a clock, randomness or connection state (CELL-4).
const FUNCTIONS: &[&str] = &[
    "abs", "coalesce", "count", "group_concat", "ifnull", "iif", "json", "json_array", "json_each", "json_extract",
    "json_group_array", "json_group_object", "json_object", "json_valid", "length", "like", "lower", "max", "min",
    "nullif", "printf", "raise", "replace", "round", "substr", "sum", "total", "trim", "upper",
];

#[derive(Clone)]
pub struct Guard(Arc<AtomicU8>);

impl Guard {
    pub fn install(db: &mut Connection, tables: &[String]) -> rusqlite::Result<Guard> {
        let mode = Arc::new(AtomicU8::new(Mode::Host as u8));
        let (seen, tables) = (mode.clone(), tables.to_vec());
        db.authorizer(Some(move |ctx: AuthContext<'_>| {
            let mode = seen.load(Ordering::Relaxed);
            if mode == Mode::Host as u8 {
                return Authorization::Allow;
            }
            let own = |t: &str| tables.iter().any(|x| x == t);
            let ok = match ctx.action {
                AuthAction::Select | AuthAction::Recursive => true,
                // `object` is the one shape every app shares, so apps may read it.
                AuthAction::Read { table_name, .. } => own(table_name) || table_name == "object",
                AuthAction::Function { function_name } => FUNCTIONS.contains(&function_name),
                AuthAction::Insert { table_name }
                | AuthAction::Update { table_name, .. }
                | AuthAction::Delete { table_name } => mode == Mode::Write as u8 && own(table_name),
                _ => false,
            };
            if ok { Authorization::Allow } else { Authorization::Deny }
        }))?;
        Ok(Guard(mode))
    }

    /// Runs `f` with the connection limited to what an app may do.
    pub fn with<T>(&self, mode: Mode, f: impl FnOnce() -> T) -> T {
        struct Reset<'a>(&'a AtomicU8, u8);
        impl Drop for Reset<'_> {
            fn drop(&mut self) {
                self.0.store(self.1, Ordering::Relaxed);
            }
        }
        let _reset = Reset(&self.0, self.0.swap(mode as u8, Ordering::Relaxed));
        f()
    }
}

pub type Db = Rc<Connection>;
