// Windows, in rooms. Each room has its own, and going to another leaves them where they are. New ones tile; drag one and it floats. On a phone each fills the screen.
import { $, el, icon } from "./ui.js";

const GAP = 18, MIN = 340;
export const windows = new Map();
let top = 10, onWindows = () => {};
export const whenWindowsChange = (f) => { onWindows = f; };
/** Which floor the person is on. */
export const room = { at: "exec" };
let onEnter = () => {};
export const whenEntering = (f) => { onEnter = f; };
export const here = () => [...windows.values()].filter((w) => w.space === room.at);
export const shown = (id) => { const w = windows.get(id); return w && !w.min && w.space === room.at ? w : null; };
export function enter(space) {
  if (space === room.at) return;
  room.at = space;
  layout();
  for (const w of here()) if (!w.min) w.update?.();
  onEnter(space);
}
const small = () => innerWidth < 820;
const floor = () => $("floor").getBoundingClientRect();

/** Opens a window, or brings it to the front. `make(win)` returns { body, update }. One with a `space` of its own
 *  takes the person there, and any other comes to them. */
export function openWindow(id, { title, glyph, accent, wide, space }, make) {
  let w = windows.get(id);
  if (space) enter(space);
  if (!w) {
    w = { id, title, glyph, accent, wide, z: 0, used: 0, min: false, floating: null, big: false, space: room.at };
    const act = (name, sign, run) => el("button", { type: "button", className: "wbtn", title: name, aria: { label: `${name} ${title}` }, onclick: run }, sign);
    w.heading = el("h2", {}, title);
    w.tools = el("div", { className: "tools" });
    const bar = el("header", { className: "bar" }, el("span", { className: "glyph" }, icon(glyph, 18)), w.heading, w.tools,
      act("Minimize", "–", () => minimize(id)), act("Expand", "▢", () => { w.big = !w.big; focusWindow(id); layout(); }), act("Close", "✕", () => closeWindow(id)));
    w.foot = el("footer", { className: "receipt" });
    w.node = el("section", { className: "window", style: { "--app": accent }, aria: { label: title } }, bar);
    windows.set(id, w);
    Object.assign(w, make(w));
    w.node.append(w.body, w.foot);
    w.node.addEventListener("pointerdown", () => focusWindow(id), true);
    bar.addEventListener("dblclick", (e) => { if (!e.target.closest("button")) { w.big = !w.big; w.floating = null; layout(); } });
    drag(w, bar);
    $("floor").append(w.node);
  }
  w.min = false;
  w.space = room.at;
  focusWindow(id);
  layout();
  w.update?.();
  return w;
}
export function retitle(w, title) {
  if (w.title === title) return;
  w.title = title;
  w.heading.textContent = title;
  w.node.setAttribute("aria-label", title);
}
export function closeWindow(id) {
  windows.get(id)?.dispose?.();
  windows.get(id)?.node.remove();
  windows.delete(id);
  layout();
}
export function minimize(id) {
  const w = windows.get(id);
  if (w) w.min = true;
  layout();
}
export function showView() {
  const any = here().some((w) => !w.min);
  if (any) for (const w of here()) { w.back = !w.min; w.min = true; }
  else for (const w of here()) w.min = !w.back;
  layout();
}
export function focusWindow(id) {
  const w = windows.get(id);
  if (!w) return;
  w.used = w.z = ++top;
  for (const o of windows.values()) o.node.classList.toggle("front", o === w);
  w.node.style.zIndex = w.z;
  onWindows();
}

/** Tiles every window that isn't floating: the newest keeps the big half, and only three fit at once. */
export function layout() {
  const f = floor(), all = here(), phone = small();
  const tiles = all.filter((w) => !w.min && !w.floating && !w.big).sort((a, b) => b.used - a.used);
  const most = phone ? 1 : f.width < 900 ? 2 : 3;
  for (const w of tiles.splice(most)) w.min = true;
  // Windows keep their places from one layout to the next.
  tiles.sort((a, b) => (b.wide ?? 0) - (a.wide ?? 0) || all.indexOf(a) - all.indexOf(b));
  const W = f.width - GAP * 2, H = f.height - GAP * 1.4, put = (w, x, y, ww, h) => Object.assign(w.node.style, { left: `${x}px`, top: `${y}px`, width: `${ww}px`, height: `${h}px` });
  if (phone) for (const w of all) put(w, 0, 0, f.width, f.height);
  else {
    const [a, b, c] = tiles;
    if (tiles.length === 1) put(a, GAP, GAP, Math.min(W, 860), Math.min(H, 700));
    else if (tiles.length) {
      const left = Math.round(W * (a.wide ? 0.56 : 0.5)), rest = W - left - GAP, half = (H - GAP) / 2;
      put(a, GAP, GAP, left, H);
      put(b, GAP * 2 + left, GAP, rest, c ? half : H);
      if (c) put(c, GAP * 2 + left, GAP * 2 + half, rest, half);
    }
    for (const w of all) {
      if (w.big) put(w, GAP, GAP, W, H);
      else if (w.floating) {
        const p = w.floating;
        p.w = Math.min(p.w, W); p.h = Math.min(p.h, H);
        p.x = Math.max(60 - p.w, Math.min(p.x, f.width - 60)); p.y = Math.max(0, Math.min(p.y, f.height - 44));
        put(w, p.x, p.y, p.w, p.h);
      }
    }
  }
  for (const w of windows.values()) {
    const away = w.min || w.space !== room.at;
    w.node.classList.toggle("hidden", away);
    w.node.classList.toggle("floating", !!w.floating && !w.big && !phone);
    w.node.inert = away;
  }
  onWindows();
}

function drag(w, bar) {
  bar.addEventListener("pointerdown", (e) => {
    if (e.button || small() || e.target.closest("button, input, select, a")) return;
    const f = floor(), r = w.node.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    let moved = false;
    const move = (m) => {
      if (!moved && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 6) return;
      if (!moved) {
        moved = true;
        w.big = false;
        w.floating = { x: 0, y: 0, w: Math.max(MIN, Math.min(r.width, 760)), h: Math.max(260, r.height) };
        w.node.classList.add("moving");
      }
      w.floating.x = m.clientX - f.left - Math.min(dx, w.floating.w - 60);
      w.floating.y = m.clientY - f.top - dy;
      layout();
    };
    const done = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", done);
      removeEventListener("pointercancel", done);
      w.node.classList.remove("moving");
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", done);
    addEventListener("pointercancel", done);
  });
  const grip = el("span", { className: "grip", aria: { hidden: "true" } });
  grip.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const r = w.node.getBoundingClientRect(), f = floor();
    w.big = false;
    w.floating = { x: r.left - f.left, y: r.top - f.top, w: r.width, h: r.height };
    const move = (m) => { w.floating.w = Math.max(MIN, m.clientX - r.left); w.floating.h = Math.max(240, m.clientY - r.top); layout(); };
    const done = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", done); };
    addEventListener("pointermove", move);
    addEventListener("pointerup", done);
  });
  w.node.append(grip);
}
/** Puts everything away except one window. */
export function solo(id) {
  for (const w of here()) { w.min = w.id !== id; if (!w.min) { w.floating = null; w.big = false; } }
  layout();
}
/** Puts every floating window back in the grid. */
export function tidy() {
  for (const w of here()) { w.floating = null; w.big = false; }
  layout();
}
// The floor also changes size when the chat drawer opens.
new ResizeObserver(layout).observe($("floor"));
