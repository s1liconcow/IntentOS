// Cloudflare Pages advanced mode. Only /wisp/ reaches the worker (see pages-routes.json).
import { connect } from "cloudflare:sockets";

const origin = "https://intentos.challoner.dev";
const sites = ["www.debian.org", "www.kernel.org"];
const decode = new TextDecoder("utf-8", { fatal: true });
const CONNECT = 1, DATA = 2, CONTINUE = 3, CLOSE = 4;
const BLOCKED = 0x48, ERROR = 3, DONE = 2;

// Check the first TLS ClientHello before dialing a shared HTTPS endpoint. A raw
// WebSocket client must present the same exact SNI as the approved Wisp host.
function serverName(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (i) => view.getUint16(i);
  if (bytes.length < 5) return null;
  if (bytes[0] !== 22 || bytes[1] !== 3 || u16(3) > 16384) throw Error("Expected TLS");
  const end = 5 + u16(3);
  if (bytes.length < end) return null;
  if (bytes[5] !== 1 || (view.getUint32(5) & 0xffffff) !== end - 9) throw Error("Expected ClientHello");
  let i = 44 + bytes[43]; // protocol version, random, session ID
  i += 2 + u16(i); // cipher suites
  i += 1 + bytes[i]; // compression methods
  if (i + 2 + u16(i) !== end) throw Error("Invalid extensions");
  let name;
  for (i += 2; i < end;) {
    const kind = u16(i), size = u16(i + 2);
    i += 4;
    if (i + size > end) throw Error("Invalid extension");
    if (kind === 0) {
      if (name || size < 6 || u16(i) !== size - 2 || bytes[i + 2] !== 0 || u16(i + 3) !== size - 5) throw Error("Invalid SNI");
      name = decode.decode(bytes.subarray(i + 5, i + size));
    }
    i += size;
  }
  return name;
}

function session(ws) {
  const streams = new Map();
  function send(type, id, bytes) {
    if (ws.readyState !== 1) return;
    const frame = new Uint8Array(5 + bytes.length);
    frame[0] = type;
    new DataView(frame.buffer).setUint32(1, id, true);
    frame.set(bytes, 5);
    ws.send(frame);
  }
  function close(s, code) {
    if (streams.get(s.id) !== s) return;
    streams.delete(s.id);
    clearTimeout(s.timer);
    s.socket?.close().catch(() => {});
    if (code) send(CLOSE, s.id, [code]);
  }
  function grant(s) {
    if (streams.get(s.id) !== s) return;
    s.ready = true;
    send(CONTINUE, s.id, [1, 0, 0, 0]);
  }
  async function receive(s) {
    try {
      for await (const bytes of s.socket.readable) {
        if (streams.get(s.id) !== s) return;
        s.remaining -= bytes.length;
        if (s.remaining < 0) return close(s, ERROR);
        send(DATA, s.id, bytes);
      }
      close(s, DONE);
    } catch { close(s, ERROR); }
  }
  async function write(s, bytes) {
    s.ready = false;
    try {
      if (!s.socket) {
        const hello = new Uint8Array(s.prefix.length + bytes.length);
        hello.set(s.prefix);
        hello.set(bytes, s.prefix.length);
        const name = serverName(hello);
        if (name === null) { s.prefix = hello; return grant(s); }
        if (name !== s.host) return close(s, BLOCKED);
        s.socket = connect({ hostname: s.host, port: 443 });
        s.socket.closed.catch(() => close(s, ERROR));
        await s.socket.opened;
        if (streams.get(s.id) !== s) return;
        s.writer = s.socket.writable.getWriter();
        receive(s);
        bytes = hello;
      }
      await s.writer.write(bytes);
      grant(s);
    } catch { close(s, ERROR); }
  }
  ws.binaryType = "arraybuffer";
  ws.accept();
  ws.addEventListener("message", ({ data }) => {
    if (!(data instanceof ArrayBuffer) || data.byteLength < 5 || data.byteLength > 65541) return ws.close(1008);
    const frame = new Uint8Array(data), view = new DataView(data);
    const id = view.getUint32(1, true), type = frame[0], s = streams.get(id);
    if (!id) return ws.close(1008);
    if (type === CLOSE) { if (s) close(s); return; }
    if (type === CONNECT && !s && frame.length >= 9 && frame.length <= 261 && frame[5] === 1 && view.getUint16(6, true) === 443) {
      let host;
      try { host = decode.decode(frame.subarray(8)); } catch { return ws.close(1008); }
      if (!sites.includes(host) || streams.size >= 6) return send(CLOSE, id, [BLOCKED]);
      const stream = { id, host, remaining: 16 * 1024 * 1024, prefix: new Uint8Array() };
      stream.timer = setTimeout(() => close(stream, ERROR), 90000);
      streams.set(id, stream);
      return grant(stream);
    }
    if (type === DATA && s?.ready && frame.length > 5) return void write(s, frame.subarray(5));
    if (s) close(s, BLOCKED);
    else send(CLOSE, id, [BLOCKED]);
  });
  const stop = () => { for (const s of streams.values()) close(s); };
  ws.addEventListener("close", stop);
  ws.addEventListener("error", stop);
  send(CONTINUE, 0, [0, 0, 0, 0]);
}

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/wisp/") return env.ASSETS.fetch(request);
    if (url.origin !== origin || url.search || request.method !== "GET") return new Response(null, { status: 403 });
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return Response.json({ sites }, { headers: { "Cache-Control": "no-store" } });
    }
    if (request.headers.get("Origin") !== origin) return new Response(null, { status: 403 });
    const [client, server] = Object.values(new WebSocketPair());
    session(server);
    return new Response(null, { status: 101, webSocket: client });
  },
};
