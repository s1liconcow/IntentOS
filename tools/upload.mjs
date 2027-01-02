// Inspect dist/web with --manifest or compare it to production with --plan. Both options skip uploads.
// Publish the old index with both version folders, then the new index with both. Reuse the previous folder's hashes
// from live-manifest.json unchanged. A hash covers both bytes and path.
import { readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { extname } from "node:path";

const root = "dist/web";
const types = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".wasm": "application/wasm", ".txt": "text/plain", ".md": "text/markdown", ".toml": "text/plain",
  ".sql": "text/plain", ".webp": "image/webp", ".json": "application/json",
};

export function hashOf(path, bytes) {
  // Keep the first Chromium release's upload namespace across desk releases.
  // Pages can reuse unchanged chunks while each release still has its own URLs.
  const key = path.replace(/^\/v-[a-f0-9]{10}(?=\/vendor\/browser\/)/, "/v-c922c03871");
  return createHash("sha256").update(bytes).update(root + key).digest("hex").slice(0, 32);
}
export function assets() {
  return readdirSync(root, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => {
    const local = `${f.parentPath}/${f.name}`, path = local.slice(root.length), bytes = readFileSync(local);
    return { path, bytes, type: types[extname(path)] ?? "application/octet-stream", hash: hashOf(path, bytes) };
  });
}
export const item = (f) => ({ key: f.hash, value: f.bytes.toString("base64"), metadata: { contentType: f.type }, base64: true });
export const manifest = (files) => Object.fromEntries(files.map((f) => [f.path, f.hash]));

// The first deployment can add a version folder without changing any live URL. The second can change
// the entry points and retire older folders once the new files have been checked on the public origin.
export function plan(old, liveIndex, files) {
  const version = (html) => html.toString().match(/\b(v-[0-9a-f]{10})\/main\.js/)?.[1];
  const folder = (m, v) => Object.fromEntries(Object.entries(m).filter(([p]) => p.startsWith(`/${v}/`)));
  if (hashOf("/index.html", liveIndex) !== old["/index.html"]) throw new Error("Live index and saved manifest disagree");
  const prior = version(liveIndex), next = version(files.find((f) => f.path === "/index.html").bytes);
  const built = manifest(files);
  for (const [m, v] of [[old, prior], [built, next]]) {
    if (!v || !m[`/${v}/main.js`] || !m[`/${v}/style.css`]) throw new Error("Incomplete version folder");
  }
  return { prior, next, stage: { ...old, ...folder(built, next) }, final: { ...folder(old, prior), ...built } };
}

export async function upload(files, post) {
  const hashes = files.map((f) => f.hash);
  const missing = new Set(await post("check-missing", { hashes }));
  const todo = files.filter((f) => missing.has(f.hash)).sort((a, b) => b.bytes.length - a.bytes.length);
  // Hundreds of compressed browser chunks would otherwise form one oversized request.
  const batches = [];
  let size = 0;
  for (const file of todo) {
    if (!batches.length || size + file.bytes.length > 3_000_000) {
      batches.push([]);
      size = 0;
    }
    batches.at(-1).push(file);
    size += file.bytes.length;
  }
  async function send() {
    while (batches.length) await post("upload", batches.shift().map(item));
  }
  await Promise.all(Array.from({ length: 3 }, send));
  await post("upsert-hashes", { hashes });
}

if (import.meta.main) {
  const files = assets();
  if (process.argv[2] === "--plan") {
    const response = await fetch("https://intentos.challoner.dev/", { redirect: "error", cache: "no-store" });
    if (!response.ok) throw new Error(`Live index returned HTTP ${response.status}`);
    const liveIndex = Buffer.from(await response.arrayBuffer());
    const old = JSON.parse(readFileSync("tools/live-manifest.json", "utf8"));
    console.log(JSON.stringify(plan(old, liveIndex, files)));
  } else if (process.argv[2] === "--manifest") {
    console.log(JSON.stringify(manifest(files)));
  } else {
    if (process.argv.length > 2) throw new Error("Usage: node tools/upload.mjs [--manifest|--plan]");
    const jwt = process.env.JWT;
    if (!jwt) throw new Error("Expected the project's Pages upload JWT or --manifest.");
    await upload(files, async (what, body) => {
      const r = await fetch("https://api.cloudflare.com/client/v4/pages/assets/" + what, {
        method: "POST", headers: { authorization: `Bearer ${jwt}`, "content-type": "application/json" }, body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error(`${what} failed with HTTP ${r.status}`);
      const response = await r.json();
      if (response.success === false) throw new Error(`Pages refused ${what}`);
      return response.result;
    });
    console.log(JSON.stringify(manifest(files)));
  }
}
