// The public desk uses one in-memory Rust room per call, with Cloudflare
// handling WebSocket upgrades. No meeting content is written to storage.
import { DurableObject } from "cloudflare:workers";
import { HostedRoom, initSync } from "./room.js";
import wasm from "./room_bg.wasm";
initSync({ module: wasm });

const origin = "https://intentos.challoner.dev";
export default {
  fetch(request, env) {
    const url = new URL(request.url);
    if (url.origin !== origin || request.method !== "GET") return new Response(null, { status: 403 });
    if (url.pathname === "/gvc/ping") return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
    if (!/^\/gvc\/call_[a-f0-9]{32}$/.test(url.pathname)) return new Response(null, { status: 404 });
    if (request.headers.get("Origin") !== origin) return new Response(null, { status: 403 });
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response(null, { status: 426 });
    return env.ROOMS.get(env.ROOMS.idFromName(url.pathname)).fetch(request);
  },
};

export class Meeting extends DurableObject {
  room = new HostedRoom();
  sockets = new Map();
  next = 1;

  fetch() {
    // Eight active participants, eight in the lobby, plus a few handshakes.
    if (this.sockets.size >= 20) return new Response(null, { status: 429 });
    const { 0: client, 1: server } = new WebSocketPair();
    const id = this.next++;
    server.accept();
    let joined = false, since = Date.now(), count = 0;
    const timeout = setTimeout(() => this.leave(id), 15000);
    this.sockets.set(id, { server, timeout });
    server.addEventListener("close", () => this.leave(id));
    server.addEventListener("error", () => this.leave(id));
    server.addEventListener("message", ({ data }) => {
      if (!this.sockets.has(id)) return;
      if (Date.now() - since >= 1000) { since = Date.now(); count = 0; }
      if (++count > 160 || typeof data !== "string" || data.length > 65536) return this.leave(id);
      try {
        const { type } = JSON.parse(data);
        if (type === "leave" || (!joined && type !== "join")) return this.leave(id);
        joined = true;
        clearTimeout(timeout);
        this.deliver(this.room.apply(id, data));
      } catch {
        this.leave(id);
      }
    });
    server.send(JSON.stringify({ type: "welcome", id, ice: [{ urls: "stun:stun.cloudflare.com:3478" }] }));
    return new Response(null, { status: 101, webSocket: client });
  }

  leave(id) {
    const socket = this.sockets.get(id);
    if (!socket) return;
    this.sockets.delete(id);
    clearTimeout(socket.timeout);
    try { socket.server.close(1000); } catch { /* already disconnected */ }
    this.deliver(this.room.apply(id, '{"type":"leave"}'));
  }

  deliver(messages) {
    const closed = [];
    for (const [id, event] of JSON.parse(messages)) {
      const socket = this.sockets.get(id);
      if (!socket) continue;
      try {
        socket.server.send(JSON.stringify(event));
        if (event.type === "ended") closed.push(id);
      } catch {
        closed.push(id);
      }
    }
    for (const id of closed) this.leave(id);
  }
}
