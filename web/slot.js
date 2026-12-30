// Reads the log straight from object storage, using none of the nodes' code, and checks it.

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const bytes = (s) => Uint8Array.from(s.match(/../g), (h) => parseInt(h, 16));

export async function readSlot(object, unzstd) {
  const lines = new TextDecoder().decode(unzstd(object.body)).trimEnd().split("\n");
  const hash = lines.pop();
  const hashed = lines.filter((_, i) => i === 0 || i % 2 === 1).map((l) => l + "\n").join("");
  const problems = [];
  if (hex(await crypto.subtle.digest("SHA-256", enc.encode(hashed))) !== hash) problems.push("the slot's hash doesn't match");
  const events = [];
  for (let i = 1; i < lines.length; i += 2) {
    const envelope = JSON.parse(lines[i]), sealed = JSON.parse(lines[i + 1]);
    if (sealed) {
      const key = await crypto.subtle.importKey("raw", bytes(sealed.salt), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      const text = lines[i + 1].slice(lines[i + 1].indexOf('"payload":') + 10, -1);
      if (hex(await crypto.subtle.sign("HMAC", key, enc.encode(text))) !== envelope.mac) problems.push(`event ${envelope.ordinal}'s payload doesn't match its HMAC`);
    }
    events.push({ envelope, payload: sealed?.payload ?? null });
  }
  return { header: JSON.parse(lines[0]), events, hash, problems };
}

/** Checks that decoded slots, in order, form one unbroken chain. */
export function checkChain(slots) {
  const problems = slots.flatMap((s) => s.problems);
  let prev = "0".repeat(64), epoch = 0, ordinal = 1;
  slots.forEach((s, i) => {
    const h = s.header;
    if (h.slot !== i + 1) problems.push(`slot ${i + 1} is missing`);
    if (h.prev !== prev) problems.push(`slot ${h.slot} doesn't follow the one before it`);
    if (h.epoch < epoch) problems.push(`slot ${h.slot} is from an older owner`);
    if (h.first_ordinal !== ordinal) problems.push(`slot ${h.slot} skips an event`);
    [prev, epoch, ordinal] = [s.hash, h.epoch, ordinal + h.count];
  });
  return problems;
}
