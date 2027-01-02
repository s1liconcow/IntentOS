// Desktop bridge. The Rust client handles the meeting, UI and WebRTC.
import { el, icon, nameOf } from "./ui.js";
import { DESK, P, run } from "./platform.js";

const validRoom = /^call_[a-f0-9]{32}$/;
export const guestRoom = validRoom.test(location.hash.slice(1)) ? location.hash.slice(1) : null;
const link = (room) => new URL(`#${room}`, location.href).href;
const action = (name, glyph, onclick, className = "") =>
  el("button", { type: "button", onclick, className }, icon(glyph, 18), el("span", {}, name));

export function invite(room) {
  const url = link(room);
  const copy = action("Copy link", "copy", async () => {
    try {
      await navigator.clipboard.writeText(url);
      copy.lastChild.textContent = "Copied";
      setTimeout(() => { copy.lastChild.textContent = "Copy link"; }, 1800);
    } catch {
      const input = el("input", { value: url, readOnly: true, aria: { label: "Call link" } });
      copy.replaceWith(input);
      input.select();
    }
  });
  return copy;
}
export function joinButton(room, title) {
  return action("Join call", "video", () => joinCall(room, null, title), "primary");
}

let moduleReady;
export async function joinCall(room, channel, title) {
  const active = document.querySelector("dialog.call");
  if (active) {
    if (active.hasAttribute("data-mini")) active.querySelector("[data-act=restore]").click();
    return;
  }
  const dialog = el("dialog", { className: "call", aria: { label: "Group video call" } });
  const prompt = el("p", { className: "gvc-loading", aria: { role: "status" } }, "Opening the meeting…");
  dialog.append(prompt);
  document.body.append(dialog);
  dialog.showModal();
  let call;
  dialog.onclose = () => {
    // Switching between modal and compact view reopens the dialog immediately.
    if (dialog.open || !dialog.isConnected) return;
    call?.free();
    dialog.remove();
    if (guestRoom) document.body.append(el("section", { className: "left-call" },
      el("h2", {}, dialog.dataset.result || "Call closed"), action("Rejoin", "video", () => location.reload(), "primary")));
    else if (dialog.dataset.result && dialog.dataset.result !== "You left the call") {
      const status = el("p", { className: "gvc-status", aria: { role: "status" } }, dialog.dataset.result);
      document.body.append(status);
      setTimeout(() => status.remove(), 6000);
    }
  };
  try {
    if (!isSecureContext || !window.RTCPeerConnection) throw new Error("Group calls need WebRTC on HTTPS or localhost.");
    const { Call } = await (moduleReady ??= import("./meeting.js").then(async (m) => { await m.default(); return m; }));
    if (!dialog.open) return;
    const description = room ? "Camera and microphone start off." :
      `A call invitation will appear in ${channel.kind === "assistant" ? "your assistant chat" : channel.name || "this conversation"}.`;
    const launch = async () => {
      if (!room) {
        const r = await run(DESK, "desk.start_call", { channel: channel.id }, { what: "Start group video call", place: "chat" });
        if (!r.ok) throw r.receipt.why;
        room = `call_${r.id.slice(4)}`;
      }
      return link(room);
    };
    const worker = new URL("./call-worker.js", import.meta.url).href;
    call = new Call(dialog, guestRoom ? "" : nameOf(P.person), title || "Group video call", description, !!room, launch, worker);
    if (guestRoom) dialog.querySelector("#gvc-name").focus();
  } catch (e) {
    moduleReady = null;
    prompt.textContent = e.message || "Could not load the meeting.";
    dialog.append(action("Close", "close", () => dialog.close()));
  }
}
