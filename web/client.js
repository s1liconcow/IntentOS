// The client: signs every request with a session key the page can't read (spec section 5.1),
// and tries nodes until the cell's owner answers.

const enc = new TextEncoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
export const newId = () => crypto.randomUUID().replaceAll("-", "");
const EC = { name: "ECDSA", namedCurve: "P-256" };

/** A key pair whose private half can't be exported, and the session the node should know it by. */
export async function newSession(person, place = person.startsWith("agent_") ? "datacenter" : "office") {
  const keys = await crypto.subtle.generateKey(EC, false, ["sign", "verify"]);
  const publicKey = hex(await crypto.subtle.exportKey("raw", keys.publicKey));
  return { person, place, session: `ses_${newId()}`, public_key: publicKey, key: keys.privateKey };
}

export async function sign(who, method, path, body, commandId) {
  const headers = {};
  let base = `"@method": ${method}\n"@path": ${path}\n`, covered = `("@method" "@path")`;
  if (commandId) {
    const digest = `sha-256=:${b64(await crypto.subtle.digest("SHA-256", enc.encode(body)))}:`;
    base += `"content-digest": ${digest}\n"stack-command-id": ${commandId}\n`;
    covered = `("@method" "@path" "content-digest" "stack-command-id")`;
    headers["stack-command-id"] = commandId;
    headers["content-digest"] = digest;
  }
  const params = `${covered};created=${Math.floor(Date.now() / 1000)};keyid="${who.session}"`;
  base += `"@signature-params": ${params}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, who.key, enc.encode(base));
  headers["signature-input"] = `sig=${params}`;
  headers["signature"] = `sig=:${b64(sig)}:`;
  return headers;
}

/** Answers that mean "somewhere else, or later", not "no". */
const RETRY = new Set(["not_owner", "starting", "stale", "unknown", "behind", "unreachable", "slow_down"]);

export class Client {
  /** `nodes()` lists the nodes to try, best first. Each has request(method, path, headers, body). */
  constructor(nodes) { this.nodes = nodes; }

  async #once(node, who, method, path, body, id, extra) {
    try {
      const headers = { ...(await sign(who, method, path, body, id)), ...extra };
      const { status, json } = await node.request(method, path, headers, body);
      return status === 200 ? { ok: true, node, ...json } : { ok: false, node, ...json };
    } catch (e) {
      return { ok: false, node, code: "unreachable", message: String(e.message ?? e) };
    }
  }

  /** Sends a command until it's accepted or refused. The ID stays the same, so it can only happen once. */
  async command(who, cell, name, body, { id = `cmd_${newId()}`, waiting = () => {}, patience = 120_000 } = {}) {
    const until = Date.now() + patience, text = JSON.stringify({ name, body });
    let last = { ok: false, code: "unreachable", message: "no node is running" };
    for (let tries = 1; Date.now() < until; tries++) {
      for (const node of this.nodes(cell)) {
        last = await this.#once(node, who, "POST", `/v1/cells/${cell}/commands`, text, id);
        if (last.ok || !RETRY.has(last.code)) return { ...last, id, tries };
      }
      waiting(last);
      await new Promise((r) => setTimeout(r, 700));
    }
    return { ...last, id };
  }

  /** Asks what would happen if this command were sent. Nothing changes. */
  async check(who, cell, name, body) {
    const text = JSON.stringify({ name, body });
    let last = { ok: false, code: "unreachable", message: "no node is running" };
    for (const node of this.nodes(cell)) {
      last = await this.#once(node, who, "POST", `/v1/cells/${cell}/check`, text, `cmd_${newId()}`);
      if (last.ok || !RETRY.has(last.code)) return last;
    }
    return last;
  }

  history(who, cell, object, opts) { return this.#get(who, `/v1/cells/${cell}/history/${object}`, cell, opts); }
  /** A page of a wrapped app, by its own path and query. */
  page(who, cell, target, opts) { return this.#get(who, `/v1/cells/${cell}/pages/${hex(enc.encode(target))}`, cell, opts); }
  query(who, cell, name, opts) { return this.#get(who, `/v1/cells/${cell}/queries/${name}`, cell, opts); }
  async #get(who, path, cell, { atLeast = 0, node } = {}) {
    let last = { ok: false, code: "unreachable", message: "no node is running" };
    for (const n of node ? [node] : this.nodes(cell)) {
      last = await this.#once(n, who, "GET", path, undefined, undefined, { "stack-at-least": String(atLeast) });
      if (last.ok || !RETRY.has(last.code)) return last;
    }
    return last;
  }
}
