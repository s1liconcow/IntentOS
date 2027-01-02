// Runs against a fresh cluster only. The harness has signing keys, no access
// to the database, log writer or policy evaluator. Every read is scoped too.
import journeys from "./journeys.json" with { type: "json" };
import procedures from "./procedures.json" with { type: "json" };
import { nextMove } from "./crew.js";

export { journeys, procedures };
const cell = (name) => ({ desk: "desk/us", org: "org", books: "books/us" })[name.split(".")[0]];
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const json = JSON.stringify;
function verify(condition, message) {
  if (!condition) throw new Error(message);
}

export async function simulate({ client, who }, progress = () => {}) {
  const slots = {}, results = [], log = [], attempts = [];
  function passed(id, evidence, object) {
    const journey = journeys.find((j) => j.id === id);
    verify(journey && !results.some((r) => r.id === id), "Unexpected journey " + id);
    verify(object && log.length, "Missing receipt for " + journey.name);
    const result = { ...journey, evidence, object, receipt: log.at(-1), commands: attempts.splice(0) };
    results.push(result);
    progress(result);
  }
  async function sign(actor, name, body, expect = "ok") {
    const target = cell(name);
    let r;
    for (let i = 0; i < 3; i++) {
      r = await client.command(who[actor], target, name, body);
      if (!r.detail?.because?.some((x) => x === "agent.rate" || x === "person.rate")) break;
      await pause(1050);
    }
    verify((r.ok ? "ok" : r.code) === expect, [actor, name, expect, r.code, r.message, json(r.detail)].join(" · "));
    attempts.push({ actor, name, cell: target, id: r.id, slot: r.slot, outcome: r.ok ? "committed" : r.code, rules: r.detail?.because });
    if (r.ok) {
      slots[target] = r.slot;
      log.push({ actor, name, cell: target, slot: r.slot, id: r.id });
    }
    return r.id.slice(4);
  }
  // Identity changes replicate to each app separately. Confirm the new
  // decision with a dry run before sending the one real command.
  async function waitForAccess(name, body, active) {
    for (let i = 0; i < 40; i++) {
      const check = await client.check(who.mina, cell(name), name, body);
      if (active ? check.answer?.allow : check.code === "unauthenticated") return;
      await pause(250);
    }
    throw new Error("Access change did not reach " + cell(name));
  }
  async function changeProfile(actor, name, evidence) {
    const args = { person: "person_mina", evidence };
    for (let i = 0; i < 40; i++) {
      const preview = await client.check(who[actor], "org", name, args);
      if (preview.answer?.allow) return sign(actor, name, args);
      if (preview.code !== "rejected") throw new Error(name + " review failed · " + (preview.message || "denied"));
      await pause(250); // The local Desk replica may still be following.
    }
    throw new Error("No verified HR reference for " + name);
  }
  async function read(actor, name) {
    const target = cell(name);
    const r = await client.query(who[actor], target, name, { atLeast: slots[target] ?? 0 });
    verify(r.ok, actor + " " + name + " " + r.message);
    return r.answer;
  }
  const find = async (p, name, id) => {
    const x = (await read(p, name)).find((x) => x.id === id);
    verify(x, p + " cannot see " + id + " in " + name);
    return x;
  };
  const desk = (p, cmd, body, code) => sign(p, "desk." + cmd, body, code);
  const books = (cmd, body, code) => sign("mei", "books." + cmd, body, code);
  const create = async (app, kind, fields, intake, p = app === "hr" ? "nadia" : "ada") =>
    "rec_" + await desk(p, "create", { app: "app_" + app, kind, fields: json(fields), intake,
      cost_center: p === "nadia" ? "people" : "platform", amount: fields.value ?? 0 });
  const edit = (record, fields, revision = "1", p = "nadia") => desk(p, "edit", { record, fields: json(fields), revision });
  const move = (record, stage, revision = "1", p = "nadia") => desk(p, "move", { record, stage, revision });
  const approve = (record, stage, revision = "1", p = "victoria") => desk(p, "approve", { record, stage, revision });
  const release = (record, listed, revision, p = "nadia") => desk(p, "release", { record, listed, revision });
  const exchange = async (p, channel, endpoint, message) =>
    "link_" + await desk(p, "exchange", { channel, endpoint, message });
  const respond = (p, exchange, outcome, reply) => desk(p, "simulate", { exchange, outcome, reply });
  async function contact(p, channel, endpoint, message, expected, reply) {
    const id = await exchange(p, channel, endpoint, message);
    await respond(p, id, "deliver");
    if (reply) await respond(p, id, reply === "accept" ? "accept" : "reply", reply === "accept" ? undefined : reply);
    const x = await find(p, "desk.exchanges", id);
    verify(x.status === expected && x.result, channel + " returned " + x.status);
    return x;
  }
  async function answer(p, record, field, answer) {
    const prompts = await read(p, "desk.prompts");
    const invitation = prompts.find((x) => x.record === record && x.field === field && !x.answer);
    verify(invitation && !JSON.parse(invitation.brief).terms, "Missing private invitation for " + field);
    await desk(p, "respond", { prompt: invitation.id, answer });
  }
  const prepare = async (rail, reference, amount, code) =>
    "pay_" + await books("prepare", { rail, reference, amount }, code);
  const bank = (transfer, outcome, code) => books("bank_event", { transfer, outcome, attempt: 1 }, code);
  async function settle(transfer, lost = false) {
    await sign("victoria", "books.release", { transfer, attempt: 0 });
    if (lost) {
      await bank(transfer, "lost");
      await sign("victoria", "books.release", { transfer, attempt: 1 }, "rejected");
      await bank(transfer, "lookup");
    }
    await bank(transfer, "settle");
    await bank(transfer, "match");
    const row = await find("mei", "books.transfers", transfer);
    verify(row.status === "Reconciled" && row.released_by === "person_victoria", "Unconfirmed " + transfer);
    return row;
  }
  const order = async (vendor, amount) => "po_" + await sign("ada", "books.request_po", {
    vendor, amount, purpose: "Build machines", cost_center: "platform", currency: "USD" });

  // Use the same specialist methods and independent approvals as the desktop.
  async function solve(engine, worker, owner, boss, stage) {
    const current = async () => (await read(owner, "desk.cases")).find((x) => x.engine === engine);
    let w = await current();
    const memo = {};
    for (let i = 0; w.findings; i++) {
      const step = nextMove(engine, JSON.parse(w.input), JSON.parse(w.output), memo, { repaired: true });
      verify(i < 20 && step.input, engine + " " + step.stop);
      await desk(worker, "work", { record: w.id, base: w.version, input: json(step.input), note: step.note });
      w = await current();
    }
    verify(w.steps[0]?.actor === "agent_" + worker, "Missing " + engine + " work");
    await desk(boss, "approve", { record: w.id, stage });
    return w.id;
  }

  // An opening is published, filled and withdrawn. The same candidate is
  // tracked through exit. An applicant cannot choose internal record fields.
  const starter = "person_mina", chat = { channel: "chan_everyone", text: "Joining the platform team" };
  await desk("mina", "post", chat, "not_found");
  const job = { title: "Platform engineer", team: "Engineering", level: "Mid", start: "2027-03-01",
    location: "Remote", description: "Own availability", criteria: "Incident management", internal: "Private notes" };
  const role = await create("hr", "role", job);
  await approve(role, "Open");
  await release(role, 1, "1");
  const listing = (await read("ada", "desk.board")).find((x) => x.title === job.title);
  verify(listing && !listing.internal && listing.description === job.description, "Incorrect public projection");
  const form = { name: "Mina Farahani", email: "mina@isola.test", skills: "Incident management, Linux" };
  const intake = await exchange("nadia", "apply", listing.id, json(form));
  const candidate = { ...form, listing: listing.id, role };
  const applicant = await create("hr", "candidate", candidate, intake);
  verify((await find("nadia", "desk.exchanges", intake)).status === "Imported", "Intake still pending");
  passed(8, "Imported the applicant against the live listing", intake);
  await release(role, 0, "2");
  verify(!(await read("ada", "desk.board")).some((x) => x.id === listing.id), "Listing remained open");
  await desk("nadia", "exchange", { channel: "apply", endpoint: listing.id, message: json(form) }, "rejected");
  passed(7, "Public job fields verified and late application refused after withdrawal", listing.id);
  await solve("planner", "planner15", "nadia", "victoria", "Invited");
  await edit(applicant, { ...candidate, screening: "Incident response meets criteria", interview: "2027-02-10",
    time: "12:00 UTC", interviewer: "person_grace", terms: "Start March 1" });
  await move(applicant, "Screened", "2");
  await move(applicant, "Interview", "2");
  await contact("nadia", "calendar", "hiring@isola.test", "Interview at 12:00 UTC", "Accepted", "accept");
  await answer("grace", applicant, "feedback", "Diagnosed the outage");
  await move(applicant, "Finalist", "3");
  verify((await find("nadia", "desk.records", applicant)).stage === "Finalist", "Missing assessment");
  passed(17, "Screening, interview schedule, feedback and finalist decision recorded", applicant);
  await contact("nadia", "verify", "Demo employee 031", "Confirm employment", "Complete");
  await approve(applicant, "Offer", "3");
  await contact("nadia", "email", "hiring@isola.test", "Platform offer for March 1", "Answered", "I accept the offer");
  await move(applicant, "Hired", "3");
  await move(role, "Hired", "3");
  passed(18, "Reference confirmed, offer signed off and acceptance received", applicant);
  const hire = { name: form.name, position: job.title, start: job.start, manager: "person_grace", candidate: applicant };
  const employee = await create("hr", "employee", hire);
  verify(JSON.parse((await find("nadia", "desk.records", employee)).fields).candidate === applicant, "Hire link lost");
  passed(19, "Created the worker record from the hired candidate", employee);
  const account = await contact("sam", "account", "Starter HR-031", "Provision staff mailbox", "Active");
  await sign("ada", "org.grant", { person: starter, evidence: employee }, "not_found");
  await sign("sam", "org.grant", { person: starter, evidence: applicant }, "rejected");
  await changeProfile("sam", "org.grant", employee);
  await waitForAccess("desk.post", chat, true);
  await desk("mina", "post", chat);
  passed(11, "Access denied before IT grant, then first authenticated post accepted", account.id);
  const badge = await contact("sam", "badge", "Starter HR-031", "Issue floor pass", "Active");
  passed(64, badge.result, badge.id);
  const parcel = await contact("ada", "ship", "Northstar receiving", "Dispatch laptop HR-031", "Complete");
  passed(63, parcel.result, parcel.id);
  const device = await contact("sam", "device", "Laptop HR-031", "Enroll encrypted laptop", "Active");
  const onboard = { ...hire, buddy: "person_ada", accounts: account.id, equipment: device.id, checkin: "Orientation complete" };
  await edit(employee, onboard);
  await move(employee, "First week", "2");
  await move(employee, "Active", "2");
  const po = await order("Northstar", 125000);
  await sign("mina", "books.approve_po", { po }, "denied");
  passed(12, "Orientation complete. Engineer can use Chat and cannot approve purchases", employee);
  const leave = await create("hr", "leave", { what: "Travel", from: "2027-03-11", to: "2027-03-12" }, undefined, "mina");
  await approve(leave, "Approved", "1", "grace");
  passed(20, "Manager approved Mina’s leave dates", leave);
  const coverage = await contact("nadia", "benefits", "Demo employee 031", "Enroll in benefits", "Active");
  passed(25, coverage.result, coverage.id);
  const pay = await prepare("staff", "2027-03", 500000);
  const register = await find("mei", "books.transfers", pay);
  verify(register.withheld === 100000 && register.amount === 400000, "Incorrect payroll calculation");
  passed(23, "March gross $5,000 less $1,000 withholding leaves $4,000", pay);
  await books("release", { transfer: pay, attempt: 0 }, "denied");
  await settle(pay);
  passed(24, "Independent release, deposit and bank match for net pay", pay);
  const tax = "pay_" + await books("file_tax", { transfer: pay });
  verify((await settle(tax)).amount === register.withheld, "Tax mismatch");
  passed(26, "Reconciled the filing payment to payroll withholding", tax);
  const review = await create("hr", "performance", { employee: form.name, subject: starter, manager: hire.manager,
    due: "2027-03-31", goals: "Availability" });
  await answer("mina", review, "reflection", "Built incident rotation");
  await move(review, "Manager review", "2");
  await answer("grace", review, "feedback", "Excellent response during the index outage");
  const assessment = JSON.parse((await find("nadia", "desk.records", review)).fields);
  verify(assessment.reflection && assessment.feedback, "Missing feedback");
  await edit(review, { ...assessment, rating: "Exceeds", next: "Mentor the next hire" }, "3");
  await move(review, "Calibration", "4");
  await approve(review, "Approved", "4");
  await move(review, "Shared", "4");
  await answer("mina", review, "acknowledgement", "Discussed goals with Grace");
  passed(21, "Self-assessment and manager feedback calibrated, signed, shared and acknowledged", review);
  await solve("pay", "planner15", "nadia", "victoria", "Agreed");
  await sign("victoria", "org.promote", { person: starter, evidence: employee }, "rejected");
  await changeProfile("victoria", "org.promote", review);
  await waitForAccess("books.approve_po", { po }, true);
  await sign("mina", "books.approve_po", { po });
  await prepare("staff", "2027-04", 500000, "denied");
  const higher = await prepare("staff", "2027-04", 600000);
  verify((await settle(higher)).amount === 480000, "Incorrect promoted pay");
  await settle("pay_" + await books("file_tax", { transfer: higher }));
  passed(22, "Lead approved the same order. Old salary denied, new $6,000 gross paid and filed", higher);

  // A durable job spends exactly one run. Ending its sponsor must also
  // disable the assistant, even if it still has a job and valid signing key.
  const args = { channel: "email", endpoint: "orders@northstar.test", message: "Request the weekly delivery update" };
  const schedule = "job_" + await desk("mina", "delegate", { agent: "agent_kai", intent: "Weekly update",
    command: "desk.exchange", args: json(args), runs: 2, interval: 604800, delay: 0 });
  const scheduled = { ...args, job: schedule };
  const sent = "link_" + await desk("kai", "exchange", scheduled);
  await desk("kai", "exchange", scheduled, "rejected");
  const task = await find("mina", "desk.jobs", schedule);
  verify(task.remaining === 1 && task.last === sent, "Duplicate or missing checkpoint");
  await respond("mina", sent, "deliver");
  passed(78, "Assistant sent once, recorded the checkpoint and refused an early replay", schedule);
  const history = await client.history(who.mina, "desk/us", sent, { atLeast: slots["desk/us"] });
  verify(history.answer?.[0]?.actor === "agent_kai" && history.answer[0].for === starter &&
    (await client.history(who.ada, "desk/us", sent)).code === "not_found", "Missing delegation or disclosed history");
  passed(80, "Private receipt traces the assistant to its sponsor. Unrelated viewer blocked", sent);
  await move(employee, "Leaving", "2");
  for (const x of [device, account, badge, coverage]) {
    const p = x.owner.slice(7);
    await respond(p, x.id, "revoke");
    verify((await find(p, "desk.exchanges", x.id)).status === "Revoked", "Access remained active");
    if (x === device) passed(14, "Verified encrypted enrollment and return of laptop HR-031", x.id);
  }
  await edit(employee, { ...onboard, handover: "Grace owns the runbook", returned: "Laptop and badge checked in" }, "2");
  await approve(employee, "Departed", "3");
  await sign("sam", "org.end_person", { person: starter });
  await waitForAccess("desk.post", chat, false);
  await waitForAccess("books.approve_po", { po }, false);
  await desk("mina", "post", chat, "unauthenticated");
  await desk("kai", "exchange", scheduled, "unauthenticated");
  await prepare("staff", "2027-05", 600000, "denied");
  passed(13, "Handover complete. Account, badge and benefits revoked. Employee, agent and future payroll blocked", employee);

  // A simulated counterparty calculates the result again at execution.
  // Chains share a business reference and enforce their prerequisites.
  async function operate(id) {
    const { team, reference, units, value } = procedures[id];
    const owner = { platform: "ada", people: "nadia", finance: "mei", it: "sam", marketing: "theo", sales: "lena" }[team];
    const ref = await exchange(owner, "ops_" + team, String(id), json({ reference, units, value }));
    await desk("victoria", "authorize", { exchange: ref });
    await respond(owner, ref, "deliver");
    const x = await find(owner, "desk.exchanges", ref);
    verify(x.status === "Complete" && x.result.startsWith(reference + " · "), "No receipt for " + reference);
    passed(id, x.result, ref);
    return x;
  }

  await operate(61);
  await operate(27);
  const supplier = "orders@northstar.test";
  const ack = await contact("ada", "email", supplier, "Confirm NS-31 for $1,250", "Answered", "Confirmed. Delivery March 12");
  passed(28, "Approved order acknowledged by Northstar for $1,250", po);
  const inbound = await exchange("mei", "inbox", supplier, "Invoice NS-031 for NS-31, USD 1250");
  verify((await find("mei", "desk.exchanges", inbound)).status === "Received", "Missing supplier invoice");
  passed(1, "Read untrusted incoming invoice and Northstar’s separate reply", ack.id);
  await sign("ada", "books.receive_po", { po });
  passed(29, "Buyer recorded receipt against the approved order", po);
  await books("match_invoice", { po, invoice: "NS-031", amount: 125001 }, "rejected");
  await books("match_invoice", { po, invoice: "NS-031", amount: 125000 });
  passed(30, "Amount mismatch refused, invoice matched to receipt and order", po);
  const ach = "pay_" + await books("pay_vendor", { po, rail: "ach" });
  const payment = await settle(ach, true);
  verify(payment.attempt === 1 && payment.amount === 125000, "Duplicate payment");
  passed(31, "Recovered missing ACH acknowledgment without resubmitting. Settlement matched", ach);
  const expense = await prepare("issue", "IT-221", 20000);
  await settle(expense);
  passed(32, "Equipment card charge settled against the $200 authorization", expense);
  const second = await order("Hetzner", 480000);
  await sign("grace", "books.approve_po", { po: second });
  await sign("ada", "books.receive_po", { po: second });
  await books("match_invoice", { po: second, invoice: "HZ-44", amount: 480000 });
  const wire = "pay_" + await books("pay_vendor", { po: second, rail: "wire" });
  await settle(wire);
  passed(36, "USD wire credited to enrolled vendor and matched", wire);

  for (const [app, version] of [["app_rooms", 1], ["app_contracts", 2], ["app_incidents", 3]]) {
    await desk("sam", "publish_app", { app, version });
  }
  const booking = { what: "Oriel kickoff", on: "2027-03-11", room: "Library, 40th", time: "Morning" };
  const room = await create("rooms", "booking", booking);
  await desk("ada", "create", { app: "app_rooms", kind: "booking", cost_center: "platform", amount: 0, fields: json(booking) }, "rejected");
  const marta = "marta@oriel.test";
  await contact("ada", "calendar", marta, booking.what, "Accepted", "accept");
  passed(2, "Room booked, conflict blocked and guest RSVP received", room);
  const thread = "msg_" + await desk("ada", "post", { channel: "chan_everyone", text: "Oriel kickoff confirmed" });
  await desk("grace", "post", { channel: "chan_everyone", text: "I’ll join", thread });
  verify((await read("ada", "desk.chat")).some((m) => m.thread === thread), "Reply not threaded");
  passed(3, "Verified a colleague’s threaded reply", thread);
  const phone = "+1 202 555 0147";
  const call = await contact("lena", "voice", phone, "Confirm attendees", "Answered", "Marta confirmed");
  passed(4, call.result, call.id);
  const sms = await exchange("lena", "sms", phone, "Reminder for kickoff");
  for (const action of ["fail", "retry", "deliver"]) await respond("lena", sms, action);
  await respond("lena", sms, "reply", "Confirmed");
  verify((await find("lena", "desk.exchanges", sms)).status === "Answered", "SMS retry failed");
  passed(5, "Recovered a failed text delivery, then received confirmation", sms);
  const notice = await contact("ada", "post", "Northstar receiving", "Signed purchase terms", "Complete");
  passed(6, notice.result, notice.id);
  const file = await contact("ada", "file", "northstar.test/inbound", "Order,Units\nNS-31,1", "Accepted", "accept");
  passed(10, file.result, file.id);

  const deal = (await read("lena", "desk.records")).find((x) => x.title === "Pell & Harrow");
  await approve(deal.id, "Won", "1", "tomas");
  await edit(deal.id, { ...JSON.parse(deal.fields), handoff: "Training", success: "person_lena" }, "1", "lena");
  await move(deal.id, "Handed over", "2", "lena");
  passed(42, "Won deal with a named customer success owner and handoff", deal.id);
  const quote = await solve("quote", "broker18", "lena", "tomas", "Sent");
  await contact("lena", "email", marta, "Please acknowledge quote " + quote, "Answered", "We accept");
  passed(43, "Specialist cleared pricing checks, Sales signed and customer replied", quote);
  for (const id of [9, 44, 45, 46, 48]) await operate(id);
  const invoice = await operate(49);
  verify(invoice.result.includes("85000 cents"), "Invoice differed from checkout authorization");
  const card = await prepare("card", "INV-205", 85000);
  await settle(card);
  passed(50, "Oriel’s $850 card payment captured, deposited and matched", card);
  const debit = await prepare("debit", "INV-204", 125000);
  await settle(debit);
  passed(51, "Matched Isola’s mandate, collection and bank deposit to INV-204", debit);
  const before = (await read("mei", "books.bank")).balance;
  await bank(card, "return");
  const feed = await read("mei", "books.bank");
  verify(feed.balance === before - 85000, "Dispute did not reverse the deposit");
  passed(52, "Disputed settlement reversed by an equal cash movement", card);
  verify(feed.balance === feed.opening - 1100000 - 20000 - 480000 && feed.available === feed.balance, "Bank balance mismatch");
  passed(34, "Verified opening balance, " + feed.lines.length + " statement entries, holds and closing cash", feed.lines[0].journal);
  await operate(47);
  await operate(53);
  const cash = await solve("cash", "ledger04", "mei", "victoria", "Agreed");
  passed(35, "Finance agent cleared forecast findings, executive signed the cash plan", cash);
  const postings = (await read("mei", "books.ledger")).postings.filter((x) => x.book === "actual");
  verify(postings.length === feed.lines.length * 2 && postings.reduce((a, x) => a + x.amount, 0) === 0, "Unbalanced postings");
  await solve("matching", "ledger04", "mei", "victoria", "Closed");
  passed(37, postings.length + " postings in balance with cash movements. Matching case closed", feed.lines[0].journal);

  await operate(55);
  const copy = await solve("copy", "quill22", "theo", "imogen", "Cleared");
  await solve("mix", "quill22", "theo", "imogen", "Funded");
  const campaign = await contact("theo", "email", marta, "Approved newsletter sample " + copy, "Delivered");
  passed(54, "Creative cleared, budget approved and delivery confirmed for a sample recipient", campaign.id);
  await operate(56);
  const contract = await create("contracts", "contract", { party: "Northstar", kind: "Supplier", value: 750000, renews: "2027-12-31" });
  await contact("ada", "email", supplier, "Please countersign " + contract, "Answered", "Signed");
  await approve(contract, "Signed", "1", "grace");
  passed(57, "Supplier replied and authorized signer approved the contract", contract);
  await move(contract, "Renewal due", "1", "ada");
  await contact("ada", "post", "Northstar receiving", "Nonrenewal of " + contract, "Complete");
  await move(contract, "Ended", "1", "ada");
  passed(58, "Renewal notice delivered and contract ended", contract);

  // A delegated change is built by the sandbox, reviewed on its precise
  // Git object, promoted to the live app and checked from the outside.
  const patch = { app: "app_fleet", branch: "details", version: 2, parent: "", message: "Include a reference",
    source: 'app.kinds[0].fields.push(#{id: "ref", label: "Reference", type: "text", optional: true}); app' };
  const assignment = "job_" + await desk("nadia", "delegate", { agent: "agent_forge07", intent: patch.message,
    command: "desk.commit", args: json(patch), runs: 1, interval: 0, delay: 0, project: "proj_people" });
  const commit = "git_" + await desk("forge07", "commit", { ...patch, job: assignment });
  const build = JSON.parse((await find("forge07", "desk.jobs", assignment)).args);
  verify(build.commit === commit, "Build points to the wrong revision");
  await desk("forge07", "build", { ...build, job: assignment });
  const rev = await find("nadia", "desk.forge", commit);
  verify(!rev.failure && JSON.parse(rev.output).kinds[0].fields.at(-1).id === "ref", "Build output incorrect");
  passed(71, "Built and checked the generated reference field on " + rev.oid, commit);
  await desk("sam", "review", { commit, note: "Reviewed the generated field", changes: 0 });
  await desk("sam", "merge", { commit, oid: rev.oid });
  verify((await find("sam", "desk.forge", commit)).merged_by === "person_sam", "Missing review");
  passed(70, "Independent reviewer merged the exact Git revision", rev.oid);
  await desk("sam", "publish_app", { app: patch.app, version: 3 });
  const deploy = await contact("sam", "deploy", commit, "Release v3", "Active");
  verify(deploy.result.includes(rev.oid), "Deployment read-back mismatch");
  await contact("sam", "dns", "careers.halden.test", "Verify site", "Active");
  await respond("sam", deploy.id, "revoke");
  verify((await find("sam", "desk.exchanges", deploy.id)).status === "Revoked", "Deployment still active");
  passed(72, "Verified the live revision and domain, then withdrew the simulated deployment", deploy.id);
  const incident = await create("incidents", "incident", { what: "Private details", service: "Search", severity: "Major",
    lead: "person_ravi", public: "Slow responses", cause: "New index", mitigation: "Rollback", followup: "Ada to retest" });
  await release(incident, 1, "1", "ada");
  const status = (await read("sam", "desk.board")).find((x) => x.public === "Slow responses");
  verify(status && !status.what, "Incorrect incident projection");
  await move(incident, "Contained", "2", "ada");
  await move(incident, "Closed", "2", "ada");
  verify(!(await read("sam", "desk.board")).some((x) => x.id === status.id), "Stale incident notice");
  passed(73, "Published customer-safe status, contained incident and verified withdrawal", incident);
  const block = { artifact: "art_onboarding", block: "b1", base: 1 };
  const content = "# Updated orientation";
  await desk("scribe12", "suggest_block", { ...block, content });
  await desk("nadia", "settle_block", { artifact: block.artifact, block: block.block, accept: 1, suggestion: content });
  const updated = (await find("nadia", "desk.artifacts", block.artifact)).blocks[0];
  verify(updated.content === content && updated.version === 2 && !updated.suggestion, "Missing reviewed version");
  passed(77, "Human accepted the exact document change proposed by the agent", block.artifact);
  const catalog = await contact("ada", "web", "https://northstar.test/catalog", "GET", "Complete");
  const model = await contact("ada", "model", "Local triage", "Invoice for NS-31", "Complete");
  verify(model.result.includes("Finance") && catalog.result.includes("NS-31"), "Tool output failed inspection");
  passed(81, "Allowed web lookup found NS-31. Local triage suggested Finance without acting", model.id);
  for (const id of [15, 16, 33, 38, 39, 40, 41, 59, 60, 62, 68, 65, 66, 67, 69, 74, 75, 76, 79, 82, 83, 84]) {
    await operate(id);
  }
  verify(results.length === journeys.length, "Incomplete journey coverage");
  return results;
}
