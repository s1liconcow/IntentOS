//! Cloudflare provides the WebSocket transport. Keep validation, permissions,
//! and every meeting state transition in the same Rust implementation.
use super::{Command, Id, Room};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
#[derive(Default)]
pub struct HostedRoom(Room);

#[wasm_bindgen]
impl HostedRoom {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn apply(&mut self, id: Id, message: &str) -> Result<String, JsValue> {
        let cmd: Command = serde_json::from_str(message).map_err(|_| "Invalid meeting command")?;
        Ok(serde_json::to_string(&self.0.apply(id, cmd)).unwrap())
    }
}
