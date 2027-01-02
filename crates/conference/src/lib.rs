//! The meeting protocol and room authority, used by both the native server
//! and the hosted and local workers. A connection supplies its identity out-of-band.
#[cfg(feature = "hosted")]
mod hosted;

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub type Id = u32;
pub const CAPACITY: usize = 8;
pub const REACTIONS: [&str; 6] = ["👍", "❤️", "👏", "😂", "🎉", "😮"];

#[derive(Default, Clone, Copy, Debug, Serialize, Deserialize)]
pub struct Devices {
    pub audio: bool,
    pub video: bool,
    #[serde(default)]
    pub screen: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Person {
    pub id: Id,
    pub name: String,
    pub devices: Devices,
    pub hand: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Signal {
    Offer { sdp: String },
    Answer { sdp: String },
    Ice { candidate: String, mid: String },
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Control {
    Lock,
    Unlock,
    EnableLobby,
    DisableLobby,
    Admit,
    Decline,
    Remove,
    Mute,
    MuteAll,
    StopShare,
    Lower,
    Transfer,
    End,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum Command {
    Join { name: String, devices: Devices },
    Devices { devices: Devices },
    Hand { raised: bool },
    Chat { text: String },
    React { emoji: String },
    Signal { to: Id, signal: Signal },
    Control { action: Control, target: Option<Id> },
    Leave,
}

#[derive(Default, Clone, Debug, Serialize, Deserialize)]
pub struct Roster {
    pub host: Id,
    pub members: Vec<Person>,
    pub waiting: Vec<Person>,
    pub locked: bool,
    pub lobby: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Event {
    Welcome { id: Id, ice: serde_json::Value },
    Roster { room: Roster },
    Waiting,
    Signal { from: Id, signal: Signal },
    Chat { from: Id, text: String },
    React { from: Id, emoji: String },
    Muted,
    StopShare,
    Notice { text: String },
    Ended { reason: String },
}

pub type Delivery = Vec<(Id, Event)>;

#[derive(Default)]
pub struct Room {
    host: Id,
    members: BTreeMap<Id, Person>,
    waiting: BTreeMap<Id, Person>,
    locked: bool,
    lobby: bool,
}

fn ended(reason: &str) -> Event {
    Event::Ended {
        reason: reason.into(),
    }
}

impl Room {
    fn broadcast(&self, e: Event) -> Delivery {
        self.members.keys().map(|&id| (id, e.clone())).collect()
    }

    fn update(&self, mut out: Delivery) -> Delivery {
        // Only the host learns the names of people waiting outside.
        let room = Roster {
            host: self.host,
            members: self.members.values().cloned().collect(),
            waiting: vec![],
            locked: self.locked,
            lobby: self.lobby,
        };
        for &id in self.members.keys() {
            let mut personal = room.clone();
            if self.host == id {
                personal.waiting.extend(self.waiting.values().cloned());
            }
            out.push((id, Event::Roster { room: personal }));
        }
        out
    }

    fn close(&mut self, reason: &str) -> Delivery {
        let out = self
            .members
            .keys()
            .chain(self.waiting.keys())
            .map(|&id| (id, ended(reason)))
            .collect();
        *self = Self::default();
        out
    }

    fn admit(&mut self, id: Id, out: &mut Delivery) {
        if let Some(p) = self.waiting.remove(&id) {
            if self.members.len() < CAPACITY {
                self.members.insert(id, p);
            } else {
                out.push((id, ended("This meeting is full.")));
            }
        }
    }

    /// Never trust a client-supplied sender or host flag. Signaling is unicast
    /// between admitted peers. Chat and reactions are delivered without history.
    pub fn apply(&mut self, id: Id, cmd: Command) -> Delivery {
        let mut out = vec![];
        let reject = |s: &str| vec![(id, ended(s))];
        let note = |text: &str| vec![(id, Event::Notice { text: text.into() })];
        match cmd {
            Command::Leave => {
                if self.members.remove(&id).is_none() && self.waiting.remove(&id).is_none() {
                    return out;
                }
                if self.members.is_empty() {
                    return self.close("The meeting has ended.");
                }
                if self.host == id {
                    self.host = *self.members.keys().next().unwrap();
                }
            }
            Command::Join { name, mut devices } => {
                if self.members.contains_key(&id) || self.waiting.contains_key(&id) {
                    return out;
                }
                let name = name.trim();
                if name.is_empty()
                    || name.chars().count() > 48
                    || name.chars().any(char::is_control)
                {
                    return reject("Choose a display name with 1 to 48 characters.");
                }
                if self.locked {
                    return reject("The host has locked this meeting.");
                }
                if self.members.len() >= CAPACITY || self.waiting.len() >= CAPACITY {
                    return reject("This meeting is full.");
                }
                devices.screen = false;
                let p = Person {
                    id,
                    name: name.into(),
                    devices,
                    hand: false,
                };
                if self.members.is_empty() {
                    self.host = id;
                }
                if self.lobby {
                    self.waiting.insert(id, p);
                    out.push((id, Event::Waiting));
                } else {
                    self.members.insert(id, p);
                }
            }
            _ if !self.members.contains_key(&id) => return out,
            Command::Signal { to, signal } => {
                if to != id && self.members.contains_key(&to) {
                    out.push((to, Event::Signal { from: id, signal }));
                }
                return out;
            }
            Command::Devices { mut devices } => {
                if devices.screen
                    && self
                        .members
                        .values()
                        .any(|p| p.id != id && p.devices.screen)
                {
                    devices.screen = false;
                    out.push((id, Event::StopShare));
                }
                self.members.get_mut(&id).unwrap().devices = devices;
            }
            Command::Hand { raised } => self.members.get_mut(&id).unwrap().hand = raised,
            Command::Chat { text } => {
                let text = text.trim();
                if text.is_empty() || text.chars().count() > 1000 {
                    return note("Messages can contain up to 1,000 characters.");
                }
                return self.broadcast(Event::Chat {
                    from: id,
                    text: text.into(),
                });
            }
            Command::React { emoji } => {
                return if REACTIONS.contains(&emoji.as_str()) {
                    self.broadcast(Event::React { from: id, emoji })
                } else {
                    out
                };
            }
            Command::Control { action, target } => {
                if id != self.host {
                    return note("Only the host can do that.");
                }
                let target = target.unwrap_or_default();
                use Control::*;
                match action {
                    End => return self.close("The host ended the meeting."),
                    Lock => self.locked = true,
                    Unlock => self.locked = false,
                    EnableLobby => self.lobby = true,
                    DisableLobby => {
                        self.lobby = false;
                        for key in self.waiting.keys().copied().collect::<Vec<_>>() {
                            self.admit(key, &mut out);
                        }
                    }
                    Admit => self.admit(target, &mut out),
                    Decline if self.waiting.remove(&target).is_some() => {
                        out.push((target, ended("The host declined your request.")))
                    }
                    Remove if target != id && self.members.remove(&target).is_some() => {
                        out.push((target, ended("The host removed you from the meeting.")))
                    }
                    Mute | MuteAll => {
                        for p in self
                            .members
                            .values_mut()
                            .filter(|p| p.id != id && (matches!(action, MuteAll) || p.id == target))
                        {
                            p.devices.audio = false;
                            out.push((p.id, Event::Muted));
                        }
                    }
                    StopShare if let Some(p) = self.members.get_mut(&target) => {
                        p.devices.screen = false;
                        out.push((target, Event::StopShare));
                    }
                    Lower if let Some(p) = self.members.get_mut(&target) => p.hand = false,
                    Transfer if self.members.contains_key(&target) => self.host = target,
                    _ => return note("That participant is no longer available."),
                }
            }
        }
        self.update(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn join(r: &mut Room, id: Id) -> Delivery {
        r.apply(
            id,
            Command::Join {
                name: format!("Member {id}"),
                devices: Devices {
                    audio: true,
                    ..Default::default()
                },
            },
        )
    }
    fn control(r: &mut Room, id: Id, action: Control, target: Id) -> Delivery {
        r.apply(
            id,
            Command::Control {
                action,
                target: Some(target),
            },
        )
    }

    #[test]
    fn admission_is_enforced_before_signaling_or_chat() {
        let mut r = Room::default();
        join(&mut r, 1);
        join(&mut r, 2);
        control(&mut r, 1, Control::EnableLobby, 0);
        let events = join(&mut r, 3);
        assert!(matches!(events.first(), Some((3, Event::Waiting))));
        assert!(
            events.iter().all(
                |(id, e)| !matches!(e,Event::Roster{room} if *id!=1 && !room.waiting.is_empty())
            )
        );
        let signal = |to| Command::Signal {
            to,
            signal: Signal::Offer {
                sdp: "offer".into(),
            },
        };
        assert!(r.apply(3, signal(2)).is_empty());
        assert!(r.apply(1, signal(3)).is_empty());
        assert!(
            r.apply(
                3,
                Command::Chat {
                    text: "outside".into()
                }
            )
            .is_empty()
        );
        control(&mut r, 2, Control::Admit, 3);
        assert_eq!(r.waiting.len(), 1);
        control(&mut r, 1, Control::Admit, 3);
        assert!(matches!(
            r.apply(3, signal(2)).as_slice(),
            [(2, Event::Signal { from: 3, .. })]
        ));
    }

    #[test]
    fn only_host_can_moderate_and_leaving_passes_control() {
        let mut r = Room::default();
        join(&mut r, 1);
        join(&mut r, 2);
        join(&mut r, 3);
        for action in [
            Control::End,
            Control::Remove,
            Control::Mute,
            Control::Lock,
            Control::Transfer,
        ] {
            assert!(matches!(
                control(&mut r, 3, action, 2).as_slice(),
                [(3, Event::Notice { .. })]
            ));
        }
        assert_eq!(r.members.len(), 3);
        assert_eq!(r.host, 1);
        assert!(!r.locked);
        assert!(r.members[&2].devices.audio);
        control(&mut r, 1, Control::Lock, 0);
        assert!(matches!(
            join(&mut r, 4).as_slice(),
            [(4, Event::Ended { .. })]
        ));
        control(&mut r, 1, Control::MuteAll, 0);
        assert!(r.members[&1].devices.audio);
        assert!(!r.members[&2].devices.audio);
        r.apply(1, Command::Leave);
        assert_eq!(r.host, 2);
        control(&mut r, 2, Control::Transfer, 3);
        assert_eq!(r.host, 3);
        assert!(
            control(&mut r, 3, Control::End, 0)
                .iter()
                .all(|(_, e)| matches!(e, Event::Ended { .. }))
        );
        assert!(r.members.is_empty());
        assert!(!r.locked);
    }
    #[test]
    fn single_presenter_and_bounded_meeting() {
        let mut r = Room::default();
        for id in 1..=CAPACITY as u32 {
            join(&mut r, id);
        }
        assert!(matches!(
            join(&mut r, 100).as_slice(),
            [(100, Event::Ended { .. })]
        ));
        let share = || Command::Devices {
            devices: Devices {
                screen: true,
                ..Default::default()
            },
        };
        r.apply(2, share());
        assert!(matches!(
            r.apply(3, share()).first(),
            Some((3, Event::StopShare))
        ));
        assert!(!r.members[&3].devices.screen);
        control(&mut r, 1, Control::StopShare, 2);
        r.apply(3, share());
        assert!(r.members[&3].devices.screen);
    }
}
