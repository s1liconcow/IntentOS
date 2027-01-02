// A v2 Git bundle with an ordinary, non-delta PACK. Portable even when
// IntentOS has no network. `git clone project.bundle` preserves object IDs.
const encode = (s) => new TextEncoder().encode(s);
function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
const hash = async (bytes) => new Uint8Array(await crypto.subtle.digest("SHA-1", bytes));
const hex = (bytes) => Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");
async function packObject(type, bytes) {
  let n = bytes.length, b = (type << 4) | (n & 15);
  const header = [];
  n >>>= 4;
  while (n) {
    header.push(b | 128);
    b = n & 127;
    n >>>= 7;
  }
  header.push(b);
  const zipped = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
  return concat(new Uint8Array(header), new Uint8Array(await new Response(zipped).arrayBuffer()));
}

export async function bundle(commits) {
  const refs = new Map(), objects = new Map();
  async function add(kind, type, data) {
    const id = await hash(concat(encode(`${kind} ${data.length}\0`), data));
    if (!objects.has(hex(id))) objects.set(hex(id), await packObject(type, data));
    return id;
  }
  // desk.forge returns newest first.
  for (const c of commits) {
    const input = await add("blob", 3, encode(c.base));
    const source = await add("blob", 3, encode(c.source));
    const tree = await add("tree", 2, concat(encode("100644 app.json\0"), input, encode("100644 build.rhai\0"), source));
    const parent = c.parent ? `parent ${c.parent}\n` : "";
    const stamp = `${c.author} <${c.author}@intentos.invalid> ${c.created} +0000`;
    const oid = await add("commit", 1, encode(`tree ${hex(tree)}\n${parent}author ${stamp}\ncommitter ${stamp}\n\n${c.message}\n`));
    if (hex(oid) !== c.oid) throw new Error("Commit data does not match its Git ID");
    if (!refs.has(c.branch)) refs.set(c.branch, c.oid);
    if (c.merged_by && !refs.has("main")) refs.set("main", c.oid);
  }
  const count = new Uint8Array(4);
  new DataView(count.buffer).setUint32(0, objects.size);
  const pack = concat(encode("PACK\0\0\0\u0002"), count, ...objects.values());
  const head = refs.get("main") ?? commits[0].oid;
  const branches = [...refs].map(([name, id]) => `${id} refs/heads/${name}\n`).join("");
  return new Blob([`# v2 git bundle\n${head} HEAD\n${branches}\n`, pack, await hash(pack)]);
}
