// The TCP-only subset of Wisp v1 used by unkernel. No listener outside the desk,
// no client-selected ports and no arbitrary destinations, even for a raw WS client.
import { lookup } from "node:dns/promises";
import { connect, isIP } from "node:net";
import { request as http } from "node:http";
import { request as https } from "node:https";
import { readFileSync } from "node:fs";
import { X509Certificate } from "node:crypto";
import ipaddr from "ipaddr.js";
import { WebSocketServer, WebSocket } from "ws";

const CONNECT = 1, DATA = 2, CONTINUE = 3, CLOSE = 4;
const BLOCKED = 0x48, ERROR = 0x03, DONE = 0x02;
const MAX_STREAMS = 32, MAX_CLIENTS = 8;
const defaults = "www.w3.org,www.rfc-editor.org,example.org,www.debian.org,www.kernel.org";

export function settings(env = process.env) {
  const sites = (env.INTENTOS_WISP_SITES ?? defaults).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  for (const host of sites) {
    if (host.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) ||
        isIP(host) || host.endsWith(".localhost") || host.endsWith(".local")) throw Error("Expected exact public DNS names in INTENTOS_WISP_SITES");
  }
  const upstream = env.HTTPS_PROXY || env.https_proxy;
  const proxy = upstream ? new URL(upstream) : null;
  if (proxy && !["http:", "https:"].includes(proxy.protocol)) throw Error("Unsupported HTTPS_PROXY scheme");
  const cert = env.INTENTOS_WISP_CA || (proxy && env.CODEX_PROXY_CERT);
  // Only the public CA is sent to the disposable guest. Never send proxy credentials.
  const ca = cert ? new X509Certificate(readFileSync(cert)) : null;
  if (ca && !ca.ca) throw Error("The Wisp trust anchor must be a CA certificate");
  return { sites, proxy, ca: ca?.raw.toString("base64") };
}

export async function publicAddress(host, resolve = lookup) {
  const { address } = await resolve(host, { family: 4 });
  if (ipaddr.parse(address).range() !== "unicast") throw Error("Non-public destination");
  return address;
}

async function dial(host, proxy, signal) {
  if (!proxy) {
    // Use exactly the address we checked, with no second DNS resolution.
    const address = await publicAddress(host);
    signal.throwIfAborted();
    return connect({ host: address, port: 443, signal });
  }
  // The configured enterprise proxy resolves destinations and applies its own egress rules.
  // A refusal or failure is final. Never retry outside the proxy.
  return new Promise((resolve, reject) => {
    const headers = { Host: host + ":443" };
    if (proxy.username || proxy.password) {
      const login = decodeURIComponent(proxy.username) + ":" + decodeURIComponent(proxy.password);
      headers["Proxy-Authorization"] = "Basic " + Buffer.from(login).toString("base64");
    }
    const request = proxy.protocol === "https:" ? https : http;
    const req = request({ hostname: proxy.hostname, port: proxy.port || undefined, method: "CONNECT",
      path: headers.Host, headers, agent: false, signal });
    req.on("error", reject);
    req.on("connect", (res, socket, head) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        return reject(Error("Upstream refused CONNECT"));
      }
      if (head.length) socket.unshift(head);
      resolve(socket);
    });
    req.end();
  });
}

function session(ws, { sites, proxy }) {
  const streams = new Map();
  function send(type, id, bytes) {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > 4 * 1024 * 1024) return ws.terminate();
    const frame = Buffer.alloc(5 + bytes.length);
    frame[0] = type;
    frame.writeUInt32LE(id, 1);
    frame.set(bytes, 5);
    ws.send(frame);
  }
  function close(id, reason) {
    const stream = streams.get(id);
    streams.delete(id);
    stream?.cancel.abort();
    stream?.socket?.destroy();
    if (reason) send(CLOSE, id, [reason]);
  }
  // Zero initial credit. Grant one packet after the connection opens and after
  // each write drains, bounding uploads even when the upstream is slow.
  send(CONTINUE, 0, [0, 0, 0, 0]);
  function grant(id, stream) {
    if (streams.get(id) !== stream) return;
    stream.credit = true;
    send(CONTINUE, id, [1, 0, 0, 0]);
  }
  async function open(id, frame) {
    const host = frame.toString("utf8", 8);
    if (frame.length < 9 || frame[5] !== 1 || frame.readUInt16LE(6) !== 443 || !sites.includes(host)) return close(id, BLOCKED);
    if (streams.size >= MAX_STREAMS) return close(id, 0x49);
    const stream = { cancel: new AbortController(), credit: false };
    streams.set(id, stream);
    const timer = setTimeout(() => close(id, ERROR), 15000);
    const current = () => streams.get(id) === stream;
    stream.cancel.signal.onabort = () => clearTimeout(timer);
    try {
      const socket = await dial(host, proxy, stream.cancel.signal);
      if (!current()) return socket.destroy();
      stream.socket = socket;
      socket.setTimeout(90000, () => socket.destroy());
      socket.on("data", (bytes) => { if (current()) send(DATA, id, bytes); });
      socket.on("error", () => { if (current()) close(id, ERROR); });
      socket.on("close", () => { if (current()) close(id, DONE); });
      const ready = () => { clearTimeout(timer); grant(id, stream); };
      if (socket.connecting) socket.once("connect", ready);
      else ready();
    } catch { if (current()) close(id, ERROR); }
  }
  ws.on("message", (frame, binary) => {
    if (!binary || frame.length < 5) return ws.close(1002);
    const id = frame.readUInt32LE(1), type = frame[0], stream = streams.get(id);
    if (!id) return ws.close(1002);
    if (type === CONNECT && !stream) return void open(id, frame);
    if (type === CLOSE) return close(id);
    if (type !== DATA || !stream?.credit) return close(id, ERROR);
    stream.credit = false;
    stream.socket.write(frame.subarray(5), (err) => { if (!err) grant(id, stream); });
  });
  ws.on("error", () => ws.terminate());
  ws.on("close", () => { for (const id of streams.keys()) close(id); });
}

export function localOrigin(req) {
  const port = req.socket.localPort, host = req.headers.host;
  if (host === `localhost:${port}` || host === `127.0.0.1:${port}`) return "http://" + host;
}

export function attachWisp(server, config) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 65536 + 5, perMessageDeflate: false });
  server.on("upgrade", (req, socket, head) => {
    const origin = localOrigin(req);
    if (!origin || req.headers.origin !== origin || req.url !== "/wisp/" || !config.sites.length || wss.clients.size >= MAX_CLIENTS) {
      return socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    }
    wss.handleUpgrade(req, socket, head, (ws) => session(ws, config));
  });
  return wss;
}
