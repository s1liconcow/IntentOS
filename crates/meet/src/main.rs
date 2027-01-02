//! Serve the desk and its meeting signaling endpoint. No media is sent over HTTP.
mod turn;
use axum::{
    Router,
    extract::{
        Path, State, WebSocketUpgrade,
        ws::{Message, WebSocket},
    },
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
};
use conference::{Command, Event, Id, Room};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    env,
    net::{Ipv4Addr, SocketAddr},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU32, Ordering},
    },
    time::Duration,
};
use tokio::{
    net::TcpListener,
    sync::mpsc,
    time::{Instant, interval, timeout},
};
use tower_http::services::ServeDir;
use turn_server::config::{Config, Interface};

type Sender = mpsc::Sender<Event>;
#[derive(Default)]
struct Meeting {
    room: Room,
    listeners: HashMap<Id, Sender>,
}
#[derive(Default)]
struct Hub {
    rooms: Mutex<HashMap<String, Meeting>>,
    next: AtomicU32,
    ice: Value,
    local_turn: bool,
}
impl Hub {
    fn apply(&self, room: &str, id: Id, cmd: Command) {
        let mut rooms = self.rooms.lock().unwrap();
        let Some(meeting) = rooms.get_mut(room) else {
            return;
        };
        if !meeting.listeners.contains_key(&id) {
            return;
        }
        let leave = matches!(cmd, Command::Leave);
        let mut pending = meeting.room.apply(id, cmd);
        if leave {
            meeting.listeners.remove(&id);
        }
        // Never await a stalled socket while holding the room lock.
        let mut i = 0;
        while i < pending.len() {
            let (to, event) = &pending[i];
            if let Some(tx) = meeting.listeners.get(to) {
                let failed = tx.try_send(event.clone()).is_err();
                let to = *to;
                if failed || matches!(event, Event::Ended { .. }) {
                    meeting.listeners.remove(&to);
                    if failed {
                        pending.extend(meeting.room.apply(to, Command::Leave));
                    }
                }
            }
            i += 1;
        }
        if meeting.listeners.is_empty() {
            rooms.remove(room);
        }
    }
}

async fn connect(
    State(hub): State<Arc<Hub>>,
    Path(room): Path<String>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> Response {
    if !room.strip_prefix("call_").is_some_and(|s| {
        s.len() == 32
            && s.bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    }) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let host = headers
        .get("host")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    let origin = headers
        .get("origin")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    if origin != format!("https://{host}") && origin != format!("http://{host}") {
        return StatusCode::FORBIDDEN.into_response();
    }
    // Never tell a remote user to contact a TURN service on their own computer.
    let local = matches!(host.split(':').next(), Some("localhost" | "127.0.0.1"));
    let ice = if hub.local_turn && !local {
        json!([])
    } else {
        hub.ice.clone()
    };
    upgrade
        .max_frame_size(65536)
        .max_message_size(65536)
        .on_upgrade(move |ws| session(ws, hub, room, ice))
}

async fn session(mut ws: WebSocket, hub: Arc<Hub>, name: String, ice: Value) {
    let id = hub.next.fetch_add(1, Ordering::Relaxed) + 1;
    let welcome = serde_json::to_string(&Event::Welcome { id, ice }).unwrap();
    if ws.send(Message::Text(welcome.into())).await.is_err() {
        return;
    }
    let Ok(Some(Ok(Message::Text(text)))) = timeout(Duration::from_secs(15), ws.recv()).await
    else {
        return;
    };
    let Ok(join @ Command::Join { .. }) = serde_json::from_str(&text) else {
        return;
    };
    let (tx, mut rx) = mpsc::channel(96);
    hub.rooms
        .lock()
        .unwrap()
        .entry(name.clone())
        .or_default()
        .listeners
        .insert(id, tx);
    hub.apply(&name, id, join);
    let mut ping = interval(Duration::from_secs(15));
    let mut last_seen = Instant::now();
    let mut window = Instant::now();
    let mut count = 0;
    loop {
        tokio::select! {
            next = rx.recv() => {
                let Some(event) = next else { break };
                let text = serde_json::to_string(&event).unwrap();
                if !matches!(timeout(Duration::from_secs(5),ws.send(Message::Text(text.into()))).await,Ok(Ok(()))) || matches!(event,Event::Ended{..}) { break }
            }
            next = ws.recv() => {
                last_seen = Instant::now();
                match next {
                    Some(Ok(Message::Text(text))) => {
                        if window.elapsed() > Duration::from_secs(1) { count=0; window=last_seen; }
                        count+=1;
                        if count>160 { break }
                        let Ok(cmd) = serde_json::from_str::<Command>(&text) else { break };
                        if matches!(cmd,Command::Leave) { break }
                        hub.apply(&name,id,cmd);
                    }
                    Some(Ok(Message::Pong(_) | Message::Ping(_))) => (),
                    _ => break,
                }
            }
            _ = ping.tick() => {
                if last_seen.elapsed()>Duration::from_secs(45) || ws.send(Message::Ping(Default::default())).await.is_err() {break}
            }
        }
    }
    hub.apply(&name, id, Command::Leave);
}

fn local_turn(port: u16) -> anyhow::Result<(Config, Value)> {
    let mut random = [0; 24];
    getrandom::fill(&mut random).map_err(|_| anyhow::anyhow!("no OS entropy"))?;
    let password: String = random.iter().map(|b| format!("{b:02x}")).collect();
    let addr = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let mut config = Config::default();
    // TURN clients connect over TCP. ICE requests a UDP allocation at the relay.
    config.server.interfaces = vec![
        Interface::Tcp {
            listen: addr,
            external: addr,
            idle_timeout: 60,
            ssl: None,
        },
        Interface::Udp {
            listen: addr,
            external: addr,
            idle_timeout: 60,
            mtu: 1500,
        },
    ];
    config
        .auth
        .static_credentials
        .insert("desk".into(), password.clone());
    Ok((
        config,
        json!([{ "urls":format!("turn:{addr}?transport=tcp"), "username":"desk","credential":password }]),
    ))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let port: u16 = env::args().nth(1).unwrap_or("8787".into()).parse()?;
    let addr = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await?;
    let (turn, ice) = if let Ok(servers) = env::var("INTENTOS_ICE_SERVERS") {
        let ice: Value = serde_json::from_str(&servers)?;
        anyhow::ensure!(
            ice.is_array(),
            "INTENTOS_ICE_SERVERS must be an array of RTCIceServer objects"
        );
        (None, ice)
    } else {
        let (config, ice) = local_turn(
            env::var("INTENTOS_TURN_PORT")
                .unwrap_or("3478".into())
                .parse()?,
        )?;
        (Some(config), ice)
    };
    let hub = Arc::new(Hub {
        ice,
        local_turn: turn.is_some(),
        ..Hub::default()
    });
    let router = Router::new()
        .route("/gvc/ping", get(async || StatusCode::NO_CONTENT))
        .route("/gvc/{room}", get(connect))
        .fallback_service(ServeDir::new("dist/web"))
        .with_state(hub);
    println!("Open http://localhost:{port}");
    let serve = async { axum::serve(addr, router).await };
    if let Some(config) = turn {
        tokio::select! {
            result = serve => result?,
            result = turn::serve(config) => result?,
        }
    } else {
        serve.await?;
    }
    Ok(())
}
