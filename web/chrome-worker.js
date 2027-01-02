// A separate unkernel machine. Terminating this worker discards the profile and every disk write.
import * as sdk from "./vendor/unkernel/web.mjs";
import { browserNetwork, launch, managedPolicy, provision } from "./chromium.js";

const status = (text) => postMessage({ status: text });
const fail = (error) => postMessage({ error: error.message || String(error) });
async function asset(path) {
  const r = await fetch(new URL("./vendor/browser/" + path, import.meta.url));
  if (!r.ok) throw Error("The browser disk is unavailable. Check the IntentOS build.");
  return r;
}

function disk(index, name) {
  const { chunkSize, chunks } = index;
  const cache = new Map();
  async function load(n) {
    if (name === "data" && !chunks.includes(n)) return new Uint8Array(chunkSize);
    const response = await asset(`${name}-${n}.bin`);
    const stream = name === "data" ? response.body.pipeThrough(new DecompressionStream("gzip")) : response.body;
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return new sdk.CowDisk({ size: index[name], async read(offset, length) {
    const bytes = new Uint8Array(length);
    for (let i = 0; i < length;) {
      const n = Math.floor((offset + i) / chunkSize), pos = (offset + i) % chunkSize;
      if (!cache.has(n)) cache.set(n, load(n));
      const chunk = await cache.get(n);
      const count = Math.min(chunkSize - pos, length - i);
      if (chunk.length < pos + count) throw Error("Incomplete browser disk");
      bytes.set(chunk.subarray(pos, pos + count), i);
      i += count;
    }
    return bytes;
  } });
}

async function boot({ kernel, policy, company, size, index }) {
  status("Loading the Debian browser disk…");
  const { net, sites } = browserNetwork(sdk, policy, index, () => postMessage({ ready: true }));
  const vm = await sdk.createKernel({ kernel, memoryMiB: 1536, distro: disk(index, "base"), disks: [disk(index, "data")], net });
  vm.exited.then((result) => fail(result.reason || "The browser guest stopped."));
  status("Applying managed policy…");
  await provision(vm, managedPolicy(sites, company, index.wispCA));
  status("Starting Chromium…");
  let last = "";
  const proc = await launch(vm, size, (text) => { last = (last + text).slice(-500); });
  proc.ended.then(({ code }) => fail(code === 0 ? "Chromium closed." : "Chromium stopped. " + last));
  // TigerVNC listens only inside this guest. Bridge its loopback socket directly to noVNC.
  for (let i = 0; ; i++) {
    try {
      const socket = await vm.connect(5901);
      const writer = socket.writable.getWriter();
      onmessage = ({ data }) => writer.write(data).catch(fail);
      postMessage({ connected: true });
      for await (const chunk of socket.readable) postMessage(chunk);
      return fail("The browser display closed.");
    } catch (e) {
      if ((e.guestCode !== "ECONNREFUSED" && e.code !== "ECONNREFUSED") || i >= 100) throw e;
      await new Promise((ok) => setTimeout(ok, 250));
    }
  }
}
onmessage = ({ data }) => boot(data).catch(fail);
