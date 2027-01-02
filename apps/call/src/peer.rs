//! One WebRTC connection per pair. The higher id offers. Audio, camera and
//! presentation always have separate transceivers so devices can change live.
use super::*;
use conference::Signal;
use std::collections::VecDeque;
use web_sys::{
    RtcBundlePolicy, RtcConfiguration, RtcIceCandidateInit, RtcOfferOptions, RtcPeerConnection,
    RtcPeerConnectionIceEvent, RtcPeerConnectionState, RtcRtpTransceiver,
    RtcRtpTransceiverDirection, RtcSdpType, RtcSessionDescriptionInit, RtcSignalingState,
    RtcTrackEvent,
};

pub struct Peer {
    pc: RtcPeerConnection,
    remote: Id,
    client: Weak<Client>,
    _events: Vec<EventListener>,
    last_connected: Cell<f64>,
    retries: Cell<u8>,
    queue: RefCell<VecDeque<Signal>>,
    early: RefCell<Vec<RtcIceCandidateInit>>,
    busy: Cell<bool>,
}
impl Peer {
    pub fn new(c: &Rc<Client>, id: Id) -> Result<Rc<Self>, JsValue> {
        let cfg = RtcConfiguration::new();
        // All three transceivers share one ICE transport and TURN allocation.
        cfg.set_bundle_policy(RtcBundlePolicy::MaxBundle);
        cfg.set_ice_servers(&c.ice.borrow());
        let pc = RtcPeerConnection::new_with_configuration(&cfg)?;
        let mut events = vec![];
        let weak = Rc::downgrade(c);
        events.push(EventListener::new(&pc, "icecandidate", move |e| {
            if let Some(c) = weak.upgrade()
                && let Some(it) = e.unchecked_ref::<RtcPeerConnectionIceEvent>().candidate()
                && let Some(mid) = it.sdp_mid()
            {
                c.send(Command::Signal {
                    to: id,
                    signal: Signal::Ice {
                        candidate: it.candidate(),
                        mid,
                    },
                });
            }
        }));
        let weak = Rc::downgrade(c);
        events.push(EventListener::new(&pc, "track", move |e| {
            let e = e.unchecked_ref::<RtcTrackEvent>();
            let pc: RtcPeerConnection = e.target().unwrap().unchecked_into();
            let transceivers = pc.get_transceivers();
            let index = transceivers.index_of(&e.transceiver(), 0);
            if let Some(c) = weak.upgrade()
                && (0..=2).contains(&index)
            {
                c.attach(id, index as usize, Some(e.track()));
            }
        }));
        let weak = Rc::downgrade(c);
        events.push(EventListener::new(&pc, "connectionstatechange", move |e| {
            let pc: RtcPeerConnection = e.target().unwrap().unchecked_into();
            let state = match pc.connection_state() {
                RtcPeerConnectionState::Connected => "connected",
                RtcPeerConnectionState::Disconnected => "reconnecting",
                RtcPeerConnectionState::Failed => "reconnecting",
                RtcPeerConnectionState::Closed => return,
                _ => "connecting",
            };
            if let Some(c) = weak.upgrade() {
                c.peer_state(id, state);
            }
        }));
        let peer = Rc::new(Self {
            pc,
            remote: id,
            client: Rc::downgrade(c),
            _events: events,
            last_connected: Cell::new(Date::now()),
            retries: Cell::new(0),
            queue: RefCell::default(),
            early: RefCell::default(),
            busy: Cell::new(false),
        });
        if c.me.get() > id {
            for kind in ["audio", "video", "video"] {
                peer.pc.add_transceiver_with_str(kind);
            }
            peer.offer();
        }
        Ok(peer)
    }

    fn offer(self: &Rc<Self>) {
        let p = self.clone();
        spawn_local(async move {
            if let Err(e) = p.describe(true).await {
                p.error(e);
            }
        });
    }

    // Only the original offerer restarts ICE. Keep the same senders, tracks
    // and room membership while the browsers try a new network path.
    pub fn check(self: &Rc<Self>, now: f64) {
        match self.pc.connection_state() {
            RtcPeerConnectionState::Connected => {
                self.last_connected.set(now);
                self.retries.set(0);
                return;
            }
            RtcPeerConnectionState::Closed => return,
            _ => (),
        }
        let Some(c) = self.client.upgrade() else {
            return;
        };
        let age = now - self.last_connected.get();
        let retries = self.retries.get();
        if age >= 20_000. {
            if retries < 3 {
                self.retries.set(3);
                c.peer_state(self.remote, "failed");
                c.notice("Media unavailable. Check the network and TURN settings, then rejoin.");
            }
        } else if c.me.get() > self.remote
            && retries < 2
            && age >= 6_000. * f64::from(retries + 1)
            && !self.busy.get()
            && self.pc.signaling_state() == RtcSignalingState::Stable
        {
            self.retries.set(retries + 1);
            c.peer_state(self.remote, "reconnecting");
            self.offer();
        }
    }

    pub fn close(&self) {
        self.pc.close();
    }
    fn error(&self, e: JsValue) {
        if self.pc.connection_state() == RtcPeerConnectionState::Closed {
            return;
        }
        web_sys::console::warn_1(&e);
        if let Some(c) = self.client.upgrade() {
            c.peer_state(self.remote, "failed");
            c.notice("Could not establish a media connection. Leave and try again.");
        }
    }

    pub fn replace(self: &Rc<Self>, index: usize, track: Option<&MediaStreamTrack>) {
        let t = self.pc.get_transceivers().get(index as u32);
        if t.is_undefined() {
            return;
        }
        let update = t
            .unchecked_into::<RtcRtpTransceiver>()
            .sender()
            .replace_track(track);
        let p = self.clone();
        spawn_local(async move {
            if let Err(e) = JsFuture::from(update).await {
                p.error(e);
            }
        });
    }

    async fn describe(&self, offer: bool) -> Result<(), JsValue> {
        let Some(c) = self.client.upgrade() else {
            return Ok(());
        };
        let transceivers = self.pc.get_transceivers();
        if transceivers.length() != 3 {
            return Err("Unexpected media layout".into());
        }
        for (i, t) in transceivers.iter().enumerate() {
            let t = t.unchecked_into::<RtcRtpTransceiver>();
            t.set_direction(RtcRtpTransceiverDirection::Sendrecv);
            let track = c.track(i);
            JsFuture::from(t.sender().replace_track(track.as_ref())).await?;
        }
        let local = if offer {
            let options = RtcOfferOptions::new();
            options.set_ice_restart(self.retries.get() > 0);
            self.pc.create_offer_with_rtc_offer_options(&options)
        } else {
            self.pc.create_answer()
        };
        let desc = JsFuture::from(local)
            .await?
            .unchecked_into::<RtcSessionDescriptionInit>();
        JsFuture::from(self.pc.set_local_description(&desc)).await?;
        let sdp = desc.get_sdp().ok_or("Missing SDP")?;
        let signal = if offer {
            Signal::Offer { sdp }
        } else {
            Signal::Answer { sdp }
        };
        c.send(Command::Signal {
            to: self.remote,
            signal,
        });
        Ok(())
    }

    // WebSocket ordering alone does not serialize asynchronous SDP operations.
    pub fn receive(self: &Rc<Self>, signal: Signal) {
        if self.queue.borrow().len() >= 128 {
            return;
        }
        self.queue.borrow_mut().push_back(signal);
        if self.busy.replace(true) {
            return;
        }
        let p = self.clone();
        spawn_local(async move {
            loop {
                let Some(msg) = p.queue.borrow_mut().pop_front() else {
                    break;
                };
                if let Err(e) = p.handle(msg).await {
                    p.error(e);
                }
            }
            p.busy.set(false);
        });
    }

    async fn handle(&self, msg: Signal) -> Result<(), JsValue> {
        let Some(c) = self.client.upgrade() else {
            return Ok(());
        };
        let (kind, sdp) = match msg {
            Signal::Ice { candidate, mid } => {
                let ice = RtcIceCandidateInit::new(&candidate);
                ice.set_sdp_mid(Some(&mid));
                if self.pc.remote_description().is_some() {
                    JsFuture::from(
                        self.pc
                            .add_ice_candidate_with_opt_rtc_ice_candidate_init(Some(&ice)),
                    )
                    .await?;
                } else if self.early.borrow().len() < 64 {
                    self.early.borrow_mut().push(ice);
                }
                return Ok(());
            }
            Signal::Offer { sdp } if self.remote > c.me.get() => (RtcSdpType::Offer, sdp),
            Signal::Answer { sdp } if self.remote < c.me.get() => (RtcSdpType::Answer, sdp),
            _ => return Ok(()),
        };
        let expected = if kind == RtcSdpType::Offer {
            RtcSignalingState::Stable
        } else {
            RtcSignalingState::HaveLocalOffer
        };
        if self.pc.signaling_state() != expected {
            return Ok(());
        }
        let desc = RtcSessionDescriptionInit::new(kind);
        desc.set_sdp(&sdp);
        JsFuture::from(self.pc.set_remote_description(&desc)).await?;
        if kind == RtcSdpType::Offer {
            self.describe(false).await?;
        }
        let early = std::mem::take(&mut *self.early.borrow_mut());
        for ice in early {
            JsFuture::from(
                self.pc
                    .add_ice_candidate_with_opt_rtc_ice_candidate_init(Some(&ice)),
            )
            .await?;
        }
        Ok(())
    }
}
