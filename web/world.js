// The simulator is on the node. These controls only submit signed commands.
import { el, draw, cents, money, nameOf, whois, icon } from "./ui.js";
import { P, DESK, BOOKS, run } from "./platform.js";
import { openWindow } from "./os.js";
import { origin } from "./origin.js";
import { commandButton, receiptOf } from "./parts.js";
import { review } from "./checks.js";
import { btn, choose, field, workersFor, delegate, schedule } from "./jobs.js";
import journeys from "./journeys.json" with { type: "json" };
import procedures from "./procedures.json" with { type: "json" };
import { application } from "./public.js";
import { mailForm, routing } from "./mail.js";
import { showChat } from "./chat.js";
import { addresses } from "./email.js";

const services = {
  email: ["Email", addresses, "Please confirm the new delivery date."],
  inbox: ["Incoming email", addresses, "Can you confirm receipt of invoice INV-42?"],
  calendar: ["Calendar invitation", addresses, "Interview · Tuesday at 10:00 UTC"],
  web: ["HTTPS request", ["https://northstar.test/catalog","https://isola.test/status"], "GET"],
  model: ["Model inference", ["Local triage"], "Please route this overdue invoice."],
  sms: ["Text message", ["+1 202 555 0147"], "Your order is ready."],
  voice: ["Phone call", ["+1 202 555 0147"], "Confirm delivery instructions"],
  post: ["Postal mail", ["Northstar receiving"], "Signed renewal notice"],
  ship: ["Shipment", ["Northstar receiving"], "Starter kit · NS-31"],
  file: ["Partner file", ["northstar.test/inbound"], "Order,Units\nNS-31,5"],
  verify: ["Reference check", ["Demo employee 031"], "Confirm employment history"],
  benefits: ["Benefits", ["Demo employee 031"], "Enroll in the standard plan"],
  account: ["IT account", ["Starter HR-031"], "Provision staff access"],
  badge: ["Site access", ["Starter HR-031"], "Issue a People floor pass"],
  device: ["Device enrollment", ["Laptop HR-031"], "Enroll with disk encryption"],
  dns: ["DNS", ["careers.halden.test"], "Attach the public job board"],
  deploy: ["Deploy from Forge", [], "Release the current published build"],
  apply: ["Job application", [], ""],
};
const rails = {
  payroll: ["Payroll", "2027-03", 500000, "Jordan Rice · demo withholding is 20%. Enter a pay period as YYYY-MM."],
  debit: ["ACH collection", "INV-204", 125000, "Isola Hotels authorized a single $1,250 debit under mandate M204."],
  card: ["Card payment", "INV-205", 85000, "Oriel Shipping authorized $850 at hosted checkout C205."],
  issue: ["Issue a card", "IT-221", 20000, "Ada · single equipment purchase, up to $500."],
  staff: ["Employee payroll", "2027-04", 500000, "Mina Farahani · IT must grant access first. $5,000 for engineer or $6,000 for lead."],
  ach: ["Vendor ACH"], wire: ["International wire"], tax: ["Withholding return"],
};
const muted = (text) => el("p", { className: "soft" }, text);
const empty = (text) => el("p", { className: "empty" }, text);
const badge = (s) => el("span", { className: "world-state" + (["Unknown","Returned","Failed","Declined","Rejected"].includes(s) ? " attention" : "") }, s);
const choices = (list, props) => choose(list.map((t) => [t,t]), props);
const send = (name, body, what) => run(name.startsWith("books.") ? BOOKS : DESK, name, body, { what, place: "world" });
const item = (...nodes) => el("article", { className: "card" }, ...nodes);
const row = (...nodes) => el("div", { className: "acts" }, ...nodes);
const title = (name, state) => el("div", { className: "world-heading" }, el("b", {}, name), badge(state));
const inspect = (name, body, label, what) => review({ cell: DESK, name, body, label, what, place: "world" });

function composer(go, options) {
  const kind = choose(Object.entries(services).filter(([k]) => k !== "apply").map(([k,[label]]) => [k,label]), { onchange: () => show({}) });
  kind.value = options.channel || "email";
  const form = el("form", { className: "world-editor" }), editor = el("div");
  const show = (opts) => {
    const channel = kind.value, [label, endpoints, sample] = services[channel], incoming = channel === "inbox";
    if (incoming || channel === "email") {
      editor.replaceChildren(mailForm(incoming, {message:sample,...opts}, ()=>go("activity"), "world"));
      return;
    }
    editor.replaceChildren(form);
    const address = channel === "deploy" ? choose(P.forge.filter((c) => c.merged_by && P.apps.some((a) => a.id === c.app && a.live_version === c.version+1)).map((c) => [c.id, c.app+" · "+c.oid.slice(0,10)])) : choices(endpoints);
    if (opts.endpoint) address.value = opts.endpoint;
    const message = el("textarea", { required: true, rows: 3, maxLength: 2000, value: opts.message || sample });
    const worker = workersFor("exchange")[0], timing = schedule();
    const canDelegate = worker && ["sms","voice","calendar","web","model","post","ship","file"].includes(channel);
    const submit = async (agent) => {
      if (!form.reportValidity()) return;
      const args = { channel, endpoint: address.value, message: message.value.trim() };
      const result = agent ? await delegate(worker.id, label+" · "+address.value, "desk.exchange", args, timing.read(), "world")
        : await inspect("desk.exchange", args, "Queue request", label+" · "+address.value);
      if (result?.ok) go("activity");
    };
    form.onsubmit = (e) => { e.preventDefault(); submit(false); };
    form.replaceChildren(field("Destination", address), field("Message or instruction", message));
    if (!address.value) { form.append(muted("Merge a change in Forge and publish the app before deploying.")); return; }
    if (channel === "model") form.append(muted("Local keyword simulation. Suggestions cannot trigger other actions."));
    form.append(row(el("button", { className: "primary" }, "Review request")));
    if (canDelegate) form.append(el("details", {}, el("summary", {}, "Delegate to "+worker.name), el("div", { className: "form" }, timing.fields),
      btn("Review delegation", () => submit(true))));
  };
  show(options);
  return item(field("Interface",kind), editor, muted("Responses are simulated in Activity. Delivery stays in this browser."));
}

const sponsor = { platform: "Ada", people: "Nadia", it: "Sam", sales: "Lena", finance: "Mei", marketing: "Theo" };
function operations(go) {
  const form = el("form", { className: "world-editor" });
  const choices = Object.entries(procedures);
  const select = choose(choices.map(([id,s]) => [id, id+" · "+s.label+" · "+sponsor[s.team]]));
  select.value = choices.find(([,s]) => s.team === whois(P.person)?.cost_center)?.[0] ?? "9";
  const show = () => {
    const spec = procedures[select.value];
    const reference = el("input", { required:true, value:spec.reference, maxLength:48, pattern:"[A-Z0-9\\-]+" });
    const number = (value) => el("input", { type:"number", min:0, max:10000000, required:true, value });
    const a=number(spec.units), b=number(spec.value);
    const worker = workersFor("exchange")[0];
    const submit = async (agent) => {
      if (!form.reportValidity()) return;
      const args = { channel:"ops_"+spec.team, endpoint:select.value,
        message:JSON.stringify({ reference:reference.value, units:Number(a.value), value:Number(b.value) }) };
      const result = agent ? await delegate(worker.id, spec.label+" · "+reference.value, "desk.exchange", args, {}, "world")
        : await inspect("desk.exchange", args, "Request approval", spec.label);
      if (result?.ok) go("activity");
    };
    form.onsubmit = (e) => { e.preventDefault(); submit(false); };
    const prior = {27:61,44:9,45:44,47:45,48:45,49:48,56:55,65:68,66:65,67:66}[select.value];
    form.replaceChildren(muted("Prepare as "+sponsor[spec.team]+" or a colleague in the same department. Victoria signs in Activity. The requester can then simulate delivery."),
      ...(prior ? [el("b", {}, "First complete “"+procedures[prior].label+"” for this reference.")] : []),
      field("Reference", reference), el("div", { className:"form" }, field(spec.left,a),field(spec.right,b)),
      row(el("button",{className:"primary"},"Review request"),worker && btn("Delegate to "+worker.name,()=>submit(true))));
  };
  select.onchange = show;
  show();
  return item(field("Department operation",select),form);
}

function rehearsal() {
  const launch = el("a", { href:"?practice", target:"_blank", rel:"noopener" }, "Open company rehearsal ↗");
  return [item(title("Run "+journeys.length+" journeys", "In memory"),
    el("p", {}, "Follow an employee from application to departure, pay vendors, release code and run a company’s daily operations."),
    muted("Opens a fresh company in a separate tab. Your saved desktop stays unchanged. Review verified steps and download the results."), launch),
    ...[...new Set(journeys.map((j) => j.area))].map((area) => {
      const group = journeys.filter((j) => j.area === area);
      return el("details", {}, el("summary", {}, area+" · "+group.length),
        group.map((j) => row(el("span",{}, j.id+" · "+j.name), procedures[j.id] && badge("Operations"))));
    })];
}

function exchangeCard(x, go) {
  if (x.channel.startsWith("ops_")) {
    const spec = procedures[x.endpoint], args = JSON.parse(x.message);
    const label = "Sign intent";
    const deliver = (label, outcome) => btn(label, () => send("desk.simulate", { exchange:x.id, outcome }, label));
    return item(title(spec.label+" · "+args.reference,x.status),
      row(origin(x.id,x.sender,{what:"this operation"}),el("small",{},nameOf(x.sender)+" for "+nameOf(x.owner))),
      el("p",{},spec.left+" · "+args.units+" / "+spec.right+" · "+args.value),
      muted((x.status === "Complete" ? "Receipt · " : "Expected result · ")+x.result),
      x.status === "Review" && (x.owner === P.person ? muted("Waiting for Victoria to sign") :
        row(commandButton({ label, cell:DESK, name:"desk.authorize", may:x.may["desk.authorize"],
          what:spec.label+" · "+args.reference, place:"world", body:{exchange:x.id}, key:x.id+"approve" }))),
      x.owner === P.person && x.status === "Queued" && row(deliver("Deliver","deliver"),deliver("Simulate failure","fail")),
      x.owner === P.person && x.status === "Failed" && row(deliver("Retry same request","retry")));
  }
  const action = (label,outcome,reply) => btn(label, () => send("desk.simulate", { exchange: x.id, outcome, ...(reply ? { reply: reply.value } : {}) }, label));
  const incoming = x.channel === "apply", data = incoming && JSON.parse(x.message);
  const response = el("input", { value: "Received. We’ll follow up tomorrow.", aria: { label: "Simulated reply" } });
  const accept = async () => {
    const fields = application(JSON.stringify({ ...data, listing: x.endpoint }), P.records);
    await inspect("desk.create", { intake:x.id, app:"app_hr", kind:"candidate", amount:0, fields:JSON.stringify(fields), cost_center:whois(P.person).cost_center },
      "Add to Candidates", "Review application · "+fields.name);
  };
  const listed = P.records.some((r) => r.listing === x.endpoint);
  const chat = x.root && P.messages.find(m=>m.id===x.root);
  return item(title(services[x.channel][0],x.status),
    row(origin(x.id, x.sender, { what: "this exchange" }), el("small", {}, nameOf(x.sender)+" · "+x.endpoint)),
    x.mailbox && row(el("b",{},x.subject),muted(x.mailbox),chat && btn("Open in chat",()=>showChat(chat.channel,x.root))),
    el("p", { className: "world-text" }, incoming ? [data.name,data.email,data.skills,data.portfolio].filter(Boolean).join(" · ") : x.message),
    muted(x.result),
    x.status === "Queued" && row(action("Deliver","deliver"), action("Simulate failure","fail")),
    x.status === "Failed" && row(action("Retry same request","retry")),
    x.status === "Active" && row(action(x.channel === "deploy" ? "Roll back" : "Revoke","revoke")),
    x.status === "Received" && row(incoming ? (listed ? btn("Review application", accept, "primary") : muted("Listing withdrawn")) :
      btn("Reply by email", () => go("compose", { channel:"email", endpoint:x.endpoint, mailbox:x.mailbox, thread:x.root, subject:x.subject, message:"" })), action("Archive","archive")),
    x.status === "Delivered" && (["calendar","file"].includes(x.channel) ? row(action("Accept","accept"),action("Decline","decline"))
      : row(response, action("Simulate reply","reply",response))));
}

function sites(go) {
  const jobs = P.board.filter((x) => x.page === "jobs"), incidents = P.board.filter((x) => x.page === "status");
  return [muted("Visitor view · Only listed fields appear here. People can simulate a submission and review it in Activity."),
    el("h3", {}, "careers.halden.test"), !jobs.length && empty("List an approved opening in People → Hiring."),
    jobs.map((x) => {
      const input = (value) => el("input", { required:true, value, maxLength:150 });
      const name=input("Eva Santos"), email=input("eva@oriel.test"), skills=input("Distributed systems, Rust and SQL");
      email.type="email";
      return item(title(x.title,x.stage), muted([x.team,x.level,x.location,x.start].join(" · ")), el("p", {}, x.description), el("p",{}, x.criteria),
        el("details", {}, el("summary", {}, "Apply for this role"), el("form", { className:"world-editor", onsubmit: async(e) => {
          e.preventDefault();
          const message=JSON.stringify({name:name.value,email:email.value,skills:skills.value});
          const r=await inspect("desk.exchange",{channel:"apply",endpoint:x.id,message},"Submit application","Simulate public intake · "+x.title);
          if (r?.ok) go("activity");
        } },field("Full name",name),field("Contact email",email),field("Skills",skills),row(el("button",{className:"primary"},"Review submission")))));
    }),
    el("h3", {}, "status.halden.test"), !incidents.length && empty("No public incidents. Publish a customer update from Incident log."),
    incidents.map((x) => item(title(x.service,x.stage),el("p",{},x.public)))];
}

function instruction(t) {
  const act = (label,outcome) => btn(label, () => send("books.bank_event", { transfer:t.id, attempt:t.attempt, outcome }, label));
  const sign = (label, name) => commandButton({ label, cell:BOOKS, name, may:t.may[name], what:label+" · "+t.reference, place:"world", body:name==="books.release" ? {transfer:t.id,attempt:t.attempt} : {transfer:t.id}, key:t.id+name });
  return item(title(rails[t.rail][0]+" · "+t.reference, t.status),
    row(origin(t.id,t.owner,{what:"this instruction"}),el("small",{},nameOf(t.owner)+(t.released_by ? " · Released by "+nameOf(t.released_by) : ""))),
    el("b",{},money(t.amount)+" · "+t.beneficiary),
    t.withheld>0 && muted(money(t.amount+t.withheld)+" gross · "+money(t.withheld)+" withheld"),
    muted(t.detail),
    row(["Prepared","Returned","Rejected"].includes(t.status) && sign("Release instruction","books.release"),
      t.status==="Submitted" && [act("Post settlement","settle"),act("Lose bank reply","lost"),act("Reject","reject")],
      t.status==="Unknown" && act("Look up original","lookup"),
      t.status==="Settled" && act("Reconcile","match"),
      t.status==="Reconciled" && ["payroll","staff"].includes(t.rail) && !P.transfers.some((x) => x.source==="tax/"+t.id) && sign("Prepare tax filing","books.file_tax"),
      ["Settled","Reconciled"].includes(t.status) && act("Simulate return","return")));
}

function banking(opts) {
  const b=P.bank;
  if (!b) return empty("The bank feed is restricted. Switch to Mei Tanaka in Finance or Victoria Hale on Executive.");
  const types=choose(Object.keys(rails).slice(0,5).map((t)=>[t,rails[t][0]]));
  const ref=el("input",{ required:true, maxLength:50 }), amount=el("input",{required:true,inputMode:"decimal"});
  const note=muted(""), err=el("p",{ className:"error" });
  const explain=()=>{
    const [,,fixed,detail]=rails[types.value];
    note.textContent=detail;
    ref.value=rails[types.value][1];
    amount.value=String(fixed/100);
    ref.readOnly=amount.readOnly=["debit","card"].includes(types.value);
    err.textContent="";
  };
  types.onchange=explain; explain();
  const orders=P.orders.filter((p)=>p.status==="Matched"&&!P.transfers.some((t)=>t.source===p.id));
  const metric=(label,value)=>el("div",{},el("small",{},label),el("strong",{},money(value)));
  return [
    el("div",{className:"world-totals"},metric("Bank balance",b.balance),metric("Available",b.available),metric("Held",b.balance-b.available)),
    el("details",{},el("summary",{},`Bank feed · ${b.lines.length} ${b.lines.length === 1 ? "entry" : "entries"}`),muted("Opening balance "+money(b.opening)),
      b.lines.map((l)=>row(el("small",{},l.date+" · "+(P.transfers.find((t)=>t.id===l.transfer)?.reference??l.transfer)),el("b",{},money(l.delta)),el("small",{},l.reference+" · "+(l.journal??"Unmatched"))))),
    el("details",{open:!!opts.po||!P.transfers.length},el("summary",{},"Prepare instruction"),
      muted("Mei prepares. Victoria can release. Each instruction needs two different people."),
      el("form",{className:"world-editor",onsubmit:async(e)=>{
        e.preventDefault();
        const n=cents(amount.value);
        if(!n){err.textContent="Enter a positive USD amount.";return;}
        const result=await send("books.prepare",{rail:types.value,reference:ref.value,amount:n},"Prepare "+rails[types.value][0]);
        if(!result.ok) err.textContent=result.receipt.why;
      }},el("div",{className:"form"},field("Payment rail",types),field("Reference or period",ref),field("Amount, USD",amount)),note,row(el("button",{className:"primary"},"Prepare")),err),
      el("h3",{},"Vendor payments"),!orders.length && muted("Match an invoice in Purchase orders. Demo payees are Northstar, Hetzner and Isola Hotels."),
      orders.sort((a,b)=>Number(b.id===opts.po)-Number(a.id===opts.po)).map((o)=>row(el("b",{},o.vendor+" · "+o.invoice+" · "+money(o.amount)),
        ...["ach","wire"].map((rail)=>btn(rails[rail][0],()=>send("books.pay_vendor",{po:o.id,rail},"Prepare "+rails[rail][0])))))),
    P.transfers.map(instruction)];
}

export function openWorld(tab, options = {}) {
  const window = openWindow("world",{title:"Outside world",glyph:"world",accent:"#51aa9c",wide:1},(w)=>{
    const nav=el("div",{className:"acts"}), panel=el("div",{className:"world-panel"});
    let at="compose", opts={}, viewer=P.viewer;
    const go=(page,more={})=>{
      at=page; opts=more; panel._key=null; w.update(); w.body.scrollTop=0;
    };
    const tabs={compose:"Send & receive",activity:"Activity",site:"Public sites",bank:"Bank & payroll",operations:"Operations",journeys:"Journeys"};
    const body=el("div",{className:"body world"},
      el("div",{className:"world-heading"},row(icon("world",18),el("b",{},"Halden Rowe")),badge("Simulation")),nav,panel);
    return {body,go,update(){
      receiptOf(w);
      if(viewer!==P.viewer){viewer=P.viewer;opts={};}
      draw(nav,[at,P.routes.length],()=>Object.entries({...tabs,...(P.routes.length && {routing:"Mail routing"})}).map(([id,t])=>btn(t,()=>go(id),"tab"+(at===id?" current":""))));
      const key=at==="bank"?[P.bank,P.orders,P.transfers]:at==="activity"?[P.exchanges,P.records.map((r)=>r.listing),P.messages.filter(m=>m.mail).map(m=>m.id)]
        :at==="site"?P.board:at==="routing"?[P.routes,P.groups]:[P.forge.map((x)=>x.merged_by),P.channels.map(c=>[c.id,c.mail_mode]),P.groups];
      draw(panel,[viewer,at,key,P.ready],()=>{
        if(at==="routing") return routing();
        if(at==="operations") return [operations(go)];
        if(at==="journeys") return rehearsal();
        if(at==="site") return sites(go);
        if(at==="bank") return banking(opts);
        if(at==="activity") return [muted("Use the controls below to play the other side of each exchange."),
          !P.exchanges.length && empty("No activity for "+nameOf(P.person)+" yet. Send a request or simulate incoming mail."), P.exchanges.map((x)=>exchangeCard(x,go))];
        return composer(go,opts);
      });
    }};
  });
  if(tab) window.go(tab,options);
  return window;
}
