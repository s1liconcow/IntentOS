// Build the browser in an isolated ARM64 guest. Nothing is installed on the host.
import { readFile, mkdir, copyFile, rename } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { bundledBoot, CowDisk, createKernel, fetchDistro, fetchRoutes, readKwsparse, SparseBase } from "../dist/npm/node_modules/unkernel/dist/node.mjs";

const out = "dist/browser";
await mkdir(out, { recursive: true });
const distro = await fetchDistro("debian", { cacheDir: "dist/distro" });
const kernel = await WebAssembly.compile(await readFile("dist/npm/node_modules/unkernel/dist/unkernel.wasm"));
const disk = new CowDisk(SparseBase.fromKwsparse(await readKwsparse(bundledBoot(kernel).datadisk)));
const net = fetchRoutes(undefined, { "deb.debian.org": "https://deb.debian.org" });
const vm = await createKernel({ kernel, distro, memoryMiB: 2048, disks: [disk], net, log: console.log });
try {
  const install = await vm.spawn("sh", ["-ec", `
    mountpoint -q /data
    export DEBIAN_FRONTEND=noninteractive
    apt-get update --error-on=any
    apt-get install -y --no-install-recommends chromium chromium-sandbox tigervnc-standalone-server fonts-dejavu-core
    chromium --version
    command -v Xtigervnc
    apt-get clean
    sync
    fstrim /data || true
    sync
  `], { pty: false, user: "root" });
  const output = async (stream) => { for await (const bytes of stream) process.stdout.write(bytes); };
  const [status] = await Promise.all([install.ended, output(install.stdout), output(install.stderr)]);
  if (status.code !== 0) throw Error("Guest installation failed");
} finally {
  await vm.stop();
  net.close();
}
const { parts, blocks } = await disk.exportParts();
console.log("Compressing", blocks, "blocks");
await pipeline(new Blob(parts).stream(), createGzip(), createWriteStream(out + "/chromium.tmp"));
await copyFile(distro, out + "/debian.erofs");
await rename(out + "/chromium.tmp", out + "/chromium.gz");
