// Just enough HTTP/1.1 to put `ObjectStore.handle` behind a TCP connection from a node.

const enc = new TextEncoder(), dec = new TextDecoder("latin1");

/** `out` has write(bytes) and drop(). Returns the function to call with each chunk that arrives. */
export function serveS3(bucket, handle, out) {
  let buf = new Uint8Array(0), busy = false, dead = false;

  async function pump() {
    if (busy) return;
    busy = true;
    while (!dead) {
      const text = dec.decode(buf.subarray(0, 16384));
      const end = text.indexOf("\r\n\r\n");
      if (end < 0) break;
      const [first, ...lines] = text.slice(0, end).split("\r\n");
      const [method, target] = first.split(" ");
      const headers = Object.fromEntries(lines.map((l) => [l.slice(0, l.indexOf(":")).toLowerCase(), l.slice(l.indexOf(":") + 1).trim()]));
      const size = Number(headers["content-length"] ?? 0), start = end + 4;
      if (buf.length < start + size) break;
      const body = buf.slice(start, start + size);
      buf = buf.slice(start + size);
      const path = decodeURIComponent(target.split("?")[0]);
      const key = path.startsWith(`/${bucket}/`) ? path.slice(bucket.length + 2) : null;
      const answer = key === null
        ? { status: 404, headers: {}, body: "" }
        : await Promise.resolve(handle({ method, key, headers, body })).catch(() => null);
      if (dead) return;
      if (!answer) {
        dead = true;
        return out.drop();
      }
      const payload = typeof answer.body === "string" ? enc.encode(answer.body) : answer.body;
      const head = Object.entries({ ...answer.headers, "content-length": payload.length }).map(([k, v]) => `${k}: ${v}\r\n`).join("");
      out.write(enc.encode(`HTTP/1.1 ${answer.status} -\r\n${head}\r\n`));
      if (payload.length) out.write(payload);
    }
    busy = false;
  }

  return (chunk) => {
    const next = new Uint8Array(buf.length + chunk.length);
    next.set(buf);
    next.set(chunk, buf.length);
    buf = next;
    pump();
  };
}
