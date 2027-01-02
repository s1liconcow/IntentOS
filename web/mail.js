// Email is a way to post to a channel. Desk resolves the address and checks
// both the channel and the transport before committing anything.
import { $, el, icon, whois } from "./ui.js";
import { DESK, P, channelOf, directoryPeople, run } from "./platform.js";
import { btn, choose, delegate, field, schedule, workersFor } from "./jobs.js";
import { review } from "./checks.js";
import { sheet } from "./parts.js";
import { showChat } from "./chat.js";
import { addresses, encodeEmail, parseEmail } from "./email.js";

const personal = () => whois(P.person)?.email || P.person.slice(7)+"@halden.test";
const muted = text => el("p", { className:"soft" }, text);
const row = (...nodes) => el("div", {className:"acts"}, ...nodes);
const mode = {both:"Send and receive", in:"Receive only", out:"Send only", off:"Off"};
export const channelName = c => P.groups.find(g => "chan_"+g.id === c.id)?.name ?? c.name;
export const mailRestricted = () => P.away.has(P.person) || P.directoryStatus !== "active" ||
  whois(P.person)?.effective_mail_blocked !== false;

// A routing operator may address a mailbox without ever opening it.
function destinations(incoming) {
  const choices = new Map();
  const add = (address, kind, name, operator = false) => choices.set(address, {kind,name,operator});
  add(personal(), "Person", "My mail");
  const direction = incoming ? "in" : "out";
  if (incoming && P.routes.length) {
    for (const p of directoryPeople()) {
      if (p.id !== P.person && p.state === "active" && p.team !== "pending" && !p.effective_mail_blocked)
        add(p.email, "Person", p.name, true);
    }
  }
  for (const c of incoming && P.routes.length ? P.routes : P.channels) {
    if (!c.address || c.kind === "mail" || !["both",direction].includes(c.mail_mode)) continue;
    const group = P.groups.find(g => "chan_"+g.id === c.id);
    if (group?.mail_blocked) continue;
    add(c.address, group ? "Group" : "Channel", channelName(c), !channelOf(c.id));
  }
  return choices;
}

export async function openDelivery(r) {
  const viewer = P.viewer, id = "msg_"+r.id.slice(4);
  for (let i=0; i<50 && P.viewer===viewer; i++) {
    const m = P.messages.find(m=>m.id===id);
    if (m && channelOf(m.channel)) return showChat(m.channel,m.thread);
    await new Promise(resolve=>setTimeout(resolve,150));
  }
}

export function mailForm(incoming, opts, done, place) {
  const viewer = P.viewer;
  const form = el("form", {className:"world-editor mail-editor"});
  const targets = destinations(incoming);
  if (opts.fromChat && !targets.has(opts.mailbox)) return muted("This chat’s mailbox is unavailable.");
  const mailbox = choose([...targets].map(([address,{kind,name}])=>[address,kind+" · "+name+" · "+address]), {required:true});
  const endpoint = choose(addresses.map(a=>[a,a]), {required:true});
  const subject = el("input", {maxLength:160, placeholder:"(No subject)", value:opts.subject ?? ""});
  const message = el("textarea", {required:true, rows:4, maxLength:2400, value:opts.message ?? ""});
  const info = el("p", {className:"soft"}), error = el("p", {className:"error", aria:{role:"alert"}});
  const worker = workersFor("exchange")[0], timing = schedule();
  const agent = el("details", {}, el("summary", {}, "Delegate to "+(worker?.name ?? "an assistant")),
    el("div", {className:"form"}, timing.fields), btn("Review delegation", ()=>submit(true)));
  let imported;
  if (opts.mailbox && targets.has(opts.mailbox)) mailbox.value = opts.mailbox;
  if (opts.endpoint) endpoint.value = opts.endpoint;
  const update = () => {
    const c = P.channels.find(c=>c.address===mailbox.value);
    const personalMail = mailbox.value === personal();
    const target = targets.get(mailbox.value);
    info.textContent = mailRestricted() ? "External email is restricted for this session." : personalMail
      ? "Only you can read this conversation in My mail."
      : target?.operator ? "Routes to "+target.name+(target.kind === "Person" ? "’s private chat." : " for members only.")
      : c ? "Visible to everyone in "+channelName(c)+" · "+mode[c.mail_mode] : "Choose a mailbox.";
    agent.hidden = !worker || incoming || !personalMail;
    endpoint.disabled = subject.readOnly = message.readOnly = !!imported;
    mailbox.disabled = endpoint.disabled || !!opts.fromChat;
  };
  const submit = async delegated => {
    if (P.viewer !== viewer || !form.reportValidity()) return;
    const channel = incoming ? "inbox" : "email";
    const target = targets.get(mailbox.value);
    if (!target) return;
    const args = {channel, endpoint:endpoint.value, mailbox:mailbox.value, subject:subject.value.trim() || "(No subject)",
      message:message.value.trim(), ...(imported?.parent && {in_reply_to:imported.parent}),
      ...(imported?.internet_id && {internet_id:imported.internet_id})};
    const what = (incoming ? "Incoming email from " : "Email to ")+args.endpoint;
    const result = delegated ? await delegate(worker.id,what,"desk.exchange",args,timing.read(),place)
      : await review({cell:DESK,name:target.operator ? "desk.receive_mail" : "desk.exchange",body:args,label:incoming ? "Receive email" : "Queue email",what,place});
    if (!result?.ok || viewer !== P.viewer) return;
    if (target.operator) {
      form.replaceChildren(el("p",{aria:{role:"status"}},"Delivered to "+target.name+" · "+args.mailbox),
        muted("Only the recipient or members of that chat can open the conversation."));
    } else done(result, args, delegated);
  };
  const file = el("input", {type:"file",accept:".eml,message/rfc822"});
  const loadFile = async f => {
    if (!f) return;
    imported = undefined;
    message.value = subject.value = "";
    update();
    try {
      if (f.size > 65536) throw new Error("Use a file up to 64 KB.");
      const parsed = parseEmail(new TextDecoder("utf-8",{fatal:true}).decode(await f.arrayBuffer()));
      if (P.viewer !== viewer || !form.isConnected) return;
      if (!addresses.includes(parsed.endpoint)) throw new Error("The sender is outside the approved demo contacts.");
      if (!targets.has(parsed.mailbox)) throw new Error("This mailbox is unavailable to you.");
      imported = parsed;
      mailbox.value = parsed.mailbox;
      endpoint.value = parsed.endpoint;
      subject.value = parsed.subject;
      message.value = parsed.message;
      error.textContent = "";
      update();
    } catch (e) {
      file.value = "";
      error.textContent = e.message;
    }
  };
  file.onchange = () => loadFile(file.files[0]);
  form.onsubmit = e => { e.preventDefault(); submit(false); };
  mailbox.onchange = update;
  const local = field(incoming ? "To mailbox" : "From mailbox", mailbox);
  const remote = field(incoming ? "From" : "Destination", endpoint);
  form.append(el("div",{className:"form"}, ...(incoming ? [remote,local] : [local,remote])), info,
    field("Subject",subject),field(incoming ? "Incoming message" : "Message or instruction",message));
  if (incoming) form.append(field("Import plain-text email (.eml)",file),muted("Use fictional data. The sender and contents are unverified."));
  form.append(error,row(el("button",{className:"primary"},incoming ? "Review incoming email" : "Review request")),agent);
  update();
  if (opts.file) loadFile(opts.file);
  return form;
}

export function openMail(c, message, incoming = false, file) {
  const title = incoming ? "Incoming email" : message ? "Email this message" : "New email";
  if (message && (!c || !["both","out"].includes(c.mail_mode))) {
    return sheet(title, [muted("This mailbox is closed to outbound mail. You can still add an internal note in the thread.")]);
  }
  const opts = {mailbox:c?.address, file, message:message?.text, fromChat:!!message};
  const done = (r, args, delegated) => {
    $("sheet").close();
    if (!delegated) openDelivery(r);
  };
  sheet(title,[el("div", {className:"mail-panel"}, mailForm(incoming,opts,done,"chat"),
    muted("Delivery is simulated. Internal notes stay in chat."))]);
}

export function mailMeta(m) {
  const meta = m.mail, incoming = meta.direction === "in";
  const status = incoming ? "External · unverified" : meta.status;
  return el("div",{className:"mail-meta"},el("b",{},meta.subject),
    el("span",{},icon("mail",14),incoming ? "To "+meta.mailbox : "To "+meta.endpoint),
    el("small",{},status));
}

function download(m) {
  const root = P.messages.find(x=>x.id===m.thread);
  const blob = new Blob([encodeEmail(m,root)], {type:"message/rfc822"});
  const url = URL.createObjectURL(blob);
  el("a",{href:url,download:m.id+".eml"}).click();
  setTimeout(()=>URL.revokeObjectURL(url),10000);
}

export function mailActions(m, reply) {
  const x = P.exchanges.find(x=>x.id===m.mail.link);
  const viewer = P.viewer;
  const change = (label,outcome) => btn(label,()=>run(DESK,"desk.simulate",{exchange:x.id,outcome},{place:"chat",what:label}));
  const incoming = m.mail.direction === "in";
  return el("div",{className:"acts mail-acts"},
    reply && btn("Reply",reply),
    !incoming && x?.status==="Queued" && change("Simulate delivery","deliver"),
    !incoming && x?.status==="Failed" && change("Retry","retry"),
    !mailRestricted() && (incoming || ["Delivered","Answered"].includes(m.mail.status)) &&
      btn("Save .eml",()=>{
        if (viewer === P.viewer && !mailRestricted() && P.messages.some(row=>row.id===m.id)) download(m);
      }));
}

export function routing() {
  if (!P.routes.length) return muted("IT and executives can manage shared addresses in the office.");
  return [muted("Routing changes take effect for new mail and pending deliveries. Only channel members can read messages."),
    ...P.routes.map(c=>{
      const select = choose(Object.entries(mode), {aria:{label:"Email for "+c.name}});
      select.value = c.mail_mode;
      const save = btn("Save",async()=>{
        save.disabled=true;
        await run(DESK,"desk.set_channel_mail",{channel:c.id,mode:select.value},{what:"Update "+c.address,place:"world"});
        save.disabled=false;
      });
      save.disabled=true;
      select.onchange=()=>save.disabled=select.value===c.mail_mode;
      return el("section",{className:"card mail-route"},el("div",{},el("b",{},channelName(c)),muted(c.address)),row(select,save));
    })];
}
