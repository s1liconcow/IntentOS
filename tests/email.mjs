import assert from "node:assert/strict";
import { encodeEmail, parseEmail } from "../web/email.js";

const m = {id:"msg_first", at:1700000000000000, text:"Hello 👋\n\nWe need 3 chairs.",
  mail:{direction:"in",mailbox:"group-desk@halden.test",endpoint:"orders@northstar.test",subject:"Review the spring order 🌱 – €400"}};
const encoded = encodeEmail(m);
const received = parseEmail(encoded);
assert.equal(received.subject, m.mail.subject);
assert.equal(received.message.replaceAll("\r\n","\n"), m.text);
assert.equal(received.mailbox, m.mail.mailbox);
const reply = parseEmail(encodeEmail({...m,id:"msg_second",mail:{...m.mail,direction:"out"}}, m));
assert.equal(reply.endpoint, received.mailbox);
assert.equal(reply.mailbox, received.endpoint);
assert.equal(reply.parent, received.internet_id);
for (const header of ["To: c@d","From: c@d","Cc: c@d","Subject: Hello","Bcc: c@d","In-Reply-To: <1>","Content-Type: text/html"]) {
  assert.throws(()=>parseEmail(header+"\r\n"+encoded));
}
assert.throws(()=>parseEmail(encoded.replace("text/plain","text/html")));
assert.throws(()=>parseEmail(encoded.replace("From: ","From: another@example.org, ")));
assert.throws(()=>parseEmail(encoded.replace(/Subject: .*/, "Subject: =?utf-8?Q?line=0D=0Ainject?=")));
assert.equal(parseEmail("From: Example <x@example.org>\nTo: y@y.test\nContent-Transfer-Encoding: quoted-printable\n\nprice =E2=82=AC40").message,"price €40");
console.log("ok    plain text email files");
