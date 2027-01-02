use super::*;
use conference::{Person, REACTIONS};

fn el(tag: &str, class: &str, content: &str) -> Element {
    let e = document().create_element(tag).unwrap();
    e.set_class_name(class);
    text(&e, content);
    e
}
fn button(action: &str, id: Id, label: &str) -> Element {
    let e = el("button", "", label);
    attr(&e, "data-act", action);
    attr(&e, "data-id", &id.to_string());
    e
}
fn initials(name: &str) -> String {
    let mut words = name.split_whitespace().filter_map(|s| s.chars().next());
    let first = words.next().unwrap_or('?');
    format!(
        "{}{}",
        first,
        words.last().map(|c| c.to_string()).unwrap_or_default()
    )
    .to_uppercase()
}
fn icons(parent: &Element) {
    let nodes = parent.query_selector_all("[data-icon]").unwrap();
    for i in 0..nodes.length() {
        let e = nodes.get(i).unwrap().unchecked_into::<Element>();
        let icon = e.get_attribute("data-icon").unwrap();
        // Icon names come exclusively from the static templates.
        let _ = e.insert_adjacent_html(
            "afterbegin",
            &format!(
                r##"<svg aria-hidden="true" viewBox="0 0 24 24"><use href="#ci-{icon}"/></svg>"##
            ),
        );
    }
}

impl Client {
    pub fn build_view(&self, name: &str, title: &str, info: &str, existing: bool) {
        attr(&self.root, "data-phase", "preview");
        text(&self.get("#gvc-title"), title);
        text(&self.get("#gvc-info"), info);
        text(
            &self.get("[data-act=join]"),
            if existing { "Join call" } else { "Start call" },
        );
        self.input("#gvc-name").set_value(name);
        hide(
            &self.get("[data-act=full]"),
            !document().fullscreen_enabled(),
        );
        let nav = web_sys::window().unwrap().navigator();
        if let Ok(media) = nav.media_devices()
            && !Reflect::has(&media, &"getDisplayMedia".into()).unwrap_or(false)
        {
            hide(&self.get("[data-act=screen]"), true);
        }
        let reactions = self.get(".gvc-reactions");
        for emoji in REACTIONS {
            let _ = reactions.append_child(&button("emoji", 0, emoji));
        }
        icons(&self.root);
        self.add_tiles(0);
        self.paint_self();
        self.layout();
    }

    pub fn notice(&self, msg: &str) {
        let e = self.get(".gvc-feedback");
        text(&e, msg);
        hide(&e, false);
        self.toast
            .replace(Some(Timeout::new(4600, move || hide(&e, true))));
    }
    fn add_tiles(&self, id: Id) {
        for screen in [false, true] {
            let tile = el(
                "article",
                if screen { "gvc-share" } else { "participant" },
                "",
            );
            let key = if screen { "screen" } else { "seat" };
            tile.set_id(&format!("gvc-{key}-{id}"));
            attr(
                &tile,
                "data-state",
                if id == 0 { "connected" } else { "connecting" },
            );
            attr(
                &tile,
                "style",
                &format!(
                    "--tone:{}",
                    [268, 174, 216, 335, 18, 145, 240, 198][id as usize % 8]
                ),
            );
            flag(&tile, "data-self", id == 0);
            hide(&tile, screen);
            tile.set_inner_html(r#"<video autoplay playsinline></video>
              <div class="call-avatar"></div>
              <div class="gvc-signal"></div>
              <div class="gvc-bottom"><span class="gvc-hand" hidden>✋</span><span class="call-caption"></span></div>
              <div class="gvc-pop" hidden></div>
              <button data-act="pin" data-icon="pin" aria-pressed="false" title="Pin"></button>
              <button data-act="play" hidden>Play media</button>"#);
            let video = find(&tile, "video").unchecked_into::<HtmlVideoElement>();
            video.set_muted(id == 0 || screen);
            let pin = find(&tile, "[data-act=pin]");
            hide(&pin, screen);
            attr(&pin, "data-id", &id.to_string());
            icons(&tile);
            let _ = self.get(".gvc-stage").append_child(&tile);
        }
    }
    fn paint(&self, id: Id, name: &str, d: Devices, hand: bool) {
        let tile = self.get(&format!("#gvc-seat-{id}"));
        let avatar = find(&tile, ".call-avatar");
        text(&avatar, &initials(name));
        flag(&tile, "data-camera", d.video);
        if !d.audio {
            flag(&tile, "data-speaking", false);
        }
        let label = if id == 0 {
            format!("{name} (you)")
        } else {
            name.to_owned()
        };
        let muted = if d.audio { "" } else { " · Muted" };
        text(&find(&tile, ".call-caption"), &format!("{label}{muted}"));
        hide(&find(&tile, ".gvc-hand"), !hand);
        attr(
            &find(&tile, "[data-act=pin]"),
            "aria-label",
            &format!("Pin {name}"),
        );
        let share = self.get(&format!("#gvc-screen-{id}"));
        text(
            &find(&share, ".call-caption"),
            &format!("{name} · Presenting"),
        );
        hide(&share, !d.screen);
    }
    fn toggle(&self, selector: &str, on: bool, yes: &str, no: &str) {
        let b = self.get(selector);
        attr(&b, "aria-pressed", boolstr(on));
        text(&find(&b, "span"), if on { yes } else { no });
    }
    pub fn paint_self(&self) {
        let devices = self.devices();
        let name = self.name();
        let hand = self
            .room
            .borrow()
            .members
            .iter()
            .any(|p| p.id == self.me.get() && p.hand);
        self.paint(
            0,
            if name.is_empty() { "Guest" } else { &name },
            devices,
            hand,
        );
        self.toggle("[data-act=audio]", devices.audio, "Mic on", "Mic off");
        self.toggle("[data-act=video]", devices.video, "Camera on", "Camera off");
        self.toggle(
            "[data-act=screen]",
            devices.screen,
            "Stop sharing",
            "Share screen",
        );
        self.toggle("[data-act=hand]", hand, "Lower hand", "Raise hand");
    }
    pub fn peer_state(&self, id: Id, state: &str) {
        if let Some(tile) = self
            .root
            .query_selector(&format!("#gvc-seat-{id}"))
            .unwrap()
        {
            attr(&tile, "data-state", state);
            text(
                &find(&tile, ".gvc-signal"),
                match state {
                    "failed" => "Media unavailable",
                    "reconnecting" => "Reconnecting…",
                    "connecting" => "Connecting…",
                    _ => "",
                },
            );
        }
    }

    pub fn sync(self: &Rc<Self>) {
        let room = self.room.borrow();
        let n = room.members.len();
        let count = if n == 1 {
            "Waiting for others".into()
        } else {
            format!("{n} participants")
        };
        text(&self.get("#gvc-subtitle"), &count);
        let is_host = room.host == self.me.get();
        let role = match (is_host, room.locked) {
            (true, true) => "Host · Locked",
            (true, false) => "Host",
            (false, true) => "Locked",
            _ => "",
        };
        attr(&self.get("#gvc-subtitle"), "data-role", role);
        let peers = &mut *self.peers.borrow_mut();
        peers.retain(|id, peer| {
            if room.members.iter().any(|p| p.id == *id) {
                return true;
            }
            self.get(&format!("#gvc-seat-{id}")).remove();
            self.get(&format!("#gvc-screen-{id}")).remove();
            self.meters.borrow_mut().remove(id);
            self.reactions.borrow_mut().remove(id);
            if self.speaker.get() == *id {
                self.speaker.set(0);
            }
            if self.pinned.get() == Some(*id) {
                self.pinned.set(None);
            }
            peer.close();
            false
        });
        for p in &room.members {
            if p.id == self.me.get() {
                continue;
            }
            if let std::collections::btree_map::Entry::Vacant(entry) = peers.entry(p.id) {
                if self
                    .root
                    .query_selector(&format!("#gvc-seat-{}", p.id))
                    .unwrap()
                    .is_none()
                {
                    self.add_tiles(p.id);
                }
                self.peer_state(p.id, "connecting");
                match Peer::new(self, p.id) {
                    Ok(peer) => {
                        entry.insert(peer);
                    }
                    Err(_) => {
                        self.peer_state(p.id, "failed");
                        self.notice(
                            "Could not initialize WebRTC. Check the ICE server configuration.",
                        );
                    }
                }
            }
            self.paint(p.id, &p.name, p.devices, p.hand);
        }
        self.paint_self();
        self.people(&room);
        self.layout();
    }

    pub fn layout(&self) {
        let stage = self.get(".gvc-stage");
        let focused = self.focus.get();
        self.toggle("[data-act=layout]", focused, "Speaker", "Gallery");
        attr(
            &self.get("[data-act=layout]"),
            "aria-label",
            if focused { "Speaker" } else { "Gallery" },
        );
        let mini = self.root.has_attribute("data-mini");
        let main = self.pinned.get().or_else(|| {
            if mini && self.speaker.get() == 0 {
                self.room
                    .borrow()
                    .members
                    .iter()
                    .find(|p| p.id != self.me.get())
                    .map(|p| p.id)
            } else {
                (focused || mini).then(|| self.speaker.get())
            }
        });
        let share = stage.query_selector(".gvc-share:not([hidden])").unwrap();
        let n = self.room.borrow().members.len().max(1);
        let mut columns = if n == 1 {
            1
        } else if n <= 4 {
            2
        } else {
            3
        };
        let focus = share.is_some() || (n > 1 && main.is_some());
        if focus {
            columns = 2;
        }
        let rows = if focus {
            (n + usize::from(share.is_some()) - 1).clamp(1, 4)
        } else {
            n.div_ceil(columns)
        };
        attr(
            &stage,
            "style",
            &format!(
                "--columns:{columns};--rows:{rows};--mobile-rows:{}",
                n.div_ceil(2)
            ),
        );
        flag(&stage, "data-focus", focus);
        flag(&stage, "data-alone", n == 1);
        attr(&stage, "data-count", &n.to_string());
        let tiles = stage.children();
        for i in 0..tiles.length() {
            let tile = tiles.item(i).unwrap();
            let pin = find(&tile, "[data-act=pin]");
            let id = pin.get_attribute("data-id").and_then(|s| s.parse().ok());
            let is_share = tile.class_name() == "gvc-share";
            let highlight = if share.is_some() {
                is_share
            } else {
                main == id
            };
            flag(&tile, "data-main", highlight && focus);
            let pinned = self.pinned.get() == id;
            attr(&pin, "aria-pressed", boolstr(pinned));
            attr(&pin, "title", if pinned { "Unpin" } else { "Pin" });
            hide(&pin, is_share || n < 2 || share.is_some());
        }
        if !self.busy[2].get() {
            flag(
                &self.get("[data-act=screen]"),
                "disabled",
                share.is_some() && self.track(2).is_none(),
            );
        }
    }

    pub fn panel(&self, panel: &str) {
        let current = self.root.get_attribute("data-panel").unwrap_or_default();
        let name = if current == panel { "" } else { panel };
        attr(&self.root, "data-panel", name);
        for key in ["people", "chat", "devices"] {
            attr(
                &self.get(&format!("[data-act={key}]")),
                "aria-pressed",
                boolstr(key == name),
            );
        }
        text(
            &self.get(".gvc-panel-name"),
            match name {
                "chat" => "Meeting chat",
                "people" => "Participants",
                "devices" => "Audio & video",
                _ => "",
            },
        );
        if name == "chat" {
            self.unread.set(0);
            hide(&self.get("[data-act=chat] b"), true);
            let _ = self.input("#gvc-chat input").focus();
            self.scroll_chat();
        }
    }
    fn people(&self, room: &Roster) {
        let list = self.get("#gvc-people");
        let old = list.scroll_top();
        list.set_inner_html("");
        let host = self.me.get() == room.host;
        let badge = self.get("[data-act=people] b");
        let hands = room.members.iter().filter(|p| p.hand).count();
        let waiting = room.waiting.len();
        hide(&badge, waiting + hands == 0);
        text(&badge, &(waiting + hands).to_string());
        let row = |p: &Person, waiting: bool| {
            let line = el("div", "gvc-person", "");
            let title = el("div", "gvc-who", "");
            let _ = title.append_child(&el("i", "", &initials(&p.name)));
            let detail = el("div", "", "");
            let me = p.id == self.me.get();
            let suffix = if me { " (you)" } else { "" };
            let _ = detail.append_child(&el("strong", "", &format!("{}{suffix}", p.name)));
            let mut flags = vec![];
            if p.id == room.host {
                flags.push("Host");
            }
            if p.hand {
                flags.push("✋ Hand raised");
            }
            if p.devices.screen {
                flags.push("Presenting");
            }
            flags.push(if waiting {
                "Wants to join"
            } else if p.devices.audio {
                "Mic on"
            } else {
                "Muted"
            });
            let _ = detail.append_child(&el("small", "", &flags.join(" · ")));
            let _ = title.append_child(&detail);
            let _ = line.append_child(&title);
            if host && !me {
                let ops = el("div", "gvc-ops", "");
                let add = |act: &str, label: &str| {
                    let _ = ops.append_child(&button(act, p.id, label));
                };
                if waiting {
                    add("admit", "Admit");
                    add("decline", "Decline");
                } else {
                    if p.devices.audio {
                        add("mute", "Mute");
                    }
                    if p.devices.screen {
                        add("stopShare", "Stop sharing");
                    }
                    if p.hand {
                        add("lower", "Lower hand");
                    }
                    add("transfer", "Make host");
                    add("remove", "Remove");
                }
                let _ = line.append_child(&ops);
            }
            let _ = list.append_child(&line);
        };
        if waiting > 0 {
            let _ = list.append_child(&el("h4", "", "Waiting room"));
            for p in &room.waiting {
                row(p, true);
            }
        }
        let _ = list.append_child(&el(
            "h4",
            "",
            &format!("In the meeting ({})", room.members.len()),
        ));
        for p in &room.members {
            row(p, false);
        }
        if host {
            let _ = list.append_child(&el("h4", "", "Host controls"));
            let controls = el("div", "gvc-ops gvc-host", "");
            let _ = controls.append_child(&button("muteAll", 0, "Mute all"));
            let _ = controls.append_child(&if room.locked {
                button("unlock", 0, "Unlock meeting").into()
            } else {
                button("lock", 0, "Lock meeting").into()
            });
            let _ = controls.append_child(&if room.lobby {
                button("disableLobby", 0, "Turn off waiting room").into()
            } else {
                button("enableLobby", 0, "Enable waiting room").into()
            });
            let _ = list.append_child(&controls);
            let _ = list.append_child(&button("end", 0, "End for everyone"));
        }
        list.set_scroll_top(old);
    }

    fn person_name(&self, id: Id) -> String {
        self.room
            .borrow()
            .members
            .iter()
            .find(|p| p.id == id)
            .map(|p| p.name.clone())
            .unwrap_or_else(|| "Guest".to_owned())
    }
    pub fn confirm(&self, action: Control, id: Id) {
        let name = self.person_name(id);
        let (title, detail, label) = match action {
            Control::Remove => (
                format!("Remove {name}?"),
                "They can rejoin using the link unless you lock this meeting.",
                "Remove",
            ),
            Control::Transfer => (
                format!("Make {name} host?"),
                "They will take over all host controls.",
                "Make host",
            ),
            Control::DisableLobby => (
                "Turn off waiting room?".into(),
                "People currently waiting will be admitted if there is room.",
                "Turn off",
            ),
            _ => (
                "End the meeting?".into(),
                "Everyone will disconnect. Meeting chat will be cleared.",
                "End for everyone",
            ),
        };
        self.confirmation.set(Some((action, id)));
        let modal = self.get(".gvc-confirm");
        text(&find(&modal, "h3"), &title);
        text(&find(&modal, "p"), detail);
        text(&find(&modal, "[data-act=confirm]"), label);
        hide(&modal, false);
        let _ = find(&modal, "[data-act=cancel]")
            .unchecked_into::<web_sys::HtmlElement>()
            .focus();
    }
    fn scroll_chat(&self) {
        let list = self.get("#gvc-chat ol");
        list.set_scroll_top(list.scroll_height());
    }
    pub fn chat(&self, from: Id, msg: &str) {
        let list = self.get("#gvc-chat ol");
        let own = self.me.get() == from;
        let name = if own {
            "You".into()
        } else {
            self.person_name(from)
        };
        let row = el("li", "", "");
        flag(&row, "data-own", own);
        let _ = row.append_child(&el("small", "", &name));
        let _ = row.append_child(&el("p", "", msg));
        let _ = list.append_child(&row);
        if list.child_element_count() > 200
            && let Some(first) = list.first_element_child()
        {
            first.remove();
        }
        self.scroll_chat();
        if !own && self.root.get_attribute("data-panel").as_deref() != Some("chat") {
            let badge = self.get("[data-act=chat] b");
            self.unread.set(self.unread.get() + 1);
            text(&badge, &self.unread.get().to_string());
            hide(&badge, false);
            self.notice(&format!("New message from {name}"));
        }
    }
    pub fn reaction(&self, from: Id, emoji: &str) {
        let id = self.id(from);
        let pop = self.get(&format!("#gvc-seat-{id} .gvc-pop"));
        text(&pop, emoji);
        hide(&pop, false);
        self.reactions
            .borrow_mut()
            .insert(id, Timeout::new(3200, move || hide(&pop, true)));
    }
}
