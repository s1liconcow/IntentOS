// A narrow, offline RFC 5322 adapter. Accept one plain-text message for
// review. Never render HTML, follow links or treat a From header as proof.
export const addresses = ["orders@northstar.test","hiring@isola.test","marta@oriel.test"];
const bad = (why) => { throw new Error(why); };
const single = (address = "") => {
  const m = /^(?:[^<>@,;]*<([^<>@,;\s]+@[^<>@,;\s]+)>|([^<>@,;\s]+@[^<>@,;\s]+))$/.exec(address.trim());
  return m ? (m[1] ?? m[2]).toLowerCase() : bad("Use one sender and one recipient.");
};
const utf8 = (bytes) => new TextDecoder("utf-8", {fatal:true}).decode(bytes);
const base64 = (s) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const unbase64 = (s) => utf8(Uint8Array.from(atob(s), c => c.charCodeAt(0)));
const quoted = (s) => decodeURIComponent(s.replace(/=\r?\n/g, "").replaceAll("%","%25").replace(/=([\da-f]{2})/gi,"%$1"));

export function parseEmail(text) {
  if (text.length > 65536 || /\0|\r(?!\n)/.test(text)) bad("Choose a text email up to 64 KB.");
  const [head, ...parts] = text.replaceAll("\r\n","\n").split("\n\n");
  if (!parts.length) bad("Missing email headers or message.");
  const h = new Map();
  for (const line of head.replace(/\n[ \t]+/g," ").split("\n")) {
    const match = /^([\w-]+):[ \t]*(.*)$/.exec(line);
    if (!match) bad("Invalid email header.");
    const key = match[1].toLowerCase();
    if (h.has(key) && ["from","to","subject","message-id","in-reply-to","content-type","content-transfer-encoding"].includes(key))
      bad("Ambiguous email headers.");
    h.set(key, match[2].trim());
  }
  if (["cc","bcc","resent-to","content-disposition"].some(key=>h.has(key)) ||
      !/^text\/plain(?:\s*;\s*charset\s*=\s*"?(?:us-ascii|utf-8)"?)?$/i.test(h.get("content-type") ?? "text/plain"))
    bad("Choose plain UTF-8 email without attachments or additional recipients.");
  const endpoint = single(h.get("from")), mailbox = single(h.get("to"));
  let message = parts.join("\n");
  switch ((h.get("content-transfer-encoding") || "8bit").toLowerCase()) {
    case "7bit": case "8bit": break;
    case "base64": message = unbase64(message); break;
    case "quoted-printable": message = quoted(message); break;
    default: bad("Unsupported transfer encoding.");
  }
  const subject = (h.get("subject") || "(No subject)").replace(/\?=\s+=\?/g,"?==?")
    .replace(/=\?utf-8\?([bq])\?([^?]*)\?=/gi, (_, type, value) => type.toLowerCase()==="b" ? unbase64(value) : quoted(value.replaceAll("_"," ")));
  if (/[\x00-\x1f\x7f]/.test(subject) || subject.length > 160 || !subject.trim() || message.trim().length > 2400 || !message.trim() || message.includes("\0"))
    bad("Use a one-line subject up to 160 characters and a message up to 2,400 characters.");
  const id = key => {
    if (!h.has(key)) return;
    const match = /^<([^<>\s@]+@[^<>\s@]+)>$/.exec(h.get(key));
    if (!match) bad("Invalid email reference.");
    return match[1];
  };
  return {endpoint, mailbox, subject, message:message.trim(), internet_id:id("message-id"), parent:id("in-reply-to")};
}

export const messageId = m => m.mail.internet_id ?? m.id + "@halden.test";
export function encodeEmail(m, parent) {
  const {mailbox,endpoint,subject,direction} = m.mail;
  const [from,to] = direction === "in" ? [endpoint,mailbox] : [mailbox,endpoint];
  // Keep encoded words within 75 bytes and never split a UTF-8 sequence.
  const words = subject.match(/.{1,11}/gsu).map(s=>"=?UTF-8?B?"+base64(s)+"?=").join("\r\n ");
  const body = base64(m.text.replace(/\r?\n/g,"\r\n")).match(/.{1,76}/g).join("\r\n");
  return ["From: "+from,"To: "+to,"Subject: "+words,"Date: "+new Date(m.at/1000).toUTCString(),
    "Message-ID: <"+messageId(m)+">", ...(parent ? ["In-Reply-To: <"+messageId(parent)+">","References: <"+messageId(parent)+">"] : []),
    "MIME-Version: 1.0","Content-Type: text/plain; charset=UTF-8","Content-Transfer-Encoding: base64","",body,""].join("\r\n");
}
