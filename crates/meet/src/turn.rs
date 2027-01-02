//! Loopback TURN for the desktop demo. Only allocations in this process can
//! exchange data. The TURN service handles authentication, permissions and
//! channel bindings. WebRTC endpoints retain the keys for the media.
use bytes::BytesMut;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWriteExt},
    net::TcpListener,
    sync::mpsc,
    time::timeout,
};
use turn_server::{
    config::Config,
    handler::Handler,
    service::{Service, ServiceOptions, Transport, session::Identifier},
    statistics::Statistics,
};

async fn read_frame(
    reader: &mut (impl AsyncRead + Unpin),
    packet: &mut BytesMut,
) -> std::io::Result<()> {
    let mut header = [0; 4];
    reader.read_exact(&mut header).await?;
    let len = u16::from_be_bytes([header[2], header[3]]) as usize;
    if len > 16384 || header[0] >= 128 {
        return Err(std::io::ErrorKind::InvalidData.into());
    }
    let size = len + if header[0] < 64 { 20 } else { 4 };
    // TCP ChannelData messages have 0-3 alignment bytes on the wire. The
    // declared size excludes them, and the datagram delivered to a peer must too.
    packet.resize(size.next_multiple_of(4), 0);
    packet[..4].copy_from_slice(&header);
    reader.read_exact(&mut packet[4..]).await?;
    packet.truncate(size);
    Ok(())
}

pub async fn serve(config: Config) -> anyhow::Result<()> {
    let interfaces = config.server.get_interface_addrs();
    let addr = interfaces[0].addr;
    let listener = TcpListener::bind(addr).await?;
    let service = Service::new(ServiceOptions {
        interfaces,
        realm: config.server.realm.clone(),
        port_range: config.server.port_range,
        handler: Handler::new(config, Statistics::default()).await?,
    });
    let peers = Arc::new(Mutex::new(HashMap::new()));
    loop {
        let (socket, source) = listener.accept().await?;
        let _ = socket.set_nodelay(true);
        let peers = peers.clone();
        let service = service.clone();
        let id = Identifier {
            source,
            interface: addr,
            external: addr,
            transport: Transport::Tcp,
        };
        let (tx, mut rx) = mpsc::channel::<BytesMut>(128);
        peers.lock().unwrap().insert(id, tx);
        tokio::spawn(async move {
            let (mut reader, mut writer) = socket.into_split();
            let mut router = service.make_router(id);
            let read = async {
                let mut packet = BytesMut::new();
                loop {
                    if !matches!(
                        timeout(
                            Duration::from_secs(90),
                            read_frame(&mut reader, &mut packet)
                        )
                        .await,
                        Ok(Ok(()))
                    ) {
                        break;
                    }
                    let mut response = BytesMut::new();
                    let Ok(Some(result)) = router.route(&packet, &mut response).await else {
                        continue;
                    };
                    let target = result.relay.unwrap_or(id);
                    response.resize(response.len().next_multiple_of(4), 0);
                    if let Some(tx) = peers.lock().unwrap().get(&target) {
                        let _ = tx.try_send(response);
                    }
                }
            };
            let write = async {
                while let Some(bytes) = rx.recv().await {
                    if !matches!(
                        timeout(Duration::from_secs(10), writer.write_all(&bytes)).await,
                        Ok(Ok(()))
                    ) {
                        break;
                    }
                }
            };
            tokio::select! {_ = read=>{},_ = write=>{}}
            peers.lock().unwrap().remove(&id);
            service.get_session_manager().refresh(&id, 0);
        });
    }
}

#[cfg(test)]
mod tests {
    #[tokio::test]
    async fn stream_alignment_is_stripped_between_datagrams() {
        let mut stream = &[0x40, 1, 0, 3, 1, 2, 3, 0, 0x40, 1, 0, 1, 4, 0, 0, 0][..];
        let mut frame = bytes::BytesMut::new();
        super::read_frame(&mut stream, &mut frame).await.unwrap();
        assert_eq!(&frame[4..], &[1, 2, 3]);
        super::read_frame(&mut stream, &mut frame).await.unwrap();
        assert_eq!(&frame[4..], &[4]);
        assert!(stream.is_empty());
    }
}
