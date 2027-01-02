// Static hosts need no Range support. The browser fetches only the portions of each
// disk it touches. Zero chunks in the 4 GiB sparse data disk need no download.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { gzipSync, gunzipSync } from "node:zlib";
import { decodeKwsparse } from "../dist/npm/node_modules/unkernel/dist/node.mjs";

// Keep each base64 asset below the Pages connector's 4 MiB request limit.
const root = "dist/browser", dir = root + "/chunks-2m", chunkSize = 2 * 1024 * 1024;
await mkdir(dir, { recursive: true });
const base = await readFile(root + "/debian.erofs");
const data = decodeKwsparse(gunzipSync(await readFile(root + "/chromium.gz")));
const chunks = [];
for (let i = 0; i < base.length; i += chunkSize) {
  await writeFile(`${dir}/base-${i / chunkSize}.bin`, base.subarray(i, i + chunkSize));
}
for (let i = 0; i < data.indices.length;) {
  const n = Math.floor(data.indices[i] * data.blockSize / chunkSize);
  const bytes = Buffer.alloc(chunkSize);
  while (i < data.indices.length && data.indices[i] * data.blockSize < (n + 1) * chunkSize) {
    bytes.set(data.block(i), data.indices[i] * data.blockSize % chunkSize);
    i++;
  }
  await writeFile(`${dir}/data-${n}.bin`, gzipSync(bytes));
  chunks.push(n);
}
await writeFile(dir + "/index.json", JSON.stringify({ chunkSize, base: base.length, data: data.size, chunks }));
