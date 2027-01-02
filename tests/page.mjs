// Drives the desktop's own controls in Chrome.  node tests/page.mjs [shots-dir] [name ...]   (needs playwright and serve.mjs running)
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { directoryScenario } from "./directory.mjs";
import { parseEmail } from "../web/email.js";
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url)("playwright");
const url = process.env.URL ?? "http://localhost:8787/", [shots, ...only] = process.argv.slice(2);
const browser = await chromium.launch();

async function open(name, size = { width: 1440, height: 900 }, first = false) {
  const page = await (await browser.newContext({ viewport: size })).newPage();
  if (!first) await page.addInitScript(() => { localStorage.toured2 = 1; });
  page.setDefaultTimeout(45_000);
  page.on("pageerror", (e) => { console.log(`[${name}] ${e.stack}`); process.exitCode = 1; });
  const t = Date.now();
  await page.goto(url);
  await up(page);
  return { page, ms: Date.now() - t, shot: async (n) => { if (shots) { await page.waitForTimeout(350); await page.screenshot({ path: `${shots}/${name}-${n}.png` }); } } };
}
const up = (page) => page.waitForFunction(() => window.desk?.P.ready && desk.P.apps.length && desk.P.messages.length && desk.P.projects.length && desk.P.rules.length && desk.P.artifacts.length, undefined, { timeout: 120_000 });
const as = async (page, who) => {
  await page.click("#me");
  await page.locator("#people button", { hasText: who }).click();
  await page.waitForFunction((n) => {
    const me = document.querySelector("#me").textContent;
    // Account changes discard old data before the directory and apps reload independently.
    return me.includes(n) && ((desk.P.principals.length && desk.P.apps.length && desk.P.channels.length)
      || me.includes("Session unavailable") || me.includes("Access restricted"));
  }, who);
};
/** Goes to the floor an app is on, and opens it there. The shared ones are on every floor. */
const floorOf = (page, id) => page.evaluate((id) => ({ orders: "finance", tickets: "platform", building: "exec" })[id] ?? (/^app_/.test(id) ? desk.spaceOf(desk.P.apps.find((a) => a.id === id)?.live) : null), id);
const floor = (page, id) => page.locator(`#workspaces [data-space="${id}"]`).click();
const app = async (page, id) => {
  const to = await floorOf(page, id);
  if (to && await page.locator(`#workspaces [data-space="${to}"][aria-current]`).count() === 0) await floor(page, to);
  if (!(await page.locator(`#dock [data-app="${id}"].open`).count()) || to === null) await page.click(`#dock [data-app="${id}"]`);
};
const win = (page, name) => page.locator(".window:not(.hidden)", { has: page.getByRole("heading", { name, exact: true, level: 2 }) });
const refused = (w, text) => w.locator(".receipt", { hasText: text }).waitFor();
const channel = async (page, id) => { if (await page.locator("#channels").isHidden()) await page.click("#pick-channel"); await page.click(`#channels [data-key="${id}"]`); };
const live = (page, id) => page.waitForFunction((id) => desk.P.apps.find((a) => a.id === id)?.live, id);
const thread = (page) => page.locator('[data-key="thread-msg_storya00"]').click();
/** Answers the checks that open before something is signed off. */
const decide = async (page, text) => { const box = page.locator("#check"); if (text) await box.getByText(text).first().waitFor(); await box.locator('[data-key="decide"]').click(); return box; };
const refusedCheck = async (page, text) => { const box = await decide(page); await box.locator(".outcome", { hasText: text }).waitFor(); await page.keyboard.press("Escape"); };
const pause = (page) => page.evaluate(() => { desk.story.paused = true; });
const intact = async (page) => assert.deepEqual(await page.evaluate(() => desk.P.problems), []);

const runs = {
  async structure() {
    const { page, shot } = await open("structure");
    await pause(page);
    const visit = (name) => page.locator("#workspaces").getByRole("button", { name, exact: true }).click();
    const button = (box, name) => box.getByRole("button", { name, exact: true }).click();
    const sheet = page.locator("#sheet");
    await visit("Policy");
    const policy = win(page, "Policy");
    await button(policy, "Add OU");
    await sheet.getByLabel("OU name").fill("Customer success");
    await button(sheet, "Add OU");
    const title = policy.locator(".org-name");
    await title.getByText("Customer success").waitFor();
    await button(policy, "Move or rename");
    await sheet.getByLabel("Parent OU").selectOption("ou_sales");
    await sheet.getByLabel("OU name").fill("Europe");
    await button(sheet, "Save changes");
    await title.getByText("Europe").waitFor();
    await button(policy, "Add member");
    await sheet.getByLabel("Move from another unit").selectOption("person_lena");
    await button(sheet, "Move member");
    await policy.locator(".org-member").getByText("Lena Brandt").waitFor();
    await button(policy, "Edit restrictions");
    await sheet.getByLabel("Request an order").check();
    await button(sheet, "Save restrictions");
    await policy.locator(".blocked").getByText("Request an order").waitFor();
    await sheet.waitFor({ state: "hidden" });
    await shot("units");
    await visit("Finance");
    await win(page, "Bank matching").or(page.locator("#workspaces [data-space=finance][aria-current]")).first().waitFor();
    await visit("Policy");
    await title.getByText("Europe").waitFor();
    await button(policy, "Remove OU");
    await button(sheet, "Remove OU");
    await title.getByText("Sales").waitFor();
    await policy.locator(".org-member").getByText("Lena Brandt").waitFor();
    await policy.getByRole("tab", { name: "Agents" }).click();
    await shot("agents");
    await button(policy, "Service");
    await button(policy, "4 permissions");
    await sheet.getByLabel("Write in a channel").uncheck();
    await button(sheet, "Save permissions");
    await policy.getByText("3 permissions").waitFor();
    await sheet.waitFor({ state: "hidden" });
    await as(page, "Ada Okafor");
    await policy.getByText(/Read only/).waitFor();

    await intact(page);
    await page.context().close();
  },
  async calendar() {
    const { page, shot } = await open("calendar");
    await pause(page);
    const click = (box, name) => box.getByRole("button", { name, exact: true }).click();
    const sheet = page.locator("#sheet"), calendar = win(page, "Calendar");
    await click(page.locator("#workspaces"), "Calendar");
    await calendar.getByText("Company update").waitFor();
    await shot("month");
    await click(calendar, "Add calendar");
    await sheet.getByLabel("Calendar name").fill("Product reviews");
    await click(sheet, "Add calendar");
    await calendar.locator(".selected-calendar").getByText(/Only me/).waitFor();
    await click(calendar, "New event");
    await sheet.getByLabel("Event title").fill("Kickoff");
    await sheet.getByLabel("Add group video call").check();
    await click(sheet, "Create event");
    const appt = calendar.locator(".appointment", { hasText: "Kickoff" });
    await click(appt, "Join call");
    const dialog = page.locator("dialog.call");
    await click(dialog, "Join call");
    await dialog.getByText("Waiting for others").waitFor();
    await click(dialog, "Minimize to desk");
    await click(page.locator("#workspaces"), "People");
    await page.locator("#workspaces [data-space=people][aria-current]").waitFor();
    await click(dialog, "Move to other side");
    assert.ok((await dialog.boundingBox()).x < 30);
    await shot("in-call");
    await click(page.locator("#workspaces"), "Calendar");
    await click(dialog, "Return to call");
    await dialog.getByRole("heading", { name: "Kickoff", exact: true }).waitFor();
    await click(dialog, "Leave");
    await click(appt, "Edit");
    await sheet.getByLabel("Event title").fill("First review");
    await click(sheet, "Save changes");
    await sheet.waitFor({ state: "hidden" });
    await calendar.locator(".appointment").getByText("First review", { exact: true }).waitFor();
    await page.reload();
    await up(page);
    await pause(page);
    await click(page.locator("#workspaces"), "Calendar");
    const edited = calendar.locator(".appointment", { hasText: "First review" });
    await edited.waitFor();
    await page.setViewportSize({ width: 375, height: 760 });
    await shot("phone");
    await click(edited, "Edit");
    await click(sheet, "Cancel event");
    await click(sheet, "Cancel event");
    await edited.waitFor({ state: "detached" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await click(page.locator("#chat"), "Start group video call");
    await click(dialog, "Start call");
    await dialog.getByText("Waiting for others").waitFor();
    await click(dialog, "Leave");
    await page.locator("#messages .call-invite").getByText("Join call").waitFor();
    await intact(page);
    await page.context().close();
  },
  async directory() {
    const {page,shot} = await open("directory");
    await pause(page);
    await directoryScenario({page,shot,as,intact});
    await page.context().close();
  },
  async mailchat() {
    const {page,shot} = await open("mailchat");
    await pause(page);
    await as(page,"Lena Brandt");
    await channel(page,"chan_sales");
    const modal = page.locator("#sheet");
    const click = (box,name) => box.getByRole("button",{name,exact:true}).click();
    await click(page.locator("#chips"),"Incoming email");
    const file = await readFile(new URL("../docs/order.eml", import.meta.url));
    await modal.locator('input[type=file]').setInputFiles({name:"order.eml",mimeType:"message/rfc822",buffer:file});
    await page.waitForFunction(()=>document.querySelector("#sheet textarea").value.includes("confirm the order"));
    await click(modal,"Review incoming email");
    await decide(page,"channel-sales@halden.test");
    const messages = page.locator("#messages");
    await messages.getByText("Can you confirm the order?").waitFor();
    await as(page,"Tomas Varga");
    await channel(page,"chan_sales");
    await click(messages,"Reply");
    assert.ok(await modal.isHidden());
    const replies = page.locator("#replies");
    const modes = page.locator("#reply-options");
    await modes.getByText("To marta@oriel.test").waitFor();
    await modes.getByText(/From channel-sales@halden.test/).waitFor();
    await page.fill("#answer","Confirmed for Thursday.");
    await click(modes,"Internal note");
    assert.equal(await page.inputValue("#answer"),"");
    await page.fill("#answer","Prepare paperwork, internal only.");
    await click(modes,"Email reply");
    assert.equal(await page.inputValue("#answer"),"Confirmed for Thursday.");
    await page.press("#answer","Enter");
    await replies.getByText("Delivered",{exact:true}).waitFor();
    await click(modes,"Internal note");
    assert.equal(await page.inputValue("#answer"),"Prepare paperwork, internal only.");
    await click(page.locator("#answer-form"),"Add note");
    await replies.getByText("Prepare paperwork, internal only.").waitFor();
    await replies.getByText("Internal note",{exact:true}).waitFor();
    await click(modes,"Email reply");
    assert.equal(await page.inputValue("#answer"),"");
    const fileSaved = page.waitForEvent("download");
    await click(replies.locator("li[data-msg]",{hasText:"Confirmed for Thursday."}),"Save .eml");
    const eml = await readFile(await (await fileSaved).path(),"utf8");
    assert.match(eml,/In-Reply-To: <om18@oriel\.test>/);
    assert.equal(parseEmail(eml).message,"Confirmed for Thursday.");
    assert.match(eml,/From: channel-sales@halden\.test\r\nTo: marta@oriel\.test/);
    assert.equal(await page.evaluate(()=>desk.P.exchanges.length),1);
    await shot("thread");
    await page.click("#thread-back");
    await page.fill("#say","Send the updated invoice.");
    await page.locator("#say-form button").last().click();
    await click(messages.locator("li[data-msg]",{hasText:"Send the updated invoice."}),"Email this message");
    assert.equal(await modal.getByLabel("Message or instruction").inputValue(),"Send the updated invoice.");
    assert.equal(await modal.getByLabel("From mailbox").inputValue(),"channel-sales@halden.test");
    await modal.getByLabel("Subject").fill("Invoice 18");
    await click(modal,"Review request");
    await decide(page,"channel-sales@halden.test");
    await messages.getByText("Invoice 18",{exact:true}).waitFor();
    await page.waitForFunction(()=>desk.P.exchanges.length===2);
    await as(page,"Sam Idowu");
    assert.equal(await page.evaluate(()=>desk.P.messages.some(m=>m.mail)),false);
    await app(page,"world");
    const world = win(page,"Outside world");
    await click(world,"Mail routing");
    const route = world.locator(".mail-route",{hasText:"channel-sales@halden.test"});
    await route.locator("select").selectOption("in");
    await click(route,"Save");
    await page.waitForFunction(()=>desk.P.routes.find(c=>c.id==="chan_sales")?.mail_mode==="in");
    await shot("routing");
    await as(page,"Lena Brandt");
    await channel(page,"chan_sales");
    await click(messages.locator("li[data-msg]",{hasText:"Can you confirm the order?"}),"Reply");
    await modes.getByText(/closed to outbound mail/).waitFor();
    assert.ok(await page.isDisabled("#answer"));
    await click(modes,"Internal note");
    assert.ok(await page.isEnabled("#answer"));
    await intact(page);
    await page.context().close();
  },
  async inbound() {
    const {page,shot} = await open("inbound");
    await pause(page);
    const click = (box,name) => box.getByRole("button",{name,exact:true}).click();
    const messages = page.locator("#messages"), replies = page.locator("#replies");
    await channel(page,"chan_group_launch");
    await messages.getByText("Can you confirm the date for our customer demo?").waitFor();
    await click(messages,"Reply");
    await page.fill("#answer","The demo is on Friday.");
    await click(page.locator("#answer-form"),"Reply");
    await replies.getByText("Delivered",{exact:true}).waitFor();
    await shot("group-reply");
    await as(page,"Sam Idowu");
    await page.waitForFunction(()=>desk.P.routes.length && desk.P.groups.length);
    const drop = async (address,body,parent="")=>{
      await page.evaluate(({address,body,parent})=>{
        const mail = "From: marta@oriel.test\nTo: "+address+"\nSubject: Briefing\nMessage-ID: <"+body+"@oriel.test>\n"+
          (parent ? "In-Reply-To: <"+parent+">\n" : "")+"\n"+body;
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File([mail],"inbound.eml",{type:"message/rfc822"}));
        document.querySelector("#chat").dispatchEvent(new DragEvent("drop",{dataTransfer}));
      },{address,body,parent});
      const modal = page.locator("#sheet");
      await page.waitForFunction(body=>document.querySelector("#sheet textarea")?.value===body,body);
      assert.equal(await modal.getByLabel("To mailbox").inputValue(),address);
      assert.ok(await modal.getByLabel("To mailbox").isDisabled());
      await click(modal,"Review incoming email");
      await decide(page,address);
      await modal.getByText(/Delivered to/).waitFor();
      await page.keyboard.press("Escape");
    };
    await drop("ada@halden.test","Personal-message");
    await drop("group-launch@halden.test","Group-followup","briefing@oriel.test");
    await drop("channel-sales@halden.test","Channel-message");
    assert.ok(!await page.evaluate(()=>desk.P.messages.some(m=>m.mail) || desk.P.exchanges.length));
    await as(page,"Ada Okafor");
    await channel(page,"chan_mail_ada");
    await messages.getByText("Personal-message").waitFor();
    await click(messages,"Reply");
    await page.fill("#answer","Private answer");
    await page.press("#answer","Enter");
    await replies.getByText("Delivered",{exact:true}).waitFor();
    await page.locator("#reply-options").getByText(/From ada@halden.test/).waitFor();
    await shot("personal-reply");
    await as(page,"Tomas Varga");
    await channel(page,"chan_sales");
    await messages.getByText("Channel-message").waitFor();
    await channel(page,"chan_group_launch");
    await click(messages,"Reply");
    await replies.getByText("Group-followup").waitFor();
    assert.equal(await replies.locator("li[data-msg]").count(),3);
    assert.ok(!await page.evaluate(()=>desk.P.messages.some(m=>m.channel==="chan_mail_ada")));
    await intact(page);
    await page.context().close();
  },
  async scopes() {
    const {page,shot} = await open("scopes");
    await pause(page);
    await app(page,"rules");
    const w = win(page,"Policy"), sheet = page.locator("#sheet");
    const click = (box,name) => box.getByRole("button",{name,exact:true}).click();
    await w.getByRole("tab",{name:"Groups & OUs"}).click();
    const picker = w.getByLabel("Group or organizational unit");
    const policy = async (value,name,group,block)=>{
      await picker.selectOption(value);
      await click(w,"Edit policy for "+name);
      await sheet.getByLabel(/^Block email/).setChecked(block);
      await click(sheet,group ? "Save group policy" : "Save OU policy");
      await sheet.waitFor({state:"hidden"});
      await page.waitForFunction(({value,group,block})=>
        (group ? desk.P.groups : desk.P.units).find(o=>o.id===value)?.mail_blocked===block,{value,group,block});
    };
    await policy("ou_commercial","Commercial",false,true);
    await policy("group_launch","Product launch",true,true);
    const tomas = w.locator('[data-person="person_tomas"]');
    await tomas.getByText("Email blocked by Commercial, Product launch").waitFor();
    await shot("overlap");
    await policy("group_launch","Product launch",true,false);
    await picker.selectOption("group_launch");
    await tomas.getByText("Email blocked by Commercial",{exact:true}).waitFor();
    await as(page,"Tomas Varga");
    assert.equal(await w.getByRole("button",{name:/Edit policy for/}).count(),0);
    await channel(page,"chan_group_launch");
    await click(page.locator("#messages"),"Reply");
    await page.locator("#reply-options").getByText(/Email is restricted/).waitFor();
    assert.ok(await page.isDisabled("#answer"));
    assert.equal(await page.locator("#replies").getByText("Save .eml").count(),0);
    await click(page.locator("#reply-options"),"Internal note");
    await page.fill("#answer","Ask Marketing to confirm.");
    await page.press("#answer","Enter");
    await page.locator("#replies").getByText("Ask Marketing to confirm.").waitFor();
    await intact(page);
    await page.context().close();
  },
  async practice() {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(new URL("?practice", url).href);
    await page.getByRole("button", { name: "Run all 84" }).click({ timeout: 90_000 });
    const result = page.locator("#practice[data-result]");
    await result.waitFor({ timeout: 720_000 });
    const status = await page.locator("#practice [role=status]").innerText();
    assert.equal(await result.getAttribute("data-result"), "passed", status);
    assert.equal(await page.locator("[data-verified]").count(), 84);
    assert.ok(await page.evaluate(() => !desk.P.objects.durable && !desk.story.begun));
    assert.deepEqual(await page.evaluate(async () => (await indexedDB.databases()).map((x) => x.name)), []);
    const download = page.waitForEvent("download");
    await page.getByText("Download receipts").click();
    const receipts = JSON.parse(await readFile(await (await download).path(), "utf8"));
    assert.equal(new Set(receipts.map((x) => x.id)).size, 84);
    assert.ok(receipts.every((x) => x.receipt.slot > 0 && x.receipt.id.startsWith("cmd_")));
    assert.deepEqual(errors, []);
    if (shots) await page.screenshot({ path: shots + "/practice.png" });
    await context.close();
  },

  async outside() {
    const {page, shot} = await open("outside");
    await pause(page);
    await app(page,"world");
    const w=win(page,"Outside world"), click=(name)=>w.getByRole("button",{name,exact:true}).click();
    await click("Review request");
    await decide(page,"You can do this");
    await click("Deliver");
    await click("Simulate reply");
    await w.getByText("Answered",{exact:true}).waitFor();
    await shot("mail");
    await click("Bank & payroll");
    await as(page,"Mei Tanaka");
    await click("Prepare");
    await w.getByText("Prepared",{exact:true}).waitFor();
    await click("Release instruction");
    await page.locator("#check").getByText("A rule stops you doing this").waitFor();
    await page.keyboard.press("Escape");
    await as(page,"Victoria Hale");
    await click("Release instruction");
    await decide(page,"You can do this");
    await click("Lose bank reply");
    await click("Look up original");
    await click("Post settlement");
    await click("Reconcile");
    await w.getByText("Reconciled",{exact:true}).waitFor();
    await shot("payroll");
    await click("Prepare tax filing");
    await decide(page,"You can do this");
    await w.getByText("Prepared",{exact:true}).waitFor();
    await as(page,"Ada Okafor");
    await w.getByText(/bank feed is restricted/).waitFor();
    await click("Activity");
    assert.equal(await w.getByText("Answered").count(),0);
    await click("Journeys");
    assert.equal(await w.getByText("Open company rehearsal", { exact:false }).getAttribute("href"), "?practice");
    await click("Operations");
    await w.getByLabel("Department operation").selectOption("68");
    await click("Review request");
    await decide(page, "You can do this");
    await w.getByText("Waiting for Victoria to sign").waitFor();
    await as(page, "Victoria Hale");
    await click("Sign intent");
    await decide(page, "You can do this");
    await as(page, "Ada Okafor");
    await click("Deliver");
    await w.getByText(/197 released/).waitFor();
    await intact(page);
    await page.context().close();
  },
  async recurring() {
    const { page } = await open("recurring");
    await pause(page);
    await app(page, "forge");
    const w = win(page, "Forge");
    await w.getByText("Assignments", { exact: true }).click();
    await w.getByLabel("Destination").selectOption("chan_everyone");
    await w.getByLabel("Message", { exact: true }).fill("Quarterly roadmap check");
    await w.getByLabel("Repeat").selectOption("60");
    await w.getByLabel("Runs").fill("3");
    await w.getByText("Review schedule").click();
    await decide(page, "Sign intent");
    const left = (n) => page.waitForFunction((n) => desk.P.jobs[0]?.remaining === n, n, { timeout: 90000 });
    await left(2);
    await page.reload();
    await up(page);
    await pause(page);
    await left(1);
    await app(page, "forge");
    await w.getByText("Assignments", { exact: true }).click();
    await w.getByText("Cancel assignment").click();
    await w.getByText(/Cancelled/).waitFor();
    await w.locator('[data-key^="origin-job_"]').click();
    await page.locator("#origin").getByText("Victoria Hale signed an assignment").waitFor();
    await page.locator("#origin").getByText("Victoria Hale stopped a schedule").waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => desk.P.messages.filter((m) => m.text === "Quarterly roadmap check" && m.author === "agent_wren").length), 2);
    await page.getByLabel("Search chat and artifacts").click();
    await page.getByLabel("Search accessible content").fill("Quarterly roadmap");
    assert.equal(await page.locator("#sheet .result").count(), 2);
    await intact(page);
    await page.context().close();
  },

  async forge() {
    const { page, shot } = await open("forge");
    await pause(page);
    await app(page, "forge");
    const w = win(page, "Forge");
    await w.getByText("Start a branch").click();
    await w.getByText("Delegate commit and build").click();
    await decide(page, "Sign intent");
    await w.getByText("Passed · 1 build", { exact: true }).waitFor({ timeout: 75000 });
    await w.getByText("Approval required · New → Approved").waitFor();
    await shot("proposal");
    await as(page, "Sam Idowu");
    await w.getByText("Merge to main").click();
    await decide(page, "You can do this");
    await w.getByText("Review draft").click();
    const requests = win(page, "Requests");
    await requests.getByRole("button", { name: "Publish" }).click();
    await decide(page, "You can do this");
    await requests.getByText("New request", { exact: true }).click();
    await requests.getByLabel("Request", { exact: true }).fill("Book induction");
    await requests.getByLabel("Lead").selectOption("person_nadia");
    await requests.getByLabel("Due").fill("2027-06-24");
    await requests.getByText("Add request", { exact: true }).click();
    await requests.getByText("Book induction", { exact: true }).waitFor();
    await requests.getByText("New request", { exact: true }).click();
    await requests.getByLabel("Request", { exact: true }).fill("Audit access");
    await requests.getByLabel("Lead").selectOption("person_sam");
    await requests.getByLabel("Due").fill("2027-06-25");
    await requests.getByText("Delegate this record").click();
    await requests.getByText("Review assignment").click();
    await decide(page, "Audit access");
    await requests.getByText("Audit access", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => desk.P.records.find((r) => r.title === "Audit access").made_by), "agent_hex");
    await intact(page);
    await page.context().close();
  },

  async recruiting() {
    const { page, shot } = await open("recruiting");
    await pause(page);
    await as(page, "Nadia Haddad");
    await app(page, "app_hr");
    const w = win(page, "People");
    await w.getByRole("tab", { name: "Hiring" }).click();
    await w.locator(".card", { hasText: "Payroll analyst" }).getByText("List publicly").click();
    await decide(page, "You can do this");
    await w.getByText("Withdraw listing").waitFor();
    await w.getByText("Export job board").click();
    await page.locator("#sheet").getByLabel("Where to send applications").fill("jobs@example.org");
    const file = page.waitForEvent("download");
    await page.getByText("Download HTML").click();
    const outside = await page.context().browser().newPage();
    const html = await readFile(await (await file).path(), "utf8");
    assert.doesNotMatch(html, /Backfill|rec_seed|person_nadia|morgan@example/);
    await outside.setContent(html);
    await outside.getByText("Apply for this position").click();
    await outside.getByLabel("Full name").fill("River Moss");
    await outside.getByLabel("Email").fill("river@example.org");
    await outside.getByLabel("Skills").fill("Multinational payroll");
    const submission = outside.waitForEvent("download");
    await outside.getByText("Download application").click();
    const path = await (await submission).path();
    await page.keyboard.press("Escape");
    await w.getByRole("tab", { name: "Candidates" }).click();
    await w.locator("input[type=file]").setInputFiles(path);
    await w.getByText("Add candidate", { exact: true }).click();
    const card = w.locator(".card", { hasText: "River Moss" });
    await card.waitFor();
    await w.getByLabel("Search all fields").fill("River");
    assert.equal(await w.locator(".card").count(), 1);
    await card.getByText("Edit", { exact: true }).click();
    await w.getByLabel("Evidence against criteria").fill("Two years running payroll");
    await w.getByText("Save changes").click();
    await card.getByText("Two years running payroll").waitFor();
    await card.getByText("Shortlist").click();
    await card.getByText("Schedule interview").waitFor();
    await shot("shortlist");
    await card.getByText("Edit", { exact: true }).click();
    await w.locator("#app_hr-interviewer").selectOption("person_grace");
    await w.locator("#app_hr-interview").fill("2027-03-10");
    await w.locator("#app_hr-time").fill("14:00 GMT");
    await w.locator("#app_hr-terms").fill("Private offer terms");
    await w.getByText("Save changes").click();
    await card.getByText("14:00 GMT").waitFor();
    await card.getByText("Schedule interview").click();
    await card.getByText("Recommend offer").waitFor();
    await as(page, "Grace Lindqvist");
    await w.getByRole("tab", { name: /Reviews/ }).click();
    await w.getByText("River Moss", { exact: true }).waitFor();
    assert.doesNotMatch(await w.innerText(), /Private offer terms|river@example/);
    await w.getByLabel("Your feedback").fill("Demonstrated payroll reconciliation");
    await w.getByText("Submit response").click();
    await w.getByText("Demonstrated payroll reconciliation").waitFor();
    await as(page, "Nadia Haddad");
    await w.getByRole("tab", { name: "Candidates" }).click();
    await card.getByText("Demonstrated payroll reconciliation").waitFor();
    await card.getByText("Recommend offer").click();
    await card.getByText("Approve offer").waitFor();
    await as(page, "Victoria Hale");
    await card.getByText("Approve offer").click();
    await decide(page, "Private offer terms");
    await card.getByText("Record acceptance").waitFor();
    await as(page, "Nadia Haddad");
    await card.getByText("Record acceptance").click();
    await card.getByText("Start onboarding").click();
    assert.equal(await w.locator("#app_hr-position").inputValue(), "Payroll analyst");
    await w.locator("#app_hr-start").fill("2027-04-05");
    await w.locator("#app_hr-manager").selectOption("person_grace");
    await w.getByText("Add employee", { exact: true }).click();
    await card.getByText("Confirm setup").waitFor();
    await intact(page);
    await outside.context().close();
    await page.context().close();
  },

  async employment() {
    const { page, shot } = await open("employment");
    await pause(page);
    const nadia = "Nadia Haddad", sam = "Sam Idowu", victoria = "Victoria Hale";
    const name = "Mina Farahani";
    const w = win(page, "People");
    page.setDefaultTimeout(20000);
    const tab = (name) => w.getByRole("tab", { name, exact: true }).click();
    const button = (box, name) => box.getByRole("button", { name, exact: true });
    const fill = async (entries) => {
      for (const [key, val] of Object.entries(entries)) {
        const input = w.locator("#app_hr-" + key);
        if (await input.evaluate((e) => e.tagName === "SELECT")) await input.selectOption(val);
        else await input.fill(val);
      }
    };
    const reference = async () => {
      await button(card, "Show directory reference").click();
      const id = await page.locator("#sheet").getByLabel("Record ID").inputValue();
      await page.keyboard.press("Escape");
      return id;
    };
    const profile = async (action, id) => {
      await button(w, action).click();
      await page.locator("#sheet input").fill(id);
      await button(page.locator("#sheet"), "Review change").click();
      await decide(page, "You can do this");
    };
    await as(page, nadia);
    await app(page, "app_hr");
    await tab("Hiring");
    await button(w, "New role").click();
    await fill({ title:"Platform engineer", team:"Engineering", level:"Mid", start:"2027-03-01", location:"Remote",
      description:"Own availability", criteria:"Incident management" });
    await button(w, "Add role").click();
    const opening = w.locator(".card", { hasText:"Platform engineer" });
    await opening.waitFor();
    await as(page, victoria);
    await button(opening, "Approve opening").click();
    await decide(page, "You can do this");
    await as(page, nadia);
    await button(opening, "List publicly").click();
    await decide(page, "You can do this");
    await button(opening, "Open public site").click();
    const world = win(page, "Outside world");
    await world.getByText("Apply for this role").click();
    await world.getByLabel("Full name").fill(name);
    await world.getByLabel("Contact email").fill("mina@isola.test");
    await button(world, "Review submission").click();
    await decide(page, "You can do this");
    await button(world, "Review application").click();
    await decide(page, "You can do this");
    await world.getByText("Imported", { exact:true }).waitFor();
    await button(world, "Close Outside world").click();
    await tab("Candidates");
    const card = w.locator(".card", { hasText:name });
    const step = (s) => button(card, s).click();
    await step("Edit");
    await fill({ screening:"Meets criteria", interview:"2027-02-15", time:"12 UTC", interviewer:"person_grace",
      feedback:"Diagnosed a complex outage", terms:"Start March 1" });
    await button(w,"Save changes").click();
    await card.getByText("Meets criteria").waitFor();
    for (const s of ["Shortlist", "Schedule interview", "Recommend offer"]) await step(s);
    await button(card, "Approve offer").waitFor();
    await as(page, victoria);
    await step("Approve offer");
    await decide(page, "You can do this");
    await as(page, nadia);
    await step("Record acceptance");
    await step("Start onboarding");
    await fill({ start:"2027-03-01", manager:"person_grace", buddy:"person_ada", equipment:"Laptop HR-031" });
    await button(w,"Add employee").click();
    const employee = await reference();
    await as(page,sam);
    await tab("Directory");
    await profile("Grant Engineering access", employee);
    const identity = w.locator(".badge", { hasText:name });
    await identity.getByText("Platform engineer").waitFor();
    await as(page,nadia);
    await tab("Onboarding");
    await step("Edit");
    await fill({ accounts:"Mailbox provisioned", checkin:"Orientation complete" });
    await button(w, "Save changes").click();
    await card.getByText("Orientation complete").waitFor();
    await step("Confirm setup");
    await step("Complete onboarding");
    await step("Set goals");
    await fill({ due:"2027-04-30", goals:"Availability", reflection:"Launched on call", feedback:"Meets goals", rating:"Exceeds", next:"Mentor an engineer" });
    await button(w, "Add review").click();
    await step("Record reflection");
    await step("Submit assessment");
    await button(card,"Sign off").waitFor();
    await as(page,victoria);
    await step("Sign off");
    await decide(page, "You can do this");
    await as(page,nadia);
    await step("Record discussion");
    const review = await reference();
    await as(page,victoria);
    await tab("Directory");
    await profile("Promote to lead", review);
    await page.locator("#check").waitFor({ state:"hidden" });
    await identity.getByText("Engineering lead").waitFor();
    await identity.getByText(/Approves up to \$5,000/).waitFor();
    await shot("lead");
    await as(page,sam);
    await button(identity, "End access").click();
    await button(page.locator("#sheet"), "Permanently end access").click();
    await identity.getByText("Access ended").waitFor();
    await intact(page);
    await page.context().close();
  },

  async chrome() {
    const { page, shot } = await open("chrome");
    await pause(page);
    await app(page, "rules");
    const rules = win(page, "Policy"), tab = rules.getByRole("tab", { name: "Chrome" });
    await tab.click();
    await rules.getByText("Allowed sites").waitFor();
    assert.equal(await rules.locator("textarea").count(), 0);
    await as(page, "Sam Idowu");
    await rules.getByLabel("Allowed sites").fill("example.org");
    await rules.getByRole("button", { name: "Review changes" }).click();
    await decide(page, "You can do this");
    await rules.getByText(/Managed by .*Version 2/).waitFor();
    await shot("policy");
    await rules.getByRole("button", { name: "Close Policy" }).click();
    await app(page, "chrome");
    const chrome = win(page, "Chrome");
    // Only Chromium's HTTP request inside the guest signals ready.
    await chrome.locator('.chrome-screen[data-ready="true"] canvas').waitFor({ timeout: 180_000 });
    await page.waitForTimeout(2500);
    await shot("desktop");
    await as(page, "Ada Okafor");
    await page.waitForFunction(() => !document.querySelector(".chrome-screen canvas"));
    await chrome.getByRole("button", { name: "Close Chrome" }).click();
    await page.reload();
    await up(page);
    await page.waitForFunction(() => desk.P.chrome?.version === 2);
    assert.deepEqual(await page.evaluate(() => desk.P.chrome.sites), ["example.org"]);
    await intact(page);
    await page.context().close();
  },

  async story() {
    const { page, ms, shot } = await open("story");
    await page.waitForFunction(() => desk.story.done, null, { timeout: 70_000 });
    await thread(page);
    const said = await page.locator("#replies").textContent();
    assert.match(said, /I tried a few things that should fail, and they did/);
    assert.match(said, /agent\.never_publishes/);
    assert.equal(await page.locator("#messages > li[data-msg]").count(), 2); // the agents' work is in one thread, not in the channel
    await shot("ready");
    // Change it by asking in the thread, then publish as someone who may.
    await page.fill("#answer", "Add a delivery address");
    await page.click("#answer-form button");
    await page.locator("#replies").getByText("Added Delivery address as an optional text field. That's draft 3.").waitFor();
    const draft = win(page, "Starter kits");
    await draft.getByLabel("Delivery address").waitFor();
    await as(page, "Nadia Haddad");
    await draft.getByRole("button", { name: "Publish" }).click();
    await page.locator("#check").getByText("A rule stops you doing this").waitFor();
    await shot("blocked");
    await refusedCheck(page, /app\.no_self_publish\)\. Sam Idowu or Victoria Hale could/);
    await as(page, "Victoria Hale");
    // Her chief of staff has it waiting for her.
    await channel(page, "chan_wren");
    await page.locator("#messages .about", { hasText: "Starter kits" }).getByRole("button", { name: "Publish" }).click();
    await decide(page, "You can do this");
    await live(page, "app_kits");
    // A small kit is approved by a rule. The big one comes to Victoria.
    const ask = page.locator("#messages .about", { hasText: "Jonas Weil" });
    await ask.getByRole("button", { name: "Approve" }).waitFor();
    await shot("asked");
    await ask.getByRole("button", { name: "Approve" }).click();
    await page.locator("#check").getByText("Up to $1,500 would go through by itself").waitFor();
    await shot("checks");
    await decide(page);
    const kits = win(page, "Starter kits"), card = kits.locator(".card", { hasText: "Jonas Weil" }), small = kits.locator(".card", { hasText: "Priya Raman" });
    if (!(await kits.count())) await app(page, "app_kits");
    await card.getByRole("button", { name: "Raise a purchase order" }).waitFor();
    await small.getByText("approved by a rule").waitFor();
    await small.locator(".origin.rule").click();
    await page.locator("#origin").getByText("Approved by rule: Priya Raman, at Ada’s assistant's request").waitFor();
    await shot("live");
    await page.keyboard.press("Escape");
    await card.getByRole("button", { name: "Raise a purchase order" }).click();
    const orders = win(page, "Purchase orders");
    assert.deepEqual([await orders.getByLabel("Vendor").inputValue(), await orders.getByLabel("Amount").inputValue()], ["Copperline IT", "12400.00"]);
    await orders.getByRole("button", { name: "Request order" }).click();
    await orders.locator("li", { hasText: "Copperline IT" }).waitFor();
    await page.waitForFunction(() => desk.P.commands.has("cmd_storyb04"));
    await page.waitForTimeout(1500);
    // A reload brings everything back from the log, and the story doesn't repeat itself.
    const count = await page.evaluate(() => desk.P.messages.length), t = Date.now();
    await page.reload();
    await up(page);
    const back = Date.now() - t;
    await page.waitForTimeout(4000);
    assert.equal(await page.evaluate(() => desk.P.messages.length), count);
    await live(page, "app_kits");
    await intact(page);
    const [n, list] = await page.evaluate(async () => { const t = performance.now(); for (let i = 0; i < 10; i++) await desk.P.client.query(desk.P.who.person_victoria, "desk/us", "desk.records"); return [desk.P.records.length, Math.round((performance.now() - t) / 10)]; });
    await page.context().close();
    return `${n} records listed in ${list} ms; opened in ${ms} ms, reload ${back} ms`;
  },

  async rules() {
    const { page, shot } = await open("rules");
    await pause(page);
    await app(page, "app_crm");
    const deals = win(page, "Deals");
    await deals.locator(".card").nth(6).waitFor();
    await shot("deals");
    await as(page, "Tomas Varga");
    const own = deals.locator(".card", { hasText: "Northgate Rail" });
    await own.getByRole("button", { name: "Sign off" }).click();
    await refusedCheck(page, /record\.no_self_approval\)\. Victoria Hale could/);
    await as(page, "Ada Okafor");
    await deals.getByText("Ada Okafor can't see any deal records here").waitFor();
    await deals.getByRole("button", { name: "New deal" }).click();
    for (const [l, v] of [["Company", "Mine"], ["Contact", "Me"], ["Value", "5"], ["Expected close", "2027-02-01"]]) await deals.getByLabel(l).fill(v);
    await deals.getByRole("button", { name: "Add deal" }).click();
    await refused(deals, /Only Sales adds deals \(crm\.sales_only\)/);

    // Orders: ask, fail to approve your own, then have someone else approve it.
    await app(page, "orders");
    const orders = win(page, "Purchase orders");
    for (const [l, v] of [["Vendor", "Hetzner"], ["What it's for", "Build machines"], ["Amount", "4,800.00"]]) await orders.getByLabel(l).fill(v);
    await orders.getByRole("button", { name: "Request order" }).click();
    const row = orders.locator("li", { hasText: "Hetzner" });
    await row.getByRole("button", { name: "Approve" }).click();
    await refusedCheck(page, "Grace Lindqvist, Ravi Menon or Victoria Hale could");
    await as(page, "Mei Tanaka");
    await row.waitFor();
    await as(page, "Grace Lindqvist");
    // From abroad, no. Back in the office, yes.
    const where = async (name) => { await page.click("#me"); await page.locator("#people").getByRole("button", { name }).click(); await page.keyboard.press("Escape"); };
    await where("Travelling abroad");
    await row.getByRole("button", { name: "Approve" }).click();
    await refusedCheck(page, /place\.sign_off/);
    await where("In the office");
    await row.getByRole("button", { name: "Approve" }).click();
    await decide(page, "You can do this");
    await row.getByText("approved by Grace Lindqvist").waitFor();
    await as(page, "Mei Tanaka");
    await orders.getByText("9100 Open commitments").waitFor();
    await shot("orders");
    await as(page, "Ada Okafor");
    await row.getByText("Confirm delivery").click();
    await row.getByText("Received").waitFor();
    await as(page, "Mei Tanaka");
    await orders.getByLabel("Search orders").fill("Ada Okafor");
    await orders.getByLabel("Order status").selectOption("Received");
    await row.getByText("Match invoice").click();
    const modal = page.locator("#sheet");
    await modal.getByLabel("Invoice reference").fill("DC-210");
    await modal.getByLabel("Invoice total").fill("4800");
    await modal.getByText("Match and release commitment").click();
    await modal.waitFor({ state: "hidden" });
    await orders.getByLabel("Order status").selectOption("Matched");
    await row.getByText("Matched · DC-210").waitFor();

    // End someone's access in the people app, and it's gone from every app.
    await as(page, "Sam Idowu");
    await app(page, "app_hr");
    const people = win(page, "People");
    await shot("people");
    await people.locator(".badge", { hasText: "Grace Lindqvist" }).getByRole("button", { name: "End access" }).click();
    await page.locator("#sheet").getByRole("button", { name: "Permanently end access" }).click();
    await people.locator(".badge.gone", { hasText: "Grace Lindqvist" }).waitFor();
    await as(page, "Grace Lindqvist");
    await page.waitForTimeout(5000); // if another node owns the chat, it hears within 5 seconds (section 5.1)
    await page.locator("#messages").getByText("Grace Lindqvist's access has ended").waitFor();
    assert.equal(await page.evaluate(() => desk.P.client.command(desk.P.who.person_grace, "desk/us", "desk.open_dm", { person: "person_ada" }).then((r) => r.code)), "unauthenticated");
    await as(page, "Nadia Haddad");
    await people.getByRole("tab", { name: "Time away" }).click();
    await people.locator(".lane").nth(3).waitFor();
    await shot("away");
    await intact(page);
    await page.context().close();
  },

  async engine() {
    const { page, shot } = await open("engine");
    await pause(page);
    await app(page, "engine");
    const engine = win(page, "Engine room");
    await engine.getByText("Tables match").first().waitFor();
    await shot("engine");
    const was = await page.evaluate(() => desk.P.nodes.find((n) => n.cell("desk/us")?.fresh).id);
    await page.locator(`#${was}`).getByRole("button", { name: "Cut power" }).click();
    await app(page, "shop");
    const shop = win(page, "App store");
    const t = Date.now();
    await shop.locator(".tile", { hasText: "Room booking" }).getByRole("button", { name: "Publish" }).click();
    await decide(page, "You can do this");
    await refused(shop, "Not saved yet");
    await shot("outage");
    await live(page, "app_rooms");
    const outage = Date.now() - t;
    await page.locator(`#${was}`).getByRole("button", { name: "Start" }).click();
    await engine.getByText("Tables match").first().waitFor();
    await engine.getByLabel("Lose the reply").check();
    await app(page, "app_rooms");
    const rooms = win(page, "Room booking");
    await rooms.getByRole("button", { name: "New booking" }).click();
    await rooms.getByLabel("What for").fill("Board dinner");
    await rooms.locator("#app_rooms-room").selectOption("Harbor");
    await rooms.locator("#app_rooms-on").fill(await page.evaluate(() => { const d = new Date(Date.now() + 9e8); return d.toLocaleDateString("en-CA"); }));
    await rooms.locator("#app_rooms-time").selectOption("Midday");
    await rooms.getByRole("button", { name: "Add booking" }).click();
    await rooms.locator(".lane", { hasText: "Board dinner" }).waitFor();
    assert.equal(await rooms.locator(".lane").count(), 1);
    // Stop an agent.
    await app(page, "pulse");
    const pulse = win(page, "Resources");
    await pulse.locator("tr", { hasText: "App tester" }).getByRole("button", { name: "Stop" }).click();
    await pulse.locator("tr.gone", { hasText: "App tester" }).waitFor();
    await shot("numbers");
    await intact(page);
    await page.context().close();
    return `takeover ${outage} ms`;
  },

  async chat() {
    const { page, shot } = await open("chat");
    await pause(page);
    await page.click("#widen");
    await shot("wide");
    await channel(page, "chan_wren");
    await page.fill("#say", "What needs me?");
    await page.keyboard.press("Enter");
    await page.locator("#messages .about", { hasText: "Northgate Rail" }).waitFor();
    await page.fill("#say", "Who's near their budget?");
    await page.keyboard.press("Enter");
    await page.getByText(/Search rebuild: 94%, with .* The most went on tokens/).waitFor();
    await page.fill("#say", "Make a deck about hiring in Lisbon");
    await page.keyboard.press("Enter");
    await win(page, "Artifacts").getByRole("heading", { name: "Hiring in Lisbon" }).first().waitFor();
    // Nobody else can see that channel, or what's in it.
    await as(page, "Lena Brandt");
    await page.waitForFunction(() => desk.P.channels.length && desk.P.artifacts.length);
    const mine = await page.evaluate(() => [desk.P.channels.map((c) => c.id), desk.P.artifacts.map((a) => a.id), desk.P.messages.filter((m) => m.channel === "chan_wren").length]);
    assert.deepEqual(mine, [["chan_dmlena_tomas", "chan_dot", "chan_everyone", "chan_requests", "chan_sales"], ["art_agents"], 0]);
    // Start a conversation, and answer it as the other person.
    if (await page.locator("#channels").isHidden()) await page.click("#pick-channel");
    await page.locator("#channels select").selectOption("person_mei");
    await page.locator("#chat-title", { hasText: "Mei Tanaka" }).waitFor();
    await page.fill("#say", "Is Pell & Harrow in the forecast?");
    await page.keyboard.press("Enter");
    await as(page, "Mei Tanaka");
    await channel(page, "chan_dmlena_mei");
    const said = page.locator("#messages > li", { hasText: "in the forecast" });
    await said.hover();
    await said.getByRole("button", { name: "Reply in thread" }).click();
    await page.fill("#answer", "Not until it's signed.");
    await page.keyboard.press("Enter");
    await page.locator("#replies").getByText("Not until it's signed.").waitFor();
    await page.locator("#messages").getByText("1 reply").waitFor();
    await shot("thread");
    // Lena's small spend is approved by a rule, and she can't see why anyone else's was.
    await intact(page);
    await page.context().close();
  },

  async policy() {
    const { page, shot } = await open("policy");
    await pause(page);
    await app(page, "rules");
    const map = win(page, "Policy");
    await map.locator(".gnode.rule").nth(5).waitFor();
    assert.ok(await page.evaluate(() => document.querySelectorAll(".wires path").length > 8));
    await shot("map");
    await map.locator('[data-key="rule-record.no_self_approval"]').click();
    await map.getByText("The rule itself, in Cedar").click();
    await map.getByText("resource.owner == principal").first().waitFor();
    await shot("rule");
    await map.locator('[data-key="rule-record.no_self_approval"]').click();
    assert.ok(await map.locator(".gnode.rule").count() > 45);
    for (const team of ["pending", "marketing"]) await map.locator('[data-key="who-' + team + '"]').waitFor();
    await shot("all");
    await map.getByRole("tab", { name: "Limits" }).click();
    await map.getByText("Changes per second").waitFor();
    await shot("limits");

    // Budgets: finance can't set its own, and an agent stops when its project runs out.
    await as(page, "Mei Tanaka");
    await app(page, "pulse");
    const res = win(page, "Resources"), row = (name) => res.locator(".budgets li", { hasText: name });
    await row("Search rebuild").getByText("94%").waitFor();
    await shot("budgets");
    const set = async (name, n) => { await row(name).getByRole("button", { name: "Set budget" }).click(); await row(name).locator("input").fill(n); await row(name).getByRole("button", { name: "Save" }).click(); };
    await set("Finance general", "900");
    await refused(res, /budget\.not_your_own/);
    await set("Starter kits", "9000");
    await row("Starter kits").getByText("Over budget").waitFor();
    await page.evaluate(() => { desk.story.paused = false; });
    await page.waitForFunction(() => desk.P.messages.some((m) => /can't pay for any more work \(budget\.work\)/.test(m.text)), null, { timeout: 60_000 });
    await set("Starter kits", "40,000");
    await page.waitForFunction(() => desk.P.apps.some((a) => a.id === "app_kits"), null, { timeout: 60_000 });
    for (const t of ["Approved", "Tokens", "Memory", "Compute", "Storage"]) { await res.getByRole("tab", { name: t }).click(); await res.getByRole("heading", { name: /^\$.* spent on/ }).waitFor(); if (t === "Tokens") await shot("tokens"); }
    await res.getByRole("tab", { name: "Everything" }).click();
    await res.getByRole("heading", { name: /^\$.* spent of \$/ }).waitFor();
    await res.getByRole("button", { name: "By team" }).click();
    await row("Engineering").locator(".name").click();
    await shot("team");
    await intact(page);
    await page.context().close();
  },

  async artifacts() {
    const { page, shot } = await open("artifacts");
    await pause(page);
    await app(page, "artifacts");
    const w = win(page, "Artifacts"), pick = (id) => w.locator(`aside [data-key="${id}"]`).click();
    await pick("art_onboarding");
    // Accept what an agent suggested, then change something by hand.
    await w.locator(".proposal").first().getByRole("button", { name: "Accept" }).click();
    await w.locator(".block > .text").getByText("The paperwork is done before they arrive").waitFor();
    await page.waitForFunction(() => document.querySelectorAll(".paper .proposal").length === 1);
    await w.locator(".proposal").first().getByRole("button", { name: "Turn down" }).click();
    await w.locator(".proposal").waitFor({ state: "detached" });
    await w.getByText("Three people join us on").click();
    await w.locator("textarea").fill("Three people join us on **11 January**, <b>all</b> in Lisbon.");
    await w.getByRole("button", { name: "Save" }).click();
    await w.getByText("<b>all</b> in Lisbon").waitFor(); // text stays text
    await w.getByRole("button", { name: "Suggest a summary" }).click();
    await w.locator(".proposal", { hasText: "In short:" }).waitFor();
    await shot("doc");
    await w.locator(".block .origin").nth(1).click();
    await page.locator("#origin li").nth(1).waitFor();
    await shot("history");
    await page.keyboard.press("Escape");
    await w.getByRole("button", { name: "Turn it into slides" }).click();
    await w.getByRole("heading", { name: "Welcoming January's new starters, in slides" }).waitFor();
    await shot("slides");
    await pick("art_hiring");
    await w.locator(".proposal").getByRole("button", { name: "Accept" }).click();
    await w.locator('[data-key="C6"]', { hasText: "523,000" }).waitFor();
    await w.locator('[data-key="C2"]').click();
    await w.locator('[data-key="cell"]').fill("155000");
    await page.keyboard.press("Enter");
    await w.locator('[data-key="C6"]', { hasText: "533,000" }).waitFor();
    await shot("sheet");
    await pick("art_agents");
    await w.locator(".widget .huge").first().waitFor();
    await shot("dashboard");
    await w.locator('aside [data-key="new"]').click();
    await w.getByLabel("Title", { exact: true }).fill("Weekly team notes");
    await w.getByLabel("Who can work on it").selectOption("chan_everyone");
    await w.getByText("Delegate a recurring template").click();
    await w.getByLabel("Repeat").selectOption("604800");
    await w.getByText("Review assignment").click();
    await decide(page, "Sign intent");
    await w.locator("aside button", { hasText: "Weekly team notes" }).waitFor();
    assert.equal(await page.evaluate(() => desk.P.artifacts.find((a) => a.title === "Weekly team notes").blocks[0].by), "agent_wren");
    await intact(page);
    await page.context().close();
  },

  /** A first visit: every step of the walkthrough, on a big screen and a small one. */
  async tour() {
    for (const size of [{ width: 1440, height: 900 }, { width: 375, height: 760 }]) {
      const { page, shot } = await open(`tour${size.width}`, size, true);
      const card = page.locator("#tour"), title = (t) => card.getByRole("heading", { name: t }).waitFor(), next = () => card.locator('[data-key="next"]').click();
      // The ring slides into place, so this waits until it has settled.
      const fits = () => page.waitForFunction(() => {
        const c = document.querySelector("#tour").getBoundingClientRect(), r = document.querySelector("#ring").getBoundingClientRect();
        return c.left >= 0 && c.top >= 0 && c.right <= innerWidth && c.bottom <= innerHeight && r.width > 100 && r.height > 100 && document.documentElement.scrollWidth <= innerWidth;
      }, null, { timeout: 3000 });
      await title("Welcome to IntentOS");
      assert.equal(await page.evaluate(() => desk.story.begun), false);
      await shot("0");
      await next();
      await title("It starts with a request");
      await page.locator("#replies").getByText("I've split it into three tasks").waitFor();
      await page.waitForTimeout(300);
      assert.ok(await page.evaluate(() => { const m = document.querySelector("#replies"); return m.scrollHeight - m.scrollTop - m.clientHeight < 60; }));
      await fits(); await shot("1");
      await next();
      await title("An agent writes the app");
      await win(page, "Starter kits").waitFor();
      await page.waitForTimeout(300);
      await fits(); await shot("2");
      await card.getByRole("button", { name: "See what the agent wrote" }).click();
      await page.locator("#sheet").getByText("What it didn't have to write").waitFor();
      await page.keyboard.press("Escape");
      await next();
      await title("Apps that do real work");
      await win(page, "Bug hunt").waitFor();
      await page.waitForTimeout(300);
      await fits(); await shot("2b");
      await card.getByRole("button", { name: "Hand it to Release analyst" }).click();
      await win(page, "Bug hunt").locator(".status", { hasText: "The repair passes all 8 tests" }).waitFor();
      await fits(); await shot("2c");
      await next();
      await title("Everyone has an identity");
      await win(page, "People").getByText("App builder").first().waitFor();
      await page.waitForTimeout(300);
      await fits(); await shot("3");
      await next();
      await title("Policy decides, not the app");
      await win(page, "Deals").waitFor();
      await shot("4a");
      await card.getByRole("button", { name: "Try it as Lena" }).click();
      await card.getByText(/Refused\. Nobody approves their own record \(record\.no_self_approval\)/).waitFor();
      assert.equal(await page.evaluate(() => desk.P.person), "person_lena");
      await win(page, "Deals").locator(".card", { hasText: "Pell & Harrow" }).waitFor();
      await page.waitForTimeout(500);
      assert.ok(await page.evaluate(() => { const r = [...document.querySelectorAll(".card h4")].find((h) => h.textContent.trim() === "Pell & Harrow").getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }));
      await fits(); await shot("4b");
      await card.getByRole("button", { name: "See every rule that was checked" }).click();
      await page.locator("#check .stop").waitFor();
      await shot("4c");
      await page.keyboard.press("Escape");
      await next();
      await title("Everything has a budget");
      assert.equal(await page.evaluate(() => desk.P.person), "person_victoria");
      await page.waitForTimeout(300);
      await win(page, "Resources").getByText("Search rebuild").waitFor();
      await fits(); await shot("5");
      await next();
      await title("One record of everything");
      await win(page, "Artifacts").locator(".proposal").first().waitFor();
      await page.waitForTimeout(300);
      await fits(); await shot("5b");
      await next();
      await title("You decide what goes live");
      await shot("6a");
      await card.getByRole("button", { name: "Publish Starter kits" }).click();
      await card.getByText("Starter kits is live for the whole company").waitFor();
      await page.waitForTimeout(300);
      await fits(); await shot("6b");
      await next();
      await win(page, "Welcome to Halden Rowe").waitFor();
      await shot("end");
      await page.evaluate(() => desk.visit("people"));
      assert.equal(await page.locator('#dock [data-app="app_kits"]').count(), 1);
      await page.evaluate(() => desk.visit("exec"));
      // It doesn't come back by itself, but it can be asked for, and then it can be skipped.
      await page.reload();
      await up(page);
      assert.equal(await card.isVisible(), false);
      await page.click("#tour-again");
      await title("Welcome to IntentOS");
      await next(); await next();
      await win(page, "Starter kits").waitFor();
      await page.keyboard.press("Escape");
      assert.equal(await card.isVisible(), false);
      await intact(page);
      await page.context().close();
    }
    // Skipping at once leaves the desk as it was before there was a tour.
    const { page } = await open("skip", undefined, true);
    await page.getByRole("button", { name: "Look around on my own" }).click();
    await win(page, "Welcome to Halden Rowe").waitFor();
    await page.waitForFunction(() => desk.story.begun);
    await page.context().close();
  },

  /** Every department's case, worked by its agent and by hand, then signed off from the top. */
  async workspaces() {
    const { page, shot } = await open("workspaces");
    await pause(page);
    await page.waitForFunction(() => desk.P.cases.length === 9);
    const go = async (id, name) => { await app(page, id); const w = win(page, name); await w.locator(".bench .status").waitFor(); return w; };
    const tried = (w, text) => w.locator(".trail li.now", { hasText: text }).waitFor();
    const clear = (w) => w.locator(".status.clear").waitFor({ timeout: 60_000 });

    // Engineering: the bug by hand. Halve the builds, then repair the line.
    await floor(page, "platform");
    const hunt = win(page, "Bug hunt");
    await hunt.locator(".bench").waitFor(); // it opens by itself the first time
    await shot("hunt");
    for (const n of [11, 16, 13, 14]) { await hunt.getByRole("button", { name: `Run build ${n},` }).click(); await tried(hunt, `Ran build ${n}.`); }
    await hunt.getByText("Give rail customers ten days' grace").first().waitFor();
    await hunt.getByLabel("Line 3").fill("if days <= grace: return 0");
    await hunt.getByRole("button", { name: "Run every test" }).click();
    await hunt.getByText("2 of 8 tests fail").first().waitFor();
    await hunt.getByRole("button", { name: "Merge the repair" }).click();
    await refusedCheck(page, /work\.checked/);
    await hunt.getByLabel("Line 3").fill("if days <= grace + 5 * (tier == 3): return 0");
    await hunt.getByRole("button", { name: "Run every test" }).click();
    await clear(hunt);
    await shot("repaired");
    // She made the last change, so it isn't hers to sign off. Someone else has to run it again first.
    await hunt.getByRole("button", { name: "Merge the repair" }).click();
    await refusedCheck(page, /work\.second_look/);

    // The release watch stops, and won't go on until the repair is signed off.
    const release = await go("app_release", "Release watch");
    await shot("release");
    await release.getByRole("button", { name: "Hand it to Release analyst" }).click();
    await release.getByText("hasn't been signed off in Bug hunt yet").waitFor();
    await as(page, "Ada Okafor");
    await hunt.getByLabel("Line 3").press("Enter");
    await tried(hunt, "Ada Okafor");
    await as(page, "Grace Lindqvist");
    await hunt.getByRole("button", { name: "Merge the repair" }).click();
    await decide(page, "You can do this");
    await hunt.getByText("signed off by Grace Lindqvist").waitFor();
    await release.getByRole("button", { name: "Hand it to Release analyst" }).click();
    await clear(release);
    await release.getByText("Grace asked me to look at this").waitFor();
    await shot("released");

    // Every other department by hand, far enough to show that people can do what the agents do.
    await as(page, "Victoria Hale");
    const plan = await go("app_planner", "Interview planner");
    await shot("planner");
    await plan.locator(".holds li", { hasText: "Pipeline tidy-up" }).getByRole("button").click();
    await plan.getByText("2 different moves would fix it").first().waitFor();
    const pay = await go("app_pay", "Pay review");
    await pay.getByLabel("Raise for Mina Farahani, percent").fill("9");
    await page.keyboard.press("Enter");
    await tried(pay, "Set Mina Farahani's raise to 9%.");
    await shot("pay");
    const copy = await go("app_copy", "Copy desk");
    await shot("copy");
    await copy.getByRole("button", { name: 'Use "38%"' }).click();
    await copy.getByText("6 things to fix").first().waitFor();
    await copy.getByRole("button", { name: "Edit" }).click();
    await copy.locator("textarea").fill("Downtime fell 52% at Isola Hotels.");
    await copy.getByRole("button", { name: "Check it" }).click();
    await copy.getByText("1 thing to fix in 6 words").first().waitFor();
    const mix = await go("app_mix", "Campaign budget");
    await mix.getByLabel("Budget for Trade shows").fill("20,000");
    await page.keyboard.press("Tab");
    await tried(mix, "Set Trade shows to $20,000.");
    await shot("mix");
    const match = await go("app_match", "Bank match");
    await match.getByRole("button", { name: /WIRE FEE/ }).click();
    await shot("match");
    await match.getByRole("button", { name: "The bank's own charge" }).click();
    await match.getByText("Goes to Bank fees").waitFor();
    const money = await go("app_cash", "Cash forecast");
    await money.getByLabel(/Call Northgate Rail/).check();
    await tried(money, 'Added "Call Northgate Rail about its invoice".');
    await shot("cash");
    const quote = await go("app_quote", "Quote desk");
    await quote.getByLabel("Extra discount, percent").fill("0");
    await page.keyboard.press("Enter");
    await tried(quote, "Set the extra discount to 0%.");
    await shot("quote");

    // From the top, everything that's left goes to the agents at once.
    await app(page, "building");
    const all = win(page, "Across the building");
    await all.getByRole("button", { name: "Hand everything to the agents" }).click();
    await page.waitForTimeout(2500);
    await shot("building");
    const t = Date.now();
    await page.waitForFunction(() => desk.P.cases.every((c) => !c.findings), null, { timeout: 120_000 });
    const took = Date.now() - t;
    await all.getByText("0 cases with something to fix, 8 ready to sign off").waitFor();
    await shot("cleared");
    await all.locator("li", { hasText: "Engineers and analysts" }).getByRole("button", { name: "Agree the raises" }).click();
    await decide(page, "You can do this");
    await all.locator("li", { hasText: "Engineers and analysts" }).getByText("Agreed").waitFor();

    // A new case starts from nothing. Someone with no business in a department sees none of its work.
    await as(page, "Lena Brandt");
    await go("app_quote", "Quote desk");
    await quote.getByRole("button", { name: "New quote" }).click();
    await quote.getByLabel("Customer").fill("Oriel Shipping");
    await quote.getByLabel("Contact").fill("Marta Lindgren");
    await quote.getByRole("button", { name: "Add quote" }).click();
    await quote.getByRole("button", { name: "Start from the example" }).click();
    await tried(quote, "Started from the example");
    await app(page, "app_pay");
    await pay.getByText("Lena Brandt can't see any pay review records here").waitFor();
    await intact(page);
    const list = await page.evaluate(async () => { const t = performance.now(); for (let i = 0; i < 10; i++) await desk.P.client.query(desk.P.who.person_victoria, "desk/us", "desk.cases"); return Math.round((performance.now() - t) / 10); });
    const work = await page.evaluate(async () => {
      const ms = {};
      for (const c of (await desk.P.client.query(desk.P.who.person_victoria, "desk/us", "desk.cases")).answer) { const t = performance.now(), r = await desk.P.client.command(desk.P.who.person_victoria, "desk/us", "desk.work", { record: c.id, base: c.version, input: c.input, note: "Timing" }); if (r.ok) ms[c.engine] = Math.round(performance.now() - t); }
      return ms;
    });
    return `agents cleared the rest in ${took} ms; cases listed in ${list} ms; an engine and a save take ${JSON.stringify(work)} ms`;
  },

  // A program from 2014, run by the nodes, with its own pages in a frame.
  async legacy() {
    const { page, shot } = await open("legacy");
    await pause(page);
    const t = Date.now();
    await app(page, "tickets");
    const desk = win(page, "Service desk"), old = page.frameLocator('iframe[title="The service desk\'s own page"]');
    const running = () => page.waitForFunction(() => window.desk.P.nodes.find((n) => n.cell("legacy/tickets")?.app === "running" && n.cell("legacy/tickets").fresh)?.id).then((h) => h.jsonValue());
    await old.getByText("Backup tape robot has stopped").waitFor();
    const started = Date.now() - t;
    await shot("open");
    // None of its scripts get as far as the frame, and the frame wouldn't run them.
    assert.equal(await old.locator("script").count(), 0);
    assert.doesNotMatch(await page.locator(".legacy iframe").getAttribute("sandbox"), /script/);
    const robot = async (who) => {
      await as(page, who);
      await old.getByText(`Signed in as ${who.split(" ")[0].toLowerCase()}`).waitFor();
      await old.getByRole("link", { name: "Open tickets" }).click();
      await old.locator("tr", { hasText: "Backup tape robot" }).getByRole("link").click();
      await old.getByRole("link", { name: "Change or close this ticket" }).click();
      await old.locator("#status").selectOption("Closed");
      await old.locator("textarea").fill("Swapped the arm.");
      await old.getByRole("button", { name: "Submit" }).click();
    };
    const changes = () => page.evaluate(() => [...window.desk.P.slots.values()].filter((s) => s.header.cell === "legacy/tickets").length), before = await changes();
    await robot("Ada Okafor");
    await desk.locator(".said", { hasText: "No rule allows it. Victoria Hale could" }).waitFor();
    await robot("Sam Idowu");
    await desk.locator(".said", { hasText: /ticket\.not_your_own\)\. Victoria Hale could/ }).waitFor();
    await shot("refused");
    await desk.getByRole("button", { name: "See every rule that was checked" }).click();
    await page.locator("#check").getByText("Sam Idowu reported this, and it's marked critical").waitFor();
    await shot("checks");
    await page.keyboard.press("Escape");
    assert.equal(await changes(), before); // a refusal leaves nothing behind
    await robot("Victoria Hale");
    await desk.locator(".said", { hasText: "The app did it" }).waitFor();
    await old.locator("tr", { hasText: "Status" }).getByText("Closed").waitFor();
    await old.getByText("Swapped the arm.").waitFor();
    await shot("closed");
    // One of its own pages that isn't on the list stays shut, even to a link that it hides.
    await old.locator('a[href^="/tkthistory/"]').dispatchEvent("click");
    await desk.locator(".said", { hasText: "doesn't let that page out" }).waitFor();
    // An assistant sends the same command without the form.
    await as(page, "Ada Okafor");
    await old.getByText("Signed in as ada").waitFor();
    await desk.getByRole("button", { name: "Have Ada’s assistant file one" }).click();
    await old.getByText("Sent by Ada’s assistant, as a command").waitFor();
    await desk.getByText("The platform has this as Ada Okafor's ticket, filed by Ada’s assistant.").waitFor();
    // The power goes while the app is at work. Whatever the ledger says is what the disk says.
    await old.getByRole("link", { name: "New ticket" }).click();
    await old.locator('input[name="title"]').fill("Cut off in the middle");
    const was = await running(), slots = await page.evaluate(() => window.desk.P.slots.size);
    await old.getByRole("button", { name: "Submit" }).click();
    await page.waitForFunction((n) => window.desk.P.slots.size > n, slots, { polling: 5 });
    const cut = Date.now();
    await page.evaluate((id) => window.desk.P.nodes.find((n) => n.id === id).cutPower(), was);
    await desk.locator(".said", { hasText: /nobody knows if it happened|The app did it/ }).waitFor();
    const moved = Date.now() - cut, unsure = /nobody knows/.test(await desk.locator(".said").textContent());
    assert.notEqual(await running(), was);
    await shot("cut");
    await old.getByRole("link", { name: "All tickets" }).click();
    await old.getByText("Door to the office terrace sticks").waitFor();
    const there = await old.getByText("Cut off in the middle").count();
    assert.ok(there <= 1 && (unsure || there === 1));
    await desk.getByRole("button", { name: "Start Node" }).click();
    // A reload starts both machines from nothing but storage.
    await page.reload();
    await up(page);
    await app(page, "tickets");
    await old.getByRole("link", { name: "All tickets" }).click();
    await old.locator("tr", { hasText: "Backup tape robot" }).getByText("Closed").waitFor();
    assert.equal(await old.getByText("Cut off in the middle").count(), there);
    await intact(page);
    const show = await page.evaluate(async () => { const c = window.desk.P.client, t = performance.now(); for (let i = 0; i < 10; i++) { const r = await c.page(window.desk.P.who.person_ada, "legacy/tickets", "/rptview?rn=2"); if (!r.ok) throw new Error(r.code); } return Math.round((performance.now() - t) / 10); });
    const save = await page.evaluate(async () => { const c = window.desk.P.client, ms = []; for (let i = 0; i < 5; i++) { const t = performance.now(), r = await c.command(window.desk.P.who.person_ada, "legacy/tickets", "tickets.file", { title: `Timing ${i}`, type: "Laptop", severity: "Minor", details: "" }); if (r.outcome?.state !== "done") throw new Error(JSON.stringify(r)); ms.push(performance.now() - t); } return Math.round(ms.sort((a, b) => a - b)[2]); });
    return `first open ${started} ms, a page ${show} ms, a change ${save} ms, the other node had it ${moved} ms after the cut${unsure ? ", outcome unknown" : ""}`;
  },

  async phone() {
    const { page, shot } = await open("phone", { width: 375, height: 760 });
    await pause(page);
    await shot("welcome");
    for (const id of ["app_crm", "pulse", "shop", "app_hr", "rules", "artifacts", "tickets", "building", "app_hunt", "app_planner", "app_pay", "app_copy", "app_mix", "app_match", "app_cash", "app_quote"]) {
      await app(page, id);
      if (!(await page.evaluate((id) => desk.windows.get(id)?.node.classList.contains("front"), id))) await page.click(`#dock [data-app="${id}"]`);
      await page.waitForFunction((id) => desk.windows.get(id)?.node.classList.contains("front"), id);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 375));
      await shot(id);
    }
    await page.click("#chat-toggle");
    await page.locator("#say").waitFor();
    await shot("chat");
    await channel(page, "chan_wren");
    await page.getByText("I look after what needs you").waitFor();
    await shot("wren");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= 375));
  },

  async themes() {
    const { page, shot } = await open("themes");
    await pause(page);
    for (const t of ["After hours", "First light"]) {
      await page.getByRole("button", { name: t }).click();
      await app(page, "pulse");
      if (!(await win(page, "Resources").count())) await app(page, "pulse");
      await shot(t.replace(" ", ""));
      await page.click("#show-view");
      await shot(`${t.replace(" ", "")}-view`);
      await page.click("#show-view");
    }
    await win(page, "Resources").getByRole("button", { name: "Close" }).click();
    await app(page, "app_crm");
    await win(page, "Deals").getByRole("button", { name: "Look inside" }).click();
    await shot("inside");
  },
};

const wanted = Object.entries(runs).filter(([n]) => !only.length || only.includes(n));
// Two at a time: each page runs two whole kernels.
await Promise.all([0, 1].map(async (lane) => {
  for (const [name, run] of wanted.filter((_, i) => i % 2 === lane)) {
    try {
      const note = await run();
      console.log(`ok    ${name}${note ? `: ${note}` : ""}`);
    } catch (e) {
      process.exitCode = 1;
      for (const [i, p] of browser.contexts().flatMap((c) => c.pages()).entries()) if (shots) await p.screenshot({ path: `${shots}/fail-${name}-${i}.png` }).catch(() => {});
      console.log(`FAIL  ${name}: ${e.message.slice(0, 900)}\n${e.stack.split("\n").filter((l) => l.includes("page.mjs")).join("\n")}`);
    }
  }
}));
await browser.close();
