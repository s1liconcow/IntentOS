//! Rust/Wasm meeting client. The desktop supplies a dialog and a callback
//! for obtaining a signed invitation from chat or a calendar link.
mod media;
mod peer;
mod transport;
mod view;
use conference::{Command, Control, Devices, Event, Id, Room, Roster};
use gloo_events::{EventListener, EventListenerOptions};
use gloo_timers::callback::{Interval, Timeout};
use js_sys::{Date, Function, Promise, Reflect};
use media::{Input, Meter};
use peer::Peer;
use std::{
    cell::{Cell, RefCell},
    collections::BTreeMap,
    rc::{Rc, Weak},
};
use transport::Bus;
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::{JsFuture, spawn_local};
use web_sys::{
    AudioContext, Element, HtmlDialogElement, HtmlInputElement, HtmlSelectElement,
    HtmlVideoElement, KeyboardEvent, MediaStream, MediaStreamTrack, MessageEvent, MessagePort,
    WebSocket,
};

fn document() -> web_sys::Document {
    web_sys::window().unwrap().document().unwrap()
}
fn find(root: &Element, selector: &str) -> Element {
    root.query_selector(selector).unwrap().unwrap()
}
fn text(el: &Element, content: &str) {
    el.set_text_content(Some(content));
}
fn attr(el: &Element, key: &str, value: &str) {
    el.set_attribute(key, value).unwrap();
}
fn flag(el: &Element, key: &str, value: bool) {
    let _ = el.toggle_attribute_with_force(key, value);
}
fn hide(el: &Element, value: bool) {
    flag(el, "hidden", value)
}
fn boolstr(b: bool) -> &'static str {
    if b { "true" } else { "false" }
}

struct Client {
    root: HtmlDialogElement,
    launch: Function,
    worker_url: String,
    bus: RefCell<Option<Bus>>,
    events: RefCell<Vec<EventListener>>,
    timers: RefCell<Vec<Interval>>,
    toast: RefCell<Option<Timeout>>,
    reactions: RefCell<BTreeMap<Id, Timeout>>,
    link: RefCell<String>,
    me: Cell<Id>,
    ice: RefCell<JsValue>,
    room: RefCell<Roster>,
    peers: RefCell<BTreeMap<Id, Rc<Peer>>>,
    sources: [RefCell<Option<Input>>; 3],
    busy: [Cell<bool>; 3],
    context: Option<AudioContext>,
    meters: RefCell<BTreeMap<Id, Meter>>,
    speaker: Cell<Id>,
    switched: Cell<f64>,
    pinned: Cell<Option<Id>>,
    focus: Cell<bool>,
    entered_fullscreen: Cell<bool>,
    started: Cell<f64>,
    unread: Cell<usize>,
    confirmation: Cell<Option<(Control, Id)>>,
    closed: Cell<bool>,
}

#[wasm_bindgen]
pub struct Call(Rc<Client>);

#[wasm_bindgen]
impl Call {
    #[wasm_bindgen(constructor)]
    pub fn new(
        root: HtmlDialogElement,
        name: &str,
        title: &str,
        info: &str,
        existing: bool,
        launch: Function,
        worker_url: String,
    ) -> Call {
        root.set_inner_html(concat!(
            include_str!("icons.svg"),
            include_str!("room.html")
        ));
        let c = Rc::new(Client {
            root,
            launch,
            worker_url,
            bus: RefCell::default(),
            events: RefCell::default(),
            timers: RefCell::default(),
            toast: RefCell::default(),
            reactions: RefCell::default(),
            link: RefCell::default(),
            me: Cell::new(0),
            ice: RefCell::new(JsValue::NULL),
            room: RefCell::default(),
            peers: RefCell::default(),
            sources: Default::default(),
            busy: Default::default(),
            context: AudioContext::new().ok(),
            meters: RefCell::default(),
            speaker: Cell::new(0),
            switched: Cell::new(0.),
            pinned: Cell::new(None),
            focus: Cell::new(false),
            entered_fullscreen: Cell::new(false),
            started: Cell::new(0.),
            unread: Cell::new(0),
            confirmation: Cell::new(None),
            closed: Cell::new(false),
        });
        c.build_view(name, title, info, existing);
        c.listen();
        c.list_devices();
        Call(c)
    }

    pub fn close(&self) {
        self.0.close("");
    }
}
impl Drop for Call {
    fn drop(&mut self) {
        self.0.close("");
    }
}

impl Client {
    fn get(&self, selector: &str) -> Element {
        find(&self.root, selector)
    }
    fn input(&self, selector: &str) -> HtmlInputElement {
        self.get(selector).unchecked_into()
    }
    fn name(&self) -> String {
        self.input("#gvc-name").value().trim().to_owned()
    }
    fn live(&self) -> bool {
        self.started.get() > 0.
    }
    fn id(&self, id: Id) -> Id {
        if id == self.me.get() { 0 } else { id }
    }
    fn close(&self, reason: &str) {
        if self.closed.replace(true) {
            return;
        }
        self.send(Command::Leave);
        self.events.borrow_mut().clear();
        self.timers.borrow_mut().clear();
        self.reactions.borrow_mut().clear();
        self.toast.borrow_mut().take();
        for peer in self.peers.borrow_mut().values() {
            peer.close();
        }
        for source in &self.sources {
            source.borrow_mut().take();
        }
        self.meters.borrow_mut().clear();
        if let Some(ctx) = &self.context {
            let _ = ctx.close();
        }
        self.bus.borrow_mut().take();
        if self.live() || !reason.is_empty() {
            attr(
                &self.root,
                "data-result",
                if reason.is_empty() {
                    "You left the call"
                } else {
                    reason
                },
            );
        }
        if self.entered_fullscreen.get() && document().fullscreen_element().is_some() {
            document().exit_fullscreen();
        }
        self.root.close();
    }

    fn listen(self: &Rc<Self>) {
        let mut events = self.events.borrow_mut();
        let weak = Rc::downgrade(self);
        events.push(EventListener::new(
            &document(),
            "fullscreenchange",
            move |_| {
                if let Some(c) = weak.upgrade() {
                    let full = document().fullscreen_element().is_some();
                    let label = if full {
                        "Exit full screen"
                    } else {
                        "Full screen"
                    };
                    let btn = c.get("[data-act=full]");
                    attr(&btn, "aria-label", label);
                    attr(&btn, "title", label);
                    if !full {
                        c.entered_fullscreen.set(false);
                    }
                }
            },
        ));
        let weak = Rc::downgrade(self);
        events.push(EventListener::new(&self.root, "click", move |e| {
            let Some(c) = weak.upgrade() else { return };
            let target = e.target().unwrap().unchecked_into::<Element>();
            let Some(btn) = target.closest("[data-act]").unwrap() else {
                return;
            };
            let act = btn.get_attribute("data-act").unwrap();
            let id = btn
                .get_attribute("data-id")
                .and_then(|s| s.parse().ok())
                .unwrap_or(0);
            c.action(&act, id, &btn);
        }));
        let weak = Rc::downgrade(self);
        events.push(EventListener::new(&self.root, "input", move |_| {
            if let Some(c) = weak.upgrade()
                && !c.live()
            {
                c.paint_self();
            }
        }));
        let weak = Rc::downgrade(self);
        events.push(EventListener::new(&self.root, "change", move |e| {
            let Some(c) = weak.upgrade() else { return };
            let id = e.target().unwrap().unchecked_into::<Element>().id();
            if id == "gvc-audio" || id == "gvc-video" {
                let index = usize::from(id == "gvc-video");
                if c.track(index).is_some() {
                    c.capture(index);
                }
            }
        }));
        let weak = Rc::downgrade(self);
        events.push(EventListener::new_with_options(
            &self.root,
            "submit",
            EventListenerOptions::enable_prevent_default(),
            move |e| {
                e.prevent_default();
                if let Some(c) = weak.upgrade() {
                    let field = c.input("#gvc-chat input");
                    if !field.value().trim().is_empty() {
                        c.send(Command::Chat {
                            text: field.value(),
                        });
                        field.set_value("");
                        let _ = field.focus();
                    }
                }
            },
        ));
        let weak = Rc::downgrade(self);
        events.push(EventListener::new_with_options(
            &self.root,
            "cancel",
            EventListenerOptions::enable_prevent_default(),
            move |e| {
                e.prevent_default();
                if let Some(c) = weak.upgrade() {
                    if c.confirmation.take().is_some() {
                        hide(&c.get(".gvc-confirm"), true);
                    } else if c.live() {
                        c.panel("");
                        hide(&c.get(".gvc-reactions"), true);
                    } else {
                        c.close("");
                    }
                }
            },
        ));
        let weak = Rc::downgrade(self);
        events.push(EventListener::new_with_options(
            &self.root,
            "keydown",
            EventListenerOptions::enable_prevent_default(),
            move |e| {
                let key = e.unchecked_ref::<KeyboardEvent>();
                let Some(c) = weak.upgrade() else { return };
                if key.repeat() {
                    return;
                }
                if key.alt_key() {
                    let action = match key.code().as_str() {
                        "KeyA" => "audio",
                        "KeyV" => "video",
                        "KeyH" if c.live() => "hand",
                        _ => return,
                    };
                    e.prevent_default();
                    c.action(action, 0, &c.root);
                } else if key.key() == "Enter"
                    && key.target().unwrap().unchecked_into::<Element>().id() == "gvc-name"
                {
                    e.prevent_default();
                    c.join();
                }
            },
        ));
        let weak = Rc::downgrade(self);
        events.push(EventListener::new(
            &web_sys::window().unwrap(),
            "pagehide",
            move |_| {
                if let Some(c) = weak.upgrade() {
                    c.close("");
                }
            },
        ));
        if let Ok(media) = web_sys::window().unwrap().navigator().media_devices() {
            let weak = Rc::downgrade(self);
            events.push(EventListener::new(&media, "devicechange", move |_| {
                if let Some(c) = weak.upgrade() {
                    c.list_devices();
                }
            }));
        }
        let weak = Rc::downgrade(self);
        self.timers.borrow_mut().push(Interval::new(175, move || {
            if let Some(c) = weak.upgrade() {
                c.sample();
            }
        }));
    }

    fn action(self: &Rc<Self>, action: &str, id: Id, btn: &Element) {
        let reactions = self.get(".gvc-reactions");
        if action != "react" {
            hide(&reactions, true);
        }
        match action {
            "join" => self.join(),
            "leave" => self.close(""),
            "audio" | "video" | "screen" => {
                let kind = match action {
                    "audio" => 0,
                    "video" => 1,
                    _ => 2,
                };
                if kind == 2 && !self.live() {
                    return;
                }
                if self.track(kind).is_some() {
                    self.replace(kind, None);
                } else {
                    self.capture(kind);
                }
            }
            "full" => {
                if document().fullscreen_element().is_some() {
                    document().exit_fullscreen();
                } else {
                    // The Fullscreen API excludes dialog elements.
                    let page = document().document_element().unwrap();
                    let request = Reflect::get(&page, &"requestFullscreen".into())
                        .and_then(|f| f.dyn_into::<Function>())
                        .and_then(|f| f.call0(&page));
                    self.entered_fullscreen.set(true);
                    let c = self.clone();
                    spawn_local(async move {
                        let result = match request {
                            Ok(promise) => JsFuture::from(Promise::resolve(&promise)).await,
                            Err(e) => Err(e),
                        };
                        if result.is_err() {
                            c.entered_fullscreen.set(false);
                            c.notice("Full screen is unavailable here.");
                        }
                    });
                }
            }
            "layout" => {
                self.focus.set(!self.focus.get());
                self.pinned.set(None);
                self.layout();
            }
            "move" => flag(
                &self.root,
                "data-left",
                !self.root.has_attribute("data-left"),
            ),
            "mini" | "restore" if self.live() => {
                let mini = action == "mini";
                if mini
                    && self.entered_fullscreen.get()
                    && document().fullscreen_element().is_some()
                {
                    document().exit_fullscreen();
                }
                // Leave the modal layer to make the desk usable. The same DOM
                // nodes stay attached throughout so media and chat continue.
                self.root.close();
                flag(&self.root, "data-mini", mini);
                if mini || self.root.show_modal().is_err() {
                    self.root.show();
                }
                self.layout();
            }
            "pin" => {
                self.pinned.set(if self.pinned.get() == Some(id) {
                    None
                } else {
                    Some(id)
                });
                self.layout();
            }
            "chat" | "people" | "devices" => self.panel(action),
            "dismiss" => self.panel(""),
            "react" => hide(&reactions, !reactions.has_attribute("hidden")),
            "emoji" => self.send(Command::React {
                emoji: btn.text_content().unwrap_or_default(),
            }),
            "hand" => {
                let raised = self
                    .room
                    .borrow()
                    .members
                    .iter()
                    .any(|p| p.id == self.me.get() && p.hand);
                self.send(Command::Hand { raised: !raised });
            }
            "copy" => {
                let promise = web_sys::window()
                    .unwrap()
                    .navigator()
                    .clipboard()
                    .write_text(&self.link.borrow());
                let c = self.clone();
                spawn_local(async move {
                    if JsFuture::from(promise).await.is_ok() {
                        c.notice("Call link copied.");
                    } else {
                        let _ = web_sys::window()
                            .unwrap()
                            .prompt_with_message_and_default("Copy call link", &c.link.borrow());
                    }
                });
            }
            "play" => self.resume(),
            "cancel" => {
                self.confirmation.set(None);
                hide(&self.get(".gvc-confirm"), true);
            }
            "confirm" => {
                if let Some((action, id)) = self.confirmation.take() {
                    self.send(Command::Control {
                        action,
                        target: Some(id),
                    });
                    hide(&self.get(".gvc-confirm"), true);
                }
            }
            _ => {
                if let Ok(ctrl) = serde_json::from_value::<Control>(action.into()) {
                    if matches!(
                        ctrl,
                        Control::End | Control::Remove | Control::Transfer | Control::DisableLobby
                    ) {
                        self.confirm(ctrl, id);
                    } else {
                        self.send(Command::Control {
                            action: ctrl,
                            target: Some(id),
                        });
                    }
                }
            }
        }
    }

    fn join(self: &Rc<Self>) {
        let button = self.get("[data-act=join]");
        if button.has_attribute("disabled") || self.bus.borrow().is_some() {
            return;
        }
        if self.name().is_empty() {
            let _ = self.input("#gvc-name").focus();
            self.notice("Enter a display name to join.");
            return;
        }
        flag(&button, "disabled", true);
        self.resume();
        let c = self.clone();
        spawn_local(async move {
            if let Err(e) = c.connect().await {
                c.notice(
                    &e.as_string()
                        .unwrap_or("Could not open this meeting. Please try again.".into()),
                );
                flag(&button, "disabled", false);
            }
        });
    }

    fn receive(self: &Rc<Self>, event: Event) {
        match event {
            Event::Welcome { id, ice } => {
                self.me.set(id);
                if !self.local() {
                    self.ice
                        .replace(js_sys::JSON::parse(&ice.to_string()).unwrap());
                }
                self.send(Command::Join {
                    name: self.name(),
                    devices: self.devices(),
                });
            }
            Event::Waiting => attr(&self.root, "data-phase", "waiting"),
            Event::Roster { room } => {
                let first = !self.live();
                if first {
                    self.started.set(Date::now());
                    attr(&self.root, "data-phase", "live");
                    if self.local() {
                        self.notice("Local meeting. Invite another tab of this browser.");
                    }
                }
                let joining = room.waiting.len() > self.room.borrow().waiting.len();
                let old_host = self.room.borrow().host;
                self.room.replace(room);
                self.sync();
                if first {
                    self.send(Command::Devices {
                        devices: self.devices(),
                    });
                }
                if joining && self.root.get_attribute("data-panel").as_deref() != Some("people") {
                    self.panel("people");
                    self.notice("Someone is waiting to join.");
                }
                if !first && old_host != self.me.get() && self.room.borrow().host == self.me.get() {
                    self.notice("You are now the host.");
                }
            }
            Event::Signal { from, signal } => {
                if let Some(p) = self.peers.borrow().get(&from) {
                    p.receive(signal);
                }
            }
            Event::Chat { from, text } => self.chat(from, &text),
            Event::React { from, emoji } => self.reaction(from, &emoji),
            Event::Notice { text } => self.notice(&text),
            Event::Muted => {
                self.replace(0, None);
                self.notice("The host muted your microphone.");
            }
            Event::StopShare => {
                self.replace(2, None);
                self.notice("Screen sharing stopped.");
            }
            Event::Ended { reason } => self.close(&reason),
        }
    }
}
