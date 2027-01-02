// Small pieces every window uses.
import { AGENTS, PEOPLE } from "./seed.js";

export const $ = (id) => document.getElementById(id);
const flat = (children) => children.flat(3).filter((c) => c != null && c !== false && c !== "");
/** Builds an element. Text always goes in as text, never as markup. `data` and `aria` set attributes. */
export function el(tag, props = {}, ...children) {
  const { data, aria, style, ...rest } = props;
  const e = Object.assign(document.createElement(tag), rest);
  for (const [k, v] of Object.entries(data ?? {})) if (v != null) e.dataset[k] = v;
  for (const [k, v] of Object.entries(aria ?? {})) if (v != null) e.setAttribute(k === "role" ? k : `aria-${k}`, v);
  for (const [k, v] of Object.entries(style ?? {})) e.style.setProperty(k, v);
  e.append(...flat(children));
  return e;
}
const NS = "http://www.w3.org/2000/svg";
export function svg(tag, attrs = {}, ...children) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...flat(children));
  return e;
}

const PATHS = {
  search: "M10 3a7 7 0 1 0 0 14 7 7 0 1 0 0-14M15 15l6 6",
  git: "M6 3a3 3 0 1 0 0 6 3 3 0 1 0 0-6M6 15a3 3 0 1 0 0 6 3 3 0 1 0 0-6M18 3a3 3 0 1 0 0 6 3 3 0 1 0 0-6M6 9v6M18 9v1q0 3-6 3t-6 3",
  handshake: "M3 8l4-2 5 3 5-3 4 2v7l-3 1-5 4-3-2-4-3-3-1zM12 9l-3 3 2 2 3-2 4 4",
  people: "M9 11a3 3 0 100-6 3 3 0 000 6zM3 20c0-4 2.500-6 6-6s6 2 6 6M16 5.500a3 3 0 010 5.500M18 14.500c2 .8 3 2.700 3 5.500",
  nodes: "M12 7a2.500 2.500 0 100-5 2.500 2.500 0 000 5zM5 21a2.500 2.500 0 100-5 2.500 2.500 0 000 5zM19 21a2.500 2.500 0 100-5 2.500 2.500 0 000 5zM12 7v5M5 16v-1c0-2 1-3 3-3h8c2 0 3 1 3 3v1",
  siren: "M6 17v-5a6 6 0 0112 0v5M4 20h16v-3H4zM12 2v2M4 6l1.500 1.500M20 6l-1.500 1.500",
  scroll: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6",
  door: "M6 21V3h12v18M3 21h18M14.500 12v1",
  box: "M3 7.500L12 3l9 4.500v9L12 21l-9-4.500zM3 7.500l9 4.500 9-4.500M12 12v9",
  receipt: "M5 3h14v18l-2.300-1.500L14.300 21 12 19.500 9.700 21l-2.400-1.500L5 21zM9 8h6M9 12h6M9 16h3",
  chart: "M4 20V4M4 20h16M8 16v-4M12 16V8M16 16v-6",
  store: "M4 9l1.500-5h13L20 9M4 9v11h16V9M4 9c0 3 4 3 4 0 0 3 4 3 4 0 0 3 4 3 4 0 0 3 4 3 4 0M10 20v-5h4v5",
  engine: "M4 5h16v6H4zM4 13h16v6H4zM8 8h.01M8 16h.01M12 8h5M12 16h5",
  chat: "M4 5h16v11H11l-5 4v-4H4z",
  key: "M8 15a4 4 0 110-8 4 4 0 010 8zM12 11h9M17 11v3M20 11v2",
  lock: "M6 11h12v9H6zM9 11V8a3 3 0 016 0v3",
  rules: "M5 6a2 2 0 100-4 2 2 0 000 4zM5 14a2 2 0 100-4 2 2 0 000 4zM5 22a2 2 0 100-4 2 2 0 000 4zM19 10a2 2 0 100-4 2 2 0 000 4zM19 18a2 2 0 100-4 2 2 0 000 4zM7 4l10 4M7 12l10-4M7 12l10 4M7 20l10-4",
  doc: "M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6", slides: "M3 5h18v11H3zM12 16v4M8 20h8M8 9h6M8 12h4", sheet: "M4 4h16v16H4zM4 9h16M4 14.500h16M10 4v16", dashboard: "M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z",
  person: "M12 11a4 4 0 100-8 4 4 0 000 8zM4.500 21c0-4.500 3-7.500 7.500-7.500s7.500 3 7.500 7.500z", spark: "M12 3l2.200 6.800L21 12l-6.800 2.200L12 21l-2.200-6.800L3 12l6.800-2.200z", shield: "M12 3l8 3v6c0 4.500-3.200 7.800-8 9-4.800-1.200-8-4.500-8-9V6zM8.500 12l2.500 2.500 4.500-5",
  hash: "M9 4L7 20M17 4l-2 16M4 9h16M3.500 15h16", plus: "M12 5v14M5 12h14", grow: "M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7", shrink: "M20 10h-6V4M14 10l6-6M4 14h6v6M10 14l-6 6", close: "M6 6l12 12M18 6L6 18", back: "M15 5l-7 7 7 7", reply: "M9 7L4 12l5 5M4 12h10a6 6 0 016 6v1",
  yes: "M5 12.500l4.500 4.500L19 7.500", none: "M6 12h12", pen: "M4 20l1-4L16 5l3 3L8 19zM14 7l3 3",
  view: "M3 20h18M5 20V9l4-2v13M11 20V4l4 2v14M17 20v-9h2v9",
};
export const icon = (name, size = 20) => svg("svg", { viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor", "stroke-width": 1.6, "stroke-linejoin": "round", "stroke-linecap": "round", "aria-hidden": "true" }, svg("path", { d: PATHS[name] ?? PATHS.box }));

export const money = (minor) => (minor / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: minor % 100 ? 2 : 0 });
/** What the platform counts, and how to say it. Budgets are kept in the smallest unit: cents, tokens, MB-hours, core-seconds and MB. */
const round = (n) => n.toLocaleString("en-US", { maximumFractionDigits: n < 10 ? 1 : 0 });
const tokens = (n) => (n >= 1e9 ? `${round(n / 1e9)}B` : n >= 1e6 ? `${round(n / 1e6)}M` : n >= 1e3 ? `${round(n / 1e3)}K` : `${n}`);
export const RESOURCES = {
  dollars: { name: "Dollars", unit: 100, of: "dollars", say: (n) => money(n >= 1e5 ? Math.round(n / 100) * 100 : n) },
  tokens: { name: "Tokens", unit: 1e6, of: "million tokens", say: (n) => `${tokens(n)} tokens` },
  memory: { name: "Memory", unit: 1024, of: "GB-hours", say: (n) => `${round(n / 1024)} GB-hours` },
  compute: { name: "Compute", unit: 3600, of: "processor hours", say: (n) => (n < 360 ? `${n} processor seconds` : `${round(n / 3600)} processor hours`) },
  storage: { name: "Storage", unit: 1024, of: "GB", say: (n) => `${round(n / 1024)} GB` },
};
export const amount = (resource, n) => RESOURCES[resource].say(n);
/** "4,800.00" to 480000, or null. */
export function cents(typed) {
  const t = String(typed).replace(/[$,\s]/g, "");
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(t)) return null;
  const [whole, part = ""] = t.split(".");
  return Number(whole) * 100 + Number(part.padEnd(2, "0"));
}
/** Dates without a time are the reader's own day, not midnight in London. */
export const onDay = (s) => new Date(`${s}T12:00:00`);
export const shortDay = (s) => onDay(s).toLocaleDateString("en-US", { month: "short", day: "numeric" });
export const clock = (micros) => new Date(micros / 1000).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

const known = new Map([...PEOPLE, ...AGENTS].map((p) => [p.id, p]));
export const whois = (id) => known.get(id);
export const nameOf = (id) => known.get(id)?.name ?? (id === "service_setup" ? "Setup" : id === "policy" ? "a rule" : id);
export const isAgent = (id) => id?.startsWith("agent_");
export function face(id, size = "") {
  const name = nameOf(id);
  if (id === "policy") return el("span", { className: `face rule ${size}`, aria: { hidden: "true" } }, icon("shield", size === "tiny" ? 13 : 20));
  const letters = isAgent(id) ? name.replace(/^(..).*?(\d*)$/, (_, a, n) => n || a) : name.split(" ").map((w) => w[0]).join("");
  let n = 0;
  for (const c of id) n = (n * 31 + c.charCodeAt(0)) % 360;
  return el("span", { className: `face ${isAgent(id) ? "agent" : ""} ${size}`, style: { "--h": n }, aria: { hidden: "true" } }, letters);
}

/** Replaces what's in `box` only when `key` changes, and puts the focus back where it was. */
export function draw(box, key, make) {
  const now = JSON.stringify(key);
  if (box._key === now) return;
  box._key = now;
  const at = box.contains(document.activeElement) && document.activeElement.dataset.key, top = box.scrollTop;
  box.replaceChildren(...flat([make()]));
  box.scrollTop = top;
  if (at) box.querySelector(`[data-key="${CSS.escape(at)}"]`)?.focus();
}
