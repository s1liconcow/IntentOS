// Exercise the signed gateway, the directory replica, Cedar, Desk and replay together.
import assert from "node:assert/strict";
import { newSession } from "../web/client.js";

const desk = "desk/us";
function api(c) {
  const slots = { org: 0, [desk]: 0 };
  const send = async (actor, name, body, expected = "ok", options) => {
    const cell = name.startsWith("org.") ? "org" : desk;
    const r = await c.client.command(c.who[actor], cell, name, body, options);
    assert.equal(r.ok ? "ok" : r.code, expected, actor+" "+name+" "+JSON.stringify(r));
    if (r.ok) slots[cell] = Math.max(slots[cell], r.slot);
    return r.id.slice(4);
  };
  const read = async (actor, name, expected = "ok") => {
    const cell = name.startsWith("org.") ? "org" : desk;
    const r = await c.client.query(c.who[actor], cell, name, { atLeast: slots[cell] });
    assert.equal(r.ok ? "ok" : r.code, expected, actor+" "+name+" "+JSON.stringify(r));
    return r.answer;
  };
  const history = async (actor, id, expected = "ok") => {
    const r = await c.client.history(c.who[actor], desk, id, { atLeast: slots[desk] });
    assert.equal(r.ok ? "ok" : r.code, expected, actor+" history "+JSON.stringify(r));
    return r.answer;
  };
  return { send, read, history };
}

const address = "orders@northstar.test";
const mail = { channel:"email", endpoint:address, message:"Confirm delivery", subject:"Order 12" };
export async function directory(c) {
  const {send, read} = api(c);
  const user = { slug:"ami", name:"Ami Smith", title:"Support engineer", team:"eng", cost_center:"platform" };
  await read("ada","org.sessions","denied");
  await read("ada","org.audit","denied");
  await send("ada","org.create_user",user,"denied");
  await send("sam","org.create_user",{...user,team:"exec"},"denied");
  await send("sam","org.create_user",user);
  await send("sam","org.create_user",user,"rejected");
  await send("sam","org.update_user",{person:"person_sam",team:"exec"},"denied");
  await send("sam","org.update_user",{person:"person_mina",team:"eng"},"denied");
  const person = "person_ami";
  const issue = async (place, replace) => {
    const key = await newSession(person,place);
    const {session,public_key} = key;
    await send("sam","org.issue_session",{person,session,public_key,place,replace});
    return key;
  };
  c.who.ami = await issue("office");
  c.who.away = await issue("abroad");
  await c.agree();
  assert.equal((await read("ami","org.people")).find(p=>p.id===person).email, "ami@halden.test");
  const sees = async id => (await read("ami","desk.channels")).some(ch=>ch.id===id);
  assert.ok(await sees("chan_engineering") && !await sees("chan_sales"));
  await send("sam","org.update_user",{person,team:"sales",cost_center:"sales",approval_limit:1000});
  await c.agree();
  assert.ok(!await sees("chan_engineering") && await sees("chan_sales"));
  await send("away","desk.exchange",mail,"denied");
  await send("sam","org.set_user_security",{person,office_only:true,mail_blocked:true});
  await c.agree();
  await read("away","desk.chat","denied");
  await send("ami","desk.exchange",mail,"denied");
  await send("ami","desk.exchange",{...mail,channel:"inbox"},"denied");
  await send("sam","desk.receive_mail",{...mail,channel:"inbox",mailbox:"ami@halden.test"},"denied");
  await send("ami","desk.post",{channel:"chan_sales",text:"Still internal"});
  c.who.old = c.who.ami;
  c.who.ami = await issue("office", c.who.old.session);
  await c.agree();
  await read("old","desk.chat","unauthenticated");
  await send("sam","org.suspend_user",{person});
  await c.agree();
  await read("ami","org.people","unauthenticated");
  await send("sam","org.restore_user",{person});
  await c.agree();
  await read("ami","desk.chat","unauthenticated");
  c.who.ami = await issue("office");
  await c.agree();
  await read("ami","desk.chat");
  await send("sam","org.revoke_session",{session:c.who.ami.session});
  await c.agree();
  await read("ami","desk.chat","unauthenticated");
  const logs = await read("sam","org.audit");
  assert.ok(logs.some(e=>e.type==="org.person_suspended" && e.actor==="person_sam" && e.object===person));
  assert.ok(!JSON.stringify([...logs,...await read("sam","org.sessions")]).includes(c.who.ami.public_key));
  await send("sam","org.end_person",{person});
  await send("sam","org.restore_user",{person},"rejected");
}

export async function mailchat(c) {
  const {send, read, history} = api(c);
  const group = "group_dispatch", channel = "chan_"+group, mailbox = "group-dispatch@halden.test";
  const envelope = {...mail, mailbox, channel:"inbox", internet_id:"one@northstar.test", message:"<b>Invoice</b> 12"};
  const create = {slug:"dispatch",name:"Order desk"};
  const change = (action,person) => send("sam","org."+action+"_group_member",{group,person:"person_"+person});
  await send("sam","desk.open_group",{group},"not_found");
  await send("sam","org.create_group",create);
  await change("add","ada");
  await change("add","grace");
  await c.agree();
  await send("ada","desk.open_group",{group},"denied");
  await send("sam","desk.open_group",{group});
  await read("ada","desk.routes","denied");
  const set = mode => send("sam","desk.set_channel_mail",{channel,mode});
  assert.ok((await read("sam","desk.routes")).some(x=>x.address===mailbox));
  await send("sam","desk.exchange",envelope,"not_found");
  assert.equal((await c.client.check(c.who.sam,desk,"desk.post",{channel:"mailbox_"+mailbox,text:"x"})).code,"not_found");
  await send("ada","desk.exchange",{...envelope,mailbox:"grace@halden.test"},"not_found");
  await send("ada","desk.exchange",{...envelope,endpoint:"intruder@example.com"},"denied");
  await send("ada","desk.exchange",{...envelope,subject:"spoof\r\nBcc: stranger@test"},"rejected");
  await send("ada","desk.exchange",{...envelope,internet_id:"msg_forged@Halden.test"},"rejected");
  await send("graceAway","desk.exchange",envelope,"denied");
  const root = await send("ada","desk.exchange",envelope);
  await send("ada","desk.exchange",envelope,"ok",{id:"cmd_"+root});
  await send("ada","desk.exchange",envelope,"rejected");
  const thread = "msg_"+root;
  assert.equal((await c.client.check(c.who.ada,desk,"desk.post",{channel:thread,text:"x"})).code,"not_found");
  const messages = async actor => (await read(actor,"desk.chat")).filter(x=>x.channel===channel);
  const [incoming] = await messages("grace");
  assert.deepEqual([incoming.id, incoming.author, incoming.text, incoming.mail.direction, incoming.mail.subject],
    [thread,address,envelope.message,"in",mail.subject]);
  assert.equal((await messages("grace")).length,1);
  assert.equal((await history("grace",thread)).length,1);
  for (const who of ["sam","victoria","pip"]) {
    assert.deepEqual(await messages(who),[]);
    await history(who,thread,"not_found");
  }
  await send("grace","desk.post",{channel,thread,text:"Internal only"});
  assert.deepEqual(await read("grace","desk.exchanges"),[]);
  const reply = {...mail,mailbox,thread};
  await send("grace","desk.exchange",{...reply,endpoint:"marta@oriel.test"},"rejected");
  await send("grace","desk.exchange",{...reply,thread:"msg_seed1"},"not_found");
  await send("grace","desk.exchange",{...reply,mailbox:"grace@halden.test"},"not_found");
  const outgoing = await send("grace","desk.exchange",reply);
  const exchange = "link_"+outgoing;
  const simulate = (outcome, expected) => send("grace","desk.simulate",{exchange,outcome,reply:"Confirmed."},expected);
  assert.equal((await read("grace","desk.exchanges"))[0].root,thread);
  await set("in");
  await simulate("deliver","denied");
  await send("ada","desk.exchange",reply,"denied");
  await set("out");
  await send("sam","desk.receive_mail",{...envelope,internet_id:"two@northstar.test"},"denied");
  await simulate("deliver");
  await simulate("reply","denied");
  await set("both");
  await simulate("reply");
  await simulate("reply","rejected");
  const conversation = await messages("ada");
  assert.deepEqual(conversation.map(m=>m.mail?.direction),["in",undefined,"out","in"]);
  assert.ok(conversation.slice(1).every(m=>m.thread===thread));
  assert.equal(conversation.at(-1).text,"Confirmed.");
  // An operator routes by To and In-Reply-To without access to the chat.
  const follow = {...envelope, internet_id:"two@northstar.test", in_reply_to:"msg_"+outgoing+"@halden.test",
    subject:"Re: Order 12", message:"Arriving tomorrow."};
  await send("ada","desk.receive_mail",follow,"denied");
  await send("sam","desk.receive_mail",{...follow,endpoint:"intruder@example.com"},"denied");
  await send("sam","desk.receive_mail",{...follow,mailbox:"ada@halden.test"},"not_found");
  await send("sam","desk.receive_mail",{...follow,endpoint:"marta@oriel.test"},"not_found");
  await send("sam","desk.receive_mail",follow);
  const routed = (await messages("ada")).at(-1);
  assert.deepEqual([routed.thread,routed.text,routed.mail.subject],[thread,follow.message,mail.subject]);
  await send("sam","desk.receive_mail",follow,"rejected");
  await send("ada","desk.exchange",{...follow, in_reply_to:envelope.internet_id, internet_id:"three@northstar.test"});
  assert.equal((await messages("grace")).at(-1).thread,thread);
  await send("sam","desk.receive_mail",{...envelope,mailbox:"nobody@halden.test"},"not_found");
  await send("sam","desk.receive_mail",{...envelope,mailbox:"channel-engineering@halden.test"},"denied");
  await send("sam","desk.receive_mail",{...envelope,mailbox:"channel-sales@halden.test"});
  assert.ok((await read("lena","desk.chat")).some(m=>m.mail?.mailbox==="channel-sales@halden.test" && m.channel==="chan_sales"));
  const privateMail = await send("sam","desk.receive_mail",{...envelope,mailbox:"ada@halden.test"});
  assert.ok((await read("ada","desk.chat")).some(m=>m.channel==="chan_mail_ada" && m.id==="msg_"+privateMail && m.author===address));
  assert.ok((await read("ada","desk.exchanges")).some(x=>x.id==="link_"+privateMail && x.owner==="person_ada"));
  assert.deepEqual(await read("sam","desk.exchanges"),[]);
  assert.ok(!(await read("sam","desk.chat")).some(m=>m.mail));
  await history("sam","msg_"+privateMail,"not_found");
  await history("sam","link_"+privateMail,"not_found");
  await history("sam",routed.id,"not_found");
  await history("sam",routed.mail.link,"not_found");
  await change("remove","grace");
  assert.ok((await read("sam","org.audit")).some(e=>e.type==="org.group_member_removed"
    && e.object===group && e.actor==="person_sam" && e.person==="person_grace"));
  await c.agree();
  assert.deepEqual(await messages("grace"),[]);
  assert.deepEqual(await read("grace","desk.exchanges"),[]);
  await history("grace",exchange,"not_found");
  await history("grace",thread,"not_found");
  await send("grace","desk.exchange",reply,"not_found");
  await simulate("deliver","not_found");
  assert.equal((await c.client.check(c.who.grace,desk,"desk.exchange",reply)).code,"not_found");
  await send("grace","desk.post",{channel,text:"No longer a member"},"not_found");
  await send("ada","desk.exchange",mail);
  assert.ok((await read("ada","desk.chat")).some(m=>m.channel==="chan_mail_ada" && m.mail.mailbox==="ada@halden.test"));
  assert.ok(!(await read("sam","desk.channels")).some(x=>x.id==="chan_mail_ada"));
  await c.agree();
}

export async function mailhistory(c) {
  const {send,read} = api(c);
  const mailbox = "ada@halden.test";
  const thread = "msg_"+await send("ada","desk.exchange",{...mail,channel:"inbox",mailbox});
  // Fill the recent page, leaving room for the per-person rate limit.
  const authors = ["ada","mei","nadia","grace","sam","imogen","tomas","lena","ravi","theo"];
  for (let i=0;i<4;i++) {
    if (i) await new Promise(resolve=>setTimeout(resolve,1100));
    for (let j=0;j<10;j++) await Promise.all(authors.map(a=>
      send(a,"desk.post",{channel:"chan_everyone",text:"Update "+i+"."+j})));
  }
  const page = await read("ada","desk.chat");
  assert.equal(page.filter(m=>m.channel==="chan_everyone").length,400);
  assert.ok(page.some(m=>m.id===thread && m.mail.mailbox===mailbox));
  assert.ok(!(await read("sam","desk.chat")).some(m=>m.id===thread));
  await send("ada","desk.exchange",{...mail,thread,mailbox});
}

export async function organization(c) {
  const {send,read} = api(c);
  const groups = await read("ada","org.groups"), units = await read("ada","org.units");
  assert.equal(groups.length,3);
  assert.equal(units.find(u=>u.id==="ou_sales").parent,"ou_commercial");
  assert.ok((await read("ada","org.people")).filter(p=>p.id.startsWith("person_")).every(p=>units.some(u=>u.id===p.ou)));
  const launch = "group_launch", channel = "chan_"+launch;
  const [sample] = (await read("tomas","desk.chat")).filter(m=>m.channel===channel);
  assert.equal(sample.mail.mailbox,"group-launch@halden.test");
  assert.equal(sample.author,"marta@oriel.test");
  assert.ok(!(await read("lena","desk.chat")).some(m=>m.id===sample.id));
  const reply = {...mail,mailbox:sample.mail.mailbox,thread:sample.id,endpoint:sample.author};
  const exchange = "link_"+await send("tomas","desk.exchange",reply);
  const restrict = {unit:"ou_commercial",office_only:false,mail_blocked:true};
  await send("ada","org.set_unit_security",restrict,"denied");
  await send("sam","org.set_unit_security",{...restrict,unit:"ou_halden"},"denied");
  await send("sam","org.set_unit_security",restrict);
  await c.agree();
  const deliver = expected => send("tomas","desk.simulate",{exchange,outcome:"deliver"},expected);
  await deliver("denied");
  await send("tomas","desk.exchange",reply,"denied");
  await send("sam","desk.receive_mail",{...mail,mailbox:"imogen@halden.test",channel:"inbox"},"denied");
  await send("tomas","desk.post",{channel,thread:sample.id,text:"Private planning still works"});
  await send("sam","org.update_user",{person:"person_tomas",ou:"ou_eng"});
  await c.agree();
  assert.ok(!(await read("tomas","desk.channels")).some(c=>c.id==="chan_engineering"));
  await deliver();
  await send("victoria","org.update_group",{group:launch,mail_blocked:true});
  await c.agree();
  await send("tomas","desk.exchange",reply,"denied");
  await send("sam","desk.receive_mail",{...mail,mailbox:reply.mailbox,channel:"inbox"},"denied");
  await send("victoria","org.update_group",{group:launch,mail_blocked:false});
  await send("victoria","org.set_unit_security",{unit:"ou_technology",office_only:true,mail_blocked:false});
  await c.agree();
  await send("sam","org.set_unit_security",{unit:"ou_technology",office_only:false,mail_blocked:false},"denied");
  await read("graceAway","desk.channels","denied");
  await send("tomas","desk.exchange",reply);
  await send("imogen","desk.exchange",reply,"denied");
  assert.ok((await read("sam","org.audit")).some(e=>e.type==="org.unit_security_changed" && e.object==="ou_commercial"));
}

export async function access(c) {
  const {send,read} = api(c);
  const group = "group_noexternal", person = "person_ada";
  const jobSpec = {agent:"agent_pip",intent:"Confirm order",command:"desk.exchange",args:JSON.stringify(mail),runs:1,interval:0,delay:0};
  const job = "job_"+await send("ada","desk.delegate",jobSpec);
  await send("sam","org.create_group",{slug:"noexternal",name:"Internal staff",mail_blocked:true,office_only:true});
  await send("sam","org.add_group_member",{group,person:"person_victoria"},"denied");
  await send("sam","org.add_group_member",{group,person});
  await c.agree();
  await send("ada","desk.delegate",jobSpec,"denied");
  await send("pip","desk.exchange",{...mail,job},"denied");
  assert.equal((await read("ada","desk.jobs")).find(j=>j.id===job).remaining,1);
  await send("sam","org.remove_group_member",{group,person});
  await c.agree();
  await send("pip","desk.exchange",{...mail,job});
  await send("sam","org.suspend_user",{person});
  await send("sam","org.restore_user",{person});
  await c.agree();
  await read("pip","desk.jobs","unauthenticated");
  const agent = await newSession("agent_pip");
  const {key,...fields} = agent;
  await send("sam","org.issue_session",{...fields,place:"office"},"invalid");
  await send("sam","org.issue_session",fields);
  c.who.replacement = agent;
  await c.agree();
  await read("replacement","desk.jobs");
  await send("victoria","org.update_user",{person:"person_grace",team:"it",cost_center:"it"});
  await c.agree();
  await read("grace","org.sessions","unauthenticated");
  await read("fern","desk.jobs","unauthenticated");

  // A shared prefix in two usernames must not merge private conversations.
  for (const slug of ["ad","da"]) {
    await send("sam","org.create_user",{slug,name:"User "+slug,title:"Engineer",team:"eng",cost_center:"platform"});
  }
  const fresh = await newSession(person);
  const {key:privateKey,...pub} = fresh;
  await send("sam","org.issue_session",pub);
  c.who.ada = fresh;
  await c.agree();
  for (const slug of ["ad","da"]) await send("ada","desk.open_dm",{person:"person_"+slug});
  const ids = (await read("ada","desk.channels")).map(x=>x.id);
  assert.ok(ids.includes("chan_dmad_ada") && ids.includes("chan_dmada_da"));
}
