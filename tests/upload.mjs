// Offline release rehearsal. No Pages account or built site needed.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { splitAssets } from "../tools/split-assets.mjs";
import { hashOf, manifest, plan, upload } from "../tools/upload.mjs";

function site(version) {
  return [
    ["/index.html", `<script src="./${version}/main.js"></script>`],
    [`/${version}/style.css`, "body{}"],
    [`/${version}/main.js`, "console.log(1)"],
    ["/about/index.html", version],
  ].map(([path, text]) => ({ path, bytes: Buffer.from(text), hash: hashOf(path, text), type: "text/plain" }));
}
const a = site("v-1111111111"), b = site("v-2222222222");
const old = { "/v-0000000000/main.js": "obsolete", ...manifest(a) };
const { prior, next, stage, final } = plan(old, a[0].bytes, b);
assert.equal(prior, "v-1111111111");
assert.equal(next, "v-2222222222");
assert.deepEqual(stage, { ...old, ...manifest(b.slice(1, 3)) });
assert.deepEqual(final, { ...manifest(a.slice(1, 3)), ...manifest(b) });
assert.throws(() => plan(old, b[0].bytes, b), /disagree/);
assert.throws(() => plan(old, a[0].bytes, b.slice(0, 2)), /Incomplete/);

const browserChunk = (v, data = "chunk") => hashOf(`/${v}/vendor/browser/base-0.bin`, data);
assert.equal(browserChunk(next), browserChunk(prior));
assert.notEqual(browserChunk(next), browserChunk(prior, "updated"));
assert.notEqual(hashOf(`/${next}/main.js`, "app"), hashOf(`/${prior}/main.js`, "app"));

const posts = [];
await upload(b, async (what, body) => {
  posts.push(what);
  if (what === "check-missing") return [b[2].hash];
  if (what === "upload") {
    assert.equal(body.length, 1);
    assert.equal(body[0].key, b[2].hash);
    assert.deepEqual(Buffer.from(body[0].value, "base64"), b[2].bytes);
    assert.equal(body[0].metadata.contentType, b[2].type);
  }
  if (what === "upsert-hashes") assert.deepEqual(body.hashes, b.map((f) => f.hash));
});
assert.deepEqual(posts, ["check-missing", "upload", "upsert-hashes"]);
console.log("ok    Pages manifests and missing asset upload");

const dir = mkdtempSync(join(tmpdir(),"pages-parts-"));
try {
  const bytes = Buffer.from("an ordered binary stream");
  writeFileSync(join(dir,"runtime.wasm"), bytes);
  writeFileSync(join(dir,"small.bin"), "abc");
  splitAssets(dir, 3);
  const parts = JSON.parse(readFileSync(join(dir,"asset-parts.json")));
  assert.deepEqual(Object.keys(parts),["./runtime.wasm"]);
  const chunks = parts["./runtime.wasm"].map(name=>readFileSync(join(dir,name)));
  assert.ok(chunks.every(b=>b.length<=3));
  assert.deepEqual(Buffer.concat(chunks),bytes);
  assert.equal(readFileSync(join(dir,"small.bin"),"utf8"),"abc");
} finally { rmSync(dir,{recursive:true}); }
console.log("ok    Ordered runtime asset parts");
