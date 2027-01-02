use super::*;
use web_sys::{
    AnalyserNode, MediaDeviceInfo, MediaDeviceKind, MediaStreamAudioSourceNode,
    MediaStreamConstraints,
};

pub struct Input {
    track: MediaStreamTrack,
    _ended: EventListener,
}
impl Drop for Input {
    fn drop(&mut self) {
        self.track.stop();
    }
}

pub struct Meter {
    source: MediaStreamAudioSourceNode,
    analyser: AnalyserNode,
}
impl Drop for Meter {
    fn drop(&mut self) {
        let _ = self.source.disconnect();
    }
}
impl Meter {
    fn new(context: &AudioContext, track: &MediaStreamTrack) -> Result<Self, JsValue> {
        let stream = MediaStream::new()?;
        stream.add_track(track);
        let source = context.create_media_stream_source(&stream)?;
        let analyser = context.create_analyser()?;
        analyser.set_fft_size(512);
        source.connect_with_audio_node(&analyser)?;
        Ok(Self { source, analyser })
    }
    fn amplitude(&self) -> f32 {
        let mut buffer = [0f32; 512];
        self.analyser.get_float_time_domain_data(&mut buffer);
        (buffer.iter().map(|v| v * v).sum::<f32>() / 512.).sqrt()
    }
}

const ACTIONS: [&str; 3] = ["audio", "video", "screen"];
impl Client {
    pub fn track(&self, index: usize) -> Option<MediaStreamTrack> {
        self.sources[index]
            .borrow()
            .as_ref()
            // MediaStreamTrack::clone creates an independent capture. Share
            // the JS handle so stop() ends the preview and every sender.
            .map(|s| Clone::clone(&s.track))
    }
    pub fn devices(&self) -> Devices {
        Devices {
            audio: self.track(0).is_some(),
            video: self.track(1).is_some(),
            screen: self.track(2).is_some(),
        }
    }
    pub fn list_devices(self: &Rc<Self>) {
        let Ok(media) = web_sys::window().unwrap().navigator().media_devices() else {
            return;
        };
        let Ok(devices) = media.enumerate_devices() else {
            return;
        };
        let c = self.clone();
        spawn_local(async move {
            let Ok(devices) = JsFuture::from(devices).await else {
                return;
            };
            if c.closed.get() {
                return;
            }
            let devices = js_sys::Array::from(&devices);
            for (selector, kind, default_name) in [
                (
                    "#gvc-audio",
                    MediaDeviceKind::Audioinput,
                    "Default microphone",
                ),
                ("#gvc-video", MediaDeviceKind::Videoinput, "Default camera"),
            ] {
                let select = c.get(selector).unchecked_into::<HtmlSelectElement>();
                let current = select.value();
                select.set_inner_html("");
                let default = document().create_element("option").unwrap();
                text(&default, default_name);
                attr(&default, "value", "");
                let _ = select.append_child(&default);
                for item in devices.iter() {
                    let device = item.unchecked_into::<MediaDeviceInfo>();
                    if device.kind() != kind
                        || device.device_id().is_empty()
                        || device.device_id() == "default"
                    {
                        continue;
                    }
                    let option = document().create_element("option").unwrap();
                    let label = device.label();
                    text(
                        &option,
                        if label.is_empty() {
                            "Available device"
                        } else {
                            &label
                        },
                    );
                    attr(&option, "value", &device.device_id());
                    let _ = select.append_child(&option);
                }
                select.set_value(&current);
                if select.selected_index() < 0 {
                    select.set_selected_index(0);
                }
            }
        });
    }
    fn request(&self, index: usize) -> Result<Promise, JsValue> {
        let media = web_sys::window().unwrap().navigator().media_devices()?;
        if index == 2 {
            return media.get_display_media();
        }
        let selected = self
            .get(&format!("#gvc-{}", ACTIONS[index]))
            .unchecked_into::<HtmlSelectElement>()
            .value();
        let constraints = MediaStreamConstraints::new();
        let mut opts = if index == 0 {
            serde_json::json!({"echoCancellation":true,"noiseSuppression":true,"autoGainControl":true})
        } else {
            serde_json::json!({"width":{"ideal":960},"height":{"ideal":540},"frameRate":{"ideal":24}})
        };
        if !selected.is_empty() {
            opts["deviceId"] = serde_json::json!({"exact":selected});
        }
        let settings = js_sys::JSON::parse(&opts.to_string())?;
        if index == 0 {
            constraints.set_audio(&settings)
        } else {
            constraints.set_video(&settings)
        }
        media.get_user_media_with_constraints(&constraints)
    }
    pub fn capture(self: &Rc<Self>, index: usize) {
        if self.busy[index].replace(true) {
            return;
        }
        self.resume();
        let button = self.get(&format!("[data-act={}]", ACTIONS[index]));
        flag(&button, "disabled", true);
        // Request immediately inside the click, preserving display-capture user activation.
        let promise = self.request(index);
        let c = self.clone();
        spawn_local(async move {
            let result = match promise {
                Ok(p) => JsFuture::from(p).await,
                Err(e) => Err(e),
            };
            c.busy[index].set(false);
            flag(&button, "disabled", false);
            match result {
                Ok(stream) => {
                    let stream = stream.unchecked_into::<MediaStream>();
                    let track = stream
                        .get_tracks()
                        .get(0)
                        .unchecked_into::<MediaStreamTrack>();
                    if c.closed.get() {
                        track.stop();
                        return;
                    }
                    let weak = Rc::downgrade(&c);
                    let ended = EventListener::new(&track, "ended", move |_| {
                        if let Some(c) = weak.upgrade() {
                            c.replace(index, None);
                        }
                    });
                    c.replace(
                        index,
                        Some(Input {
                            track,
                            _ended: ended,
                        }),
                    );
                    if index != 2 {
                        c.list_devices();
                    }
                }
                Err(_) => c.notice(match index {
                    0 => "Microphone unavailable. Check your device or browser permissions.",
                    1 => "Camera unavailable. Check your device or browser permissions.",
                    _ => "Screen sharing was canceled or is unavailable.",
                }),
            }
        });
    }

    pub fn replace(self: &Rc<Self>, index: usize, input: Option<Input>) {
        self.sources[index].replace(input);
        let track = self.track(index);
        self.attach(0, index, track.clone());
        for peer in self.peers.borrow().values() {
            peer.replace(index, track.as_ref());
        }
        self.paint_self();
        self.layout();
        if self.live() {
            self.send(Command::Devices {
                devices: self.devices(),
            });
        }
    }

    pub fn attach(&self, id: Id, kind: usize, track: Option<MediaStreamTrack>) {
        let key = if kind == 2 { "screen" } else { "seat" };
        let Some(tile) = self
            .root
            .query_selector(&format!("#gvc-{key}-{id}"))
            .unwrap()
        else {
            return;
        };
        if kind == 0 {
            self.meters.borrow_mut().remove(&id);
            if let Some(ctx) = &self.context
                && let Some(t) = &track
                && let Ok(meter) = Meter::new(ctx, t)
            {
                self.meters.borrow_mut().insert(id, meter);
            }
        }
        let v = find(&tile, "video").unchecked_into::<HtmlVideoElement>();
        let stream = v
            .src_object()
            .unwrap_or_else(|| MediaStream::new().unwrap());
        for t in stream.get_tracks().iter() {
            let old = t.unchecked_into::<MediaStreamTrack>();
            if (old.kind() == "audio") == (kind == 0) {
                stream.remove_track(&old);
            }
        }
        if let Some(t) = track {
            stream.add_track(&t);
            v.set_src_object(Some(&stream));
            if let Ok(p) = v.play() {
                spawn_local(async move {
                    if JsFuture::from(p).await.is_err() && v.paused() && v.is_connected() {
                        let Some(parent) = v.parent_element() else {
                            return;
                        };
                        hide(&find(&parent, "[data-act=play]"), false);
                    }
                });
            }
        }
    }
    pub fn resume(&self) {
        if let Some(ctx) = &self.context {
            let _ = ctx.resume();
        }
        let videos = self.root.query_selector_all("video").unwrap();
        for i in 0..videos.length() {
            let video = videos.get(i).unwrap().unchecked_into::<HtmlVideoElement>();
            if video.paused() && video.src_object().is_some_and(|s| s.active()) {
                if let Ok(p) = video.play() {
                    spawn_local(async move {
                        let _ = JsFuture::from(p).await;
                    });
                }
                hide(
                    &find(&video.parent_element().unwrap(), "[data-act=play]"),
                    true,
                );
            }
        }
    }
    pub fn sample(&self) {
        let mut loudest = (0, 0.018);
        let mut local = 0.;
        for (&id, meter) in self.meters.borrow().iter() {
            let level = meter.amplitude();
            if id == 0 {
                local = level;
            }
            if level > loudest.1 {
                loudest = (id, level);
            }
            if let Some(tile) = self
                .root
                .query_selector(&format!("#gvc-seat-{id}"))
                .unwrap()
            {
                flag(&tile, "data-speaking", level > 0.018);
            }
        }
        attr(
            &self.get(".gvc-meter i"),
            "style",
            &format!("width:{:.0}%", (local * 750.).min(100.)),
        );
        if !self.live() {
            return;
        }
        let now = Date::now();
        let elapsed = ((now - self.started.get()) / 1000.) as u32;
        let t = format!("{:02}:{:02}", elapsed / 60, elapsed % 60);
        let clock = self.get("#gvc-elapsed");
        if clock.text_content().as_deref() != Some(t.as_str()) {
            text(&clock, &t);
            for peer in self.peers.borrow().values() {
                peer.check(now);
            }
        }
        if loudest.1 > 0.018 && loudest.0 != self.speaker.get() && now - self.switched.get() > 1600.
        {
            self.switched.set(now);
            self.speaker.set(loudest.0);
            if (self.focus.get() || self.root.has_attribute("data-mini"))
                && self.pinned.get().is_none()
            {
                self.layout();
            }
        }
    }
}
