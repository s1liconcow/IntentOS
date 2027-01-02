//! The desk creates signed invitations. This module establishes the signaling
//! channel for a URL, through the native server or a static site's local worker.
use super::*;
use web_sys::{
    EventTarget, RequestCache, RequestInit, Response, SharedWorker, Url, WorkerOptions, WorkerType,
};

pub enum Bus {
    Socket(WebSocket),
    Local(SharedWorker),
}
impl Drop for Bus {
    fn drop(&mut self) {
        match self {
            Bus::Socket(ws) => {
                let _ = ws.close();
            }
            Bus::Local(worker) => worker.port().close(),
        }
    }
}

async fn fetch(path: &str) -> Result<Response, JsValue> {
    let opts = RequestInit::new();
    opts.set_cache(RequestCache::NoStore);
    let result = web_sys::window()
        .unwrap()
        .fetch_with_str_and_init(path, &opts);
    JsFuture::from(result).await?.dyn_into()
}
async fn static_ice() -> Option<JsValue> {
    let response = fetch("./gvc/ice.json").await.ok()?;
    if !response.ok() {
        return None;
    }
    let ice = JsFuture::from(response.json().ok()?).await.ok()?;
    js_sys::Array::is_array(&ice).then_some(ice)
}

impl Client {
    pub fn local(&self) -> bool {
        matches!(*self.bus.borrow(), Some(Bus::Local(_)))
    }
    pub fn send(&self, cmd: Command) {
        let data = serde_json::to_string(&cmd).unwrap();
        match self.bus.borrow().as_ref() {
            Some(Bus::Socket(ws)) if ws.ready_state() == WebSocket::OPEN => {
                let _ = ws.send_with_str(&data);
            }
            Some(Bus::Local(worker)) => {
                let _ = worker.port().post_message(&data.into());
            }
            _ => (),
        }
    }

    pub async fn connect(self: &Rc<Self>) -> Result<(), JsValue> {
        let link = JsFuture::from(Promise::resolve(&self.launch.call0(&JsValue::NULL)?))
            .await?
            .as_string()
            .ok_or("Missing call URL")?;
        let hash = Url::new(&link)?.hash();
        let room = hash.strip_prefix('#').ok_or("Missing meeting ID")?;
        let status = fetch("./gvc/ping").await?.status();
        if self.closed.get() {
            return Ok(());
        }
        let weak = Rc::downgrade(self);
        let (bus, target, disconnected): (Bus, EventTarget, _) = match status {
            204 => {
                let url = Url::new_with_base(&format!("./gvc/{room}"), &link)?;
                url.set_protocol(if url.protocol() == "https:" {
                    "wss:"
                } else {
                    "ws:"
                });
                let ws = WebSocket::new(&url.href())?;
                let closed = EventListener::new(&ws, "close", move |_| {
                    if let Some(c) = weak.upgrade() {
                        c.close("Connection lost. Rejoin to reconnect.");
                    }
                });
                (Bus::Socket(ws.clone()), ws.into(), closed)
            }
            404 | 200 => {
                // A static host may respond with a 404 or its index page.
                self.ice.replace(
                    static_ice()
                        .await
                        .unwrap_or_else(|| js_sys::Array::new().into()),
                );
                if self.closed.get() {
                    return Ok(());
                }
                let opts = WorkerOptions::new();
                opts.set_name(room);
                opts.set_type(WorkerType::Module);
                let worker = SharedWorker::new_with_worker_options(&self.worker_url, &opts)
                    .map_err(|_| "Calls on a static site need SharedWorker support or the Rust meeting server.")?;
                let failed = EventListener::new(&worker, "error", move |_| {
                    if let Some(c) = weak.upgrade() {
                        c.close("The local meeting service is unavailable.");
                    }
                });
                let port = worker.port();
                port.start();
                (Bus::Local(worker), port.into(), failed)
            }
            _ => return Err("Could not reach the meeting service.".into()),
        };
        self.link.replace(link);
        self.bus.replace(Some(bus));
        let weak = Rc::downgrade(self);
        let message = EventListener::new(&target, "message", move |e| {
            if let Some(c) = weak.upgrade()
                && !c.closed.get()
                && let Some(raw) = e.unchecked_ref::<MessageEvent>().data().as_string()
                && let Ok(event) = serde_json::from_str(&raw)
            {
                c.receive(event);
            }
        });
        self.events.borrow_mut().extend([disconnected, message]);
        Ok(())
    }
}

struct Tab {
    port: MessagePort,
    _listeners: [EventListener; 2],
}
#[derive(Default)]
struct LocalHub {
    room: Room,
    tabs: BTreeMap<Id, Tab>,
    next: Id,
}
impl LocalHub {
    fn route(&mut self, from: Id, cmd: Command) {
        if !self.tabs.contains_key(&from) {
            return;
        }
        if matches!(cmd, Command::Leave) {
            self.tabs.remove(&from);
        }
        for (to, event) in self.room.apply(from, cmd) {
            if let Some(tab) = self.tabs.get(&to) {
                let _ = tab
                    .port
                    .post_message(&serde_json::to_string(&event).unwrap().into());
                if matches!(event, Event::Ended { .. }) {
                    self.tabs.remove(&to);
                }
            }
        }
    }
}

/// In a SharedWorker, a port identifies a tab just as a socket identifies a
/// browser on the native host. A waiting tab cannot signal or read meeting chat.
#[wasm_bindgen]
#[derive(Default)]
pub struct LocalRoom(Rc<RefCell<LocalHub>>);
#[wasm_bindgen]
impl LocalRoom {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }
    pub fn connect(&self, port: MessagePort) -> Result<(), JsValue> {
        let mut hub = self.0.borrow_mut();
        hub.next += 1;
        let id = hub.next;
        let weak = Rc::downgrade(&self.0);
        let message = EventListener::new(&port, "message", move |e| {
            if let Some(hub) = weak.upgrade()
                && let Some(raw) = e.unchecked_ref::<MessageEvent>().data().as_string()
                && let Ok(cmd) = serde_json::from_str(&raw)
            {
                hub.borrow_mut().route(id, cmd);
            }
        });
        let weak = Rc::downgrade(&self.0);
        let close = EventListener::new(&port, "close", move |_| {
            if let Some(hub) = weak.upgrade() {
                hub.borrow_mut().route(id, Command::Leave);
            }
        });
        port.start();
        let welcome = Event::Welcome {
            id,
            ice: serde_json::Value::Null,
        };
        port.post_message(&serde_json::to_string(&welcome).unwrap().into())?;
        hub.tabs.insert(
            id,
            Tab {
                port,
                _listeners: [message, close],
            },
        );
        Ok(())
    }
}
