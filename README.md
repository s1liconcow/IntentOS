# The intentos desk

A company's desktop in a browser tab. Agents write its apps as short descriptions, and every app sits on the same identity, data and policy. Each department has a workspace of its own, with apps that do its real work: agents decide what to try, fixed calculations written in Rust check it, and a person signs it off. Two Linux nodes and an object store run in the page, and you can break them while it works. One of the apps is an unchanged program from 2014, held to the same rules. It follows sections 5.8, 5.10 and 9.1 of a design spec, SPEC.md, that is kept outside this repository. The [hosted demo](https://intentos.challoner.dev) may run a different version.

## Run it

You need Chrome or Edge 137, Firefox 153 or Safari 27, or later. This version was tested with Playwright and Chromium.

For a built zip, run `python3 -m http.server 8787 --bind 127.0.0.1` in the unzipped folder, then open <http://localhost:8787>.

To build from source, run `./build.sh`, then `node serve.mjs`. The top of `build.sh` lists what it needs. Install the matching bindings generator with `cargo install wasm-bindgen-cli --version 0.2.131 --locked --bin wasm-bindgen`. The build splits large runtime files into parts of at most 3,000,000 bytes so each base64 upload fits within a 4 MiB connector request. Keep `asset-parts.json` and the numbered files together. The browser reassembles them in order before decompression or WebAssembly compilation.

The company is initialized with the current Cedar policy and agent scopes. This build reuses `intentos-desk-8`. On upgrade, existing users get a default organizational unit based on their department. Setup adds missing sample groups once and skips any group ID that is already in use. It leaves v7 and earlier IndexedDB stores in place.

## Workspaces

Use the top bar to switch between Executive, Finance, Sales, People, Marketing, Engineering, Calendar and Policy. Chat, the person you are acting as and the company data are shared.

In **Policy → Organization**, select a unit to add a child, move it to another parent, reorder or rename it, move members or block actions. Removing a unit promotes its members and child units to its parent. Restrictions apply down the tree to people and their delegated agents. Team roles and cost centers stay separate, so moving a person cannot grant them administrative rights. IT and Executive can edit from the office.

In **Policy → Agents**, choose Human, Team or Service and open a permissions button to see or narrow that delegation. Every request needs an allowed action in the scope and a matching Cedar policy. Human delegates also require the person's access. The People team's chief of staff has its own team access, and the policy review service is limited to its assigned public work.

In **Calendar**, choose a personal or shared calendar, or add one for a conversation. A calendar is visible to the people in that conversation. Agents with chat access cannot read calendars. Members can schedule events and organizers can edit or cancel them. Approved time off and room bookings also appear in the agenda.

## Group video calls

Choose **Start GVC** in Calendar, use the camera button in chat or add a call to an event. Both devices start off. Preview your camera, choose a microphone and check its level before joining. Use **Copy link** to invite others. Guests enter a display name and join without opening the desk.

* Switch between Gallery and Speaker, pin a tile, enter full screen or minimize the call to keep using the desk. Use **Share screen** to present a browser tab, window or screen alongside your camera. The browser controls what can be captured. One person can present at a time.
* Send messages in **Chat**, react or raise a hand. With focus in the call, Alt+A toggles the microphone, Alt+V toggles the camera and Alt+H toggles your hand.
* The first person to join becomes host. In **People**, the host can enable a waiting room, admit or decline guests, lock entry, mute participants, stop a presentation, lower a hand, remove someone, transfer hosting or end the meeting for everyone. Each participant turns their own microphone back on. If the host leaves, another participant takes over.

**Access and privacy.** Share links only with intended participants. Anyone with the link can join an open meeting. Display names are unverified. Locking and waiting room settings last for one meeting. Ending a meeting or canceling an event leaves its link reusable. The desk log stores invitations and scheduled events. The signaling service processes room membership, chat and control messages in memory. Chat reaches current participants only, with no history for new arrivals. Media travels between browsers over encrypted WebRTC, directly or via TURN. The server does not record it.

### Running calls

Run `cargo run -p meet` for the Rust site and WebSocket signaling server on localhost port 8787. Stop `node serve.mjs` first or choose a separate port with `cargo run -p meet -- 8788`. The Node server provides the managed browser gateway and the static meeting fallback. The Rust client runs in WebAssembly and calls browser media and WebRTC APIs through generated bindings. Each pair shares one connection with separate microphone, camera and presentation tracks. Rooms are capped at eight people because each browser sends a copy of its media to every other participant.

* **Hosted desk** — The Pages site uses `intentos-meet` on `intentos.challoner.dev/gvc/*` for cross-browser signaling. Build with `./build.sh` and deploy the three modules in `dist/meeting` with `meeting-worker.js` as the entry point, a SQLite Durable Object class `Meeting` bound as `ROOMS`, and the route above. The JavaScript adapter sends socket commands to the same Rust room as the local server. It supplies Cloudflare STUN for direct connections. Restrictive networks may require TURN. Keep the Pages worker on `/wisp/` for managed Chromium.
* **Local testing** — Open the link in another browser on the same machine. The server includes a loopback TURN service on TCP port 3478 with per-process credentials. This lets WebRTC work when a browser blocks direct UDP. Set `INTENTOS_TURN_PORT` to change the port.
* **Different devices** — Use an HTTPS reverse proxy that preserves the original Host header and forwards the site, `/gvc/ping` and WebSocket upgrades under `/gvc/` to the same `meet` process. The built-in TURN service only supports localhost. For reliable connectivity across networks, set `INTENTOS_ICE_SERVERS` to a JSON array of browser RTCIceServer objects pointing to a reachable STUN/TURN service. This replaces the loopback relay. Use `[]` for direct connections only. Clients receive this configuration, so use limited credentials and keep provider secrets out of it. Keep the relay’s secret key on the server.
* **Static hosting** — Run `python3 -m http.server 8787 --bind 127.0.0.1` inside `dist/web` or serve that directory over HTTPS. A SharedWorker runs the Rust room for tabs in the same browser profile and origin. This requires SharedWorker support and either direct WebRTC connectivity or a browser-readable `gvc/ice.json` with the same ICE array format.

## Run the company rehearsal

Open **Outside world → Journeys**, launch the temporary company and select **Run all 84**. The direct path is [/?practice](http://localhost:8787/?practice) on the local server. It runs the signed workflow checks in the browser with separate in-memory storage and a fresh set of demo signing keys. Download the report to review each result and any expected refusals. It leaves your saved desktop unchanged.

See [the enterprise walkthrough](docs/enterprise.md) for the employee lifecycle, permissions, the bank, supply chain and incident exercises. The desktop uses the same signed commands. You can play individual external parties and reviewers by switching identities. Outside responses, statements, filing decisions and deliveries are fictional. This demo has no live financial or communication credentials.

## Try the workflows

Start with [critical user journeys by role](CUJ.md). The walkthroughs use the demo's identity picker and include checks for actions that should be refused.

### Administer the workspace

1. As Victoria or Sam in the office, open the account menu and choose **Open People Directory**. In **Users**, create an account, select its department, cost center and approval limit, then use **Manage sessions → Enroll session**. Switch accounts to see the new person's apps and channels.
2. Open **People → Directory → Org map**. Expand a branch or search for a unit, group or person. Select a person to open their profile, or a group name to see all its members. The sample workspace has 12 organizational units (OUs). Assign people to a department in **Edit profile**. OU assignment controls policy inheritance and leaves the person's role and team access separate.
3. In **Groups**, try Product launch, Purchasing or Incident response. Create a group and add a colleague. The creator joins first. The group gets a private channel and an address such as `group-ops@halden.test`. Members can read earlier messages. Removing a member withdraws access to the channel and its mail history when the directory change reaches the serving node.
4. In **Policy → Groups & OUs**, choose a scope, inspect the people it covers and edit its email and office-session restrictions. The shields in **Org map** open the same controls. A restriction on **Commercial** covers Sales and Marketing. If **Product launch** also blocks email, clearing Commercial’s block leaves members of Product launch restricted. User, group and ancestor OU restrictions all apply, including to delegated work. A mail block preserves access to existing conversations. Cedar can check membership with `principal in Team::"group_launch"` or `principal in Team::"ou_commercial"`.
5. Use **Sessions** to rotate or revoke keys and **Audit log** to inspect directory changes. Suspending someone revokes their keys and their agents' keys. Restoration requires new enrollment. Ending access also removes group memberships. Only executives can assign or manage administrator roles. Moving into an administrator role requires new keys.

An executive must clear a group or OU restriction on an IT administrator, including by removing them from a restricted group. Sessions last 12 hours. The founding executive's office session can recover on reload after all her office keys expire. The other accounts need an administrator to enroll fresh keys. Office and travel are simulated session attributes. These keys live together in one demo browser. Use fictional data.

### Handle email in chat

1. As Victoria Hale, open **Product launch** in chat. Choose **Reply** under Marta’s **Launch briefing**. The thread shows the correspondent and sending mailbox. Type and press Enter or **Reply** to send through the simulator. **Internal note** uses a separate draft visible only in chat. Ordinary chat posts stay internal.
2. Drag [order.eml](docs/order.eml) onto chat or choose **Incoming email** in the channel list. Review the message. Its **To** address determines the destination even if another chat is open. The node records the receipt and chat message together. Try `ada@halden.test` for Ada’s private **My mail**, `group-launch@halden.test` for Product launch, or `channel-sales@halden.test` for Sales.
3. Members can simulate mail to their own inboxes and shared chats. In the office, Victoria or Sam can route to other people and enabled shared addresses. Routing grants no read access. Switch to the recipient to see the message. Set directions in **Outside world → Mail routing**. Delivery and retries check current restrictions again.
4. Use **Save .eml** on a message to export just that email. **Outside world → Activity → Simulate reply** adds the correspondent’s response to the thread. To start a new outbound conversation, choose **New email** or **Email this message** on one of your top-level posts in a mail-enabled channel. New outbound conversations use the simulator’s manual queue.

The transport simulates delivery to three approved contacts on `.test` domains. Imports support a single plain-text UTF-8 message up to 64 KB with one sender and one recipient, a 160-character subject and 2,400 characters of text. Sender headers are unverified. The importer rejects HTML and attachments. A repeated Message-ID is refused for that mailbox. Desk resolves In-Reply-To against the mailbox history and requires the same correspondent.

### Ship an app change

1. Open **Forge → New branch** as Victoria. Review the sample Requests app and choose **Delegate commit and build**. Check the branch, code, worker and compute project before signing.
2. Inspect the commit by Victoria’s assistant in **Changes**. A repository belongs to an app owner. Each commit captures the current draft in `app.json` and the program in `build.rhai`. The program receives the draft as `app` and returns a manifest. It runs inside Desk's WebAssembly component with operation, recursion and allocation limits and no host or network access. Each build charges one compute second even if the script fails.
3. Switch to Sam. Inspect the diff and source, request changes or merge the current passing tip. The protected main branch accepts fast-forwards only. A merge creates a draft. Review it separately before publishing. Subsequent changes to that app go through Forge. Existing data and approval steps must stay compatible.
4. Download a repository with **Download Git bundle**. Use `git clone app_requests.bundle requests` to inspect its history locally. The bundle includes open branches. Use **Issues** to track work and link a fix to a merged revision.

The forge supports thin app code, internal reviews and Git bundle export. There is no Git transport server, inbound push, arbitrary shell runner or facility to replace the kernel, policy or native components. Everyone in the company can read the source. Keep secrets out of it.

### Delegate recurring work

Use **Forge → Assignments** for a channel reminder. Thin app forms, artifact templates and open builds also offer scheduling. The signer owns the agent. A shared destination lets the worker serve a team with the signer's permissions and the agent's own limits.

Desk checks the target at sign-off and authorizes each run under the worker's session. The signed arguments, run count and time window are checked in the same transaction that records the work. A commit assignment authorizes one follow-up build of that exact commit. Cancel remaining work in Assignments or end the agent's access in People.

A schedule covers up to 90 runs over 90 days with at least one minute between runs. It expires one day after the last planned run. The page wakes workers while open and resumes due assignments on reload. Missed intervals coalesce. A refusal pauses retries for that session. The underlying directory permissions still apply to ordinary chat and scripted demo activity.

### Share a job board or service update

In **People → Hiring**, have an independent approver open a role, then list it publicly. In **Incident log**, add an explicit public update before listing it. Review the fields and export the standalone HTML. Desk selects the public fields on the node. The exported page has no company credentials or connection to private records.

Host the exported file separately. Candidates download their application and send the file to the specified inbox. In **People → Candidates**, import the file and review it before signing. The listing must still be current and duplicate emails for the same role are refused. Editing, advancing or withdrawing a listing removes it from future exports. Replace or remove any hosted copies yourself.

## Managed Chromium

Open **Chrome** in the dock. A separate Debian 13 ARM64 guest boots on demand and runs Chromium and a private TigerVNC display. The desk connects noVNC to guest loopback over unkernel’s virtual socket. The guest has a temporary profile. Closing the window, switching identities or applying a policy discards it. Minimizing keeps it running.

**Policy → Chrome** shows the managed settings. Act as Sam Idowu (IT) in the office to edit the list of exact HTTPS hosts. The nodes check and log the signed change. Before Chromium starts, the guest writes the settings to `/etc/chromium/policies/managed/intentos.json` as root. Chromium runs as an ordinary user. Enter `chrome://policy` in its address bar to check the active settings.

### Internet access

The hosted desk uses a [Wisp](https://github.com/MercuryWorkshop/wisp-protocol) gateway at `wss://intentos.challoner.dev/wisp/`. The Pages worker accepts the exact desk origin and only connects to `www.debian.org` and `www.kernel.org` on TCP port 443. It checks the TLS server name before opening a socket. Cloudflare Workers cannot open TCP sockets to Cloudflare IPs, so the other demo bookmarks are available locally. The worker permits six streams per connection, each limited to 90 seconds and 16 MiB of incoming data.

`node serve.mjs` starts the desk and a loopback-only Wisp gateway together. Open <http://localhost:8787>, launch Chrome and select **example.org** from Work bookmarks. The gateway accepts WebSockets at `/wisp/` only from the local desk origin. By default it permits TCP port 443 to the two hosted destinations plus `www.w3.org`, `www.rfc-editor.org` and `example.org`.

The gateway list sets the upper limit. Chromium and the guest’s TLS filter allow only exact hosts on both the gateway list and the organization’s list. Add redirects, subdomains and asset hosts separately. Neither data node gains external access. For example, to restrict the gateway to two hosts, restart the server and reload the desk.

```sh
INTENTOS_WISP_SITES=example.org,www.w3.org node serve.mjs
```

Set `INTENTOS_WISP_SITES=""` to turn off the local gateway. Direct connections use a checked public IPv4 address. If `HTTPS_PROXY` is set, the gateway uses CONNECT through that proxy and relies on its DNS and destination controls. For TLS inspection, set `INTENTOS_WISP_CA` to a public CA certificate file. The local server also recognizes `CODEX_PROXY_CERT` when using the environment proxy. It sends only the public certificate to Chromium’s managed CA policy. Proxy credentials stay on the server.

The static zip includes the offline start page. To use a separately operated gateway with static hosting, set `INTENTOS_WISP_URL=wss://your-gateway.example/` when running `./build.sh`. This takes precedence over the local gateway. The URL is public in the build. Restrict origins and destinations at that gateway.

The first web build needs Node 24.20 or later and network access to npm, unkernel’s Debian release on GitHub and Debian’s signed repositories. It installs the browser inside unkernel and caches its disk under `dist/browser`. Allow several minutes and several GB of free RAM and disk. To pick up Debian security updates run `node --use-env-proxy --use-system-ca tools/build-browser.mjs` and rebuild. The served disk is split into chunks loaded on demand. The browser guest is configured for 1.5 GiB of memory. The desk’s identity picker and local storage mean that someone controlling the outer browser can change the demo. The policy applies only inside the guest.

## What's real and what's staged

Real: the kernels, the Rust nodes, SQLite, Cedar, Wasmtime, a signing key for every person and agent, the thin apps, and the hash-chained log. The nodes also enforce who is in a channel, project budgets in dollars, changes per second, approval by rule and every refusal. The policy checks are their own dry runs, and each item's history comes from the log.

The engines are real. These are the nine calculations behind the departments' apps:

| Workspace | App | What the engine works out | What an agent or a person tries |
|---|---|---|---|
| Engineering | Bug hunt | Runs any of 22 builds against the tests | Which build to run next, and a repair |
| Engineering | Release watch | Whether a build fails more than the one it replaces | How much traffic to give it, and for how long |
| People | Interview planner | Fits ten interviews into calendars and rooms | Which meetings to ask people to move |
| People | Pay review | Budget, pay bands, and equal pay at the same level and rating | Each raise |
| Marketing | Copy desk | Which claims nothing on file supports | The wording |
| Marketing | Campaign budget | A curve for each channel, and the best split | Dollars for each channel |
| Finance | Bank match | Pairs bank lines with the ledger, to the cent | An explanation for each line left over |
| Finance | Cash forecast | 300 runs of the next 13 weeks | Which actions to take |
| Sales | Quote desk | Price, margin, and the discounts that have been earned | Contents, length and terms |

Nothing can be signed off while an engine still finds a problem, whoever asks, and whoever made the last change can't be the one to sign. Evidence, such as tests and bank lines, can't be edited once a case has started.

The service desk is real too: [Fossil](https://fossil-scm.org) 1.27's ticket desk, the exact arm64 program and libraries that Ubuntu 14.04 shipped in April 2014, run by a node. Its disk is an ext4 file system on a block device made by [s3-append-proxy](https://github.com/s1liconcow/s3-append-proxy), so everything it writes is an object in the same store as the log. The tickets in it are made up.

### Demo assumptions

- The agents execute explicit assignments or scripts (`web/jobs.js` and `web/story.js`). Chat recognizes patterns in `web/assist.js`. No model is called. Each action uses a signed command.
- The agents that work on cases don't follow a script, but they don't call a model either. Each follows a short written method (`web/crew.js`) that reads what the engine said and picks the next thing to try. Change a case halfway and they carry on from there.
- The cases (`web/cases.js`) are made up, and so is the traffic that Release watch looks at.
- The amounts that agents report using, and the day-by-day charts (`web/usage.js`), are made up. The budgets that those amounts count against are enforced. They don't start again each month. What a token, a GB-hour, a processor hour and a GB-month cost (`PRICES` in `web/seed.js`) are placeholders.
- Picking a person stands in for signing in, and you choose where they're working from. The rules about places are enforced on that choice.
- The object store and all demo sessions are in one browser. Anyone controlling the tab can switch identities and inspect local storage. Use fictional data.

## Where things are

| Path | What it does |
|---|---|
| `apps/desk` | Thin apps, workflows, review invitations, public fields, budgets, chat and artifacts |
| `crates/identity/src/admin.rs`, `web/directory.js`, `web/org-map.js` | Accounts, group membership, OU inheritance, restrictions and session management |
| `apps/desk/src/mail.rs`, `web/mail.js`, `web/email.js` | Mail routing, chat messages, delivery controls and plain-text email files |
| `apps/desk/src/forge.rs`, `web/forge.js`, `web/git.js` | Git revisions, reviews, builds, merges and bundle export |
| `apps/desk/src/jobs.rs`, `web/jobs.js` | Signed instructions, execution receipts, worker and scheduler |
| `web/public.js` | Standalone listings and application files |
| `apps/books` | Purchase orders and the ledger they post to |
| `apps/tickets` | The old service desk: what runs, which of its pages may be shown, which of its forms are commands, and its disk as it was moved in |
| `crates/wrap` | The ledger of an app the platform can't see into |
| `crates/noded/src/legacy.rs` | Runs that app, once for each request, with its disk and nothing else |
| `volumed` | Shows an s3-append-proxy volume as a file that Linux can mount as a disk |
| `policy/live.cedar` | Every rule, for people and agents, in every app |
| `crates/noded/src/judge.rs` | Puts each request to policy. An agent needs its own rules, its scope and its person to agree. Also the dry run, and each item's history |
| `crates/engines` | The nine calculations a thin app can pick by name. `cargo run --example try` works a case from the command line |
| `web/manifests.js` | The thin apps |
| `web/spaces.js` | The department workspaces and the window that shows every department's work |
| `web/benches.js`, `web/crew.js` | What each engine's app looks like, and the agents that work its cases |
| `web/thin.js` | Draws any thin app from its manifest |
| `web/platform.js` | The page's one way to the nodes |
| `web/legacy.js` | The old service desk's window |
| `web/chrome.js`, `web/chrome-worker.js`, `web/chromium.js` | Browser window, guest network and display, Chromium policy and launch |
| `serve.mjs`, `tools/wisp.mjs` | Local desk server and restricted Wisp gateway |
| `tools/pages-worker.js`, `tools/pages-routes.json` | Hosted Wisp gateway and Cloudflare Pages routing |
| `web/chat.js`, `web/assist.js` | The chat drawer, and what the agents in it answer |
| `web/checks.js`, `web/graph.js` | The policy check, and the Policy window |
| `web/resources.js` | Each project's one dollar budget, and what approvals, tokens, memory, compute and storage took from it |
| `web/artifacts.js` | Documents, slides, sheets and dashboards that people and agents share |
| `web/origin.js` | The small icon that says who made something, and its history |
| `web/os.js`, `web/office.js` | Windows, and the view |
| `web/tour.js` | The walkthrough a first-time visitor gets. The Tour button replays it |
| `landing` | The landing page. Plain files with no build step. `build.sh` copies them to `about`, which is where they are served. Its publishing rules and chat lines are copied from `policy/live.cedar` and `web/story.js`, so change them together |

## Tests

| Command | Covers |
|---|---|
| `./build.sh native && node tests/cluster.mjs directory access mailchat mailhistory organization` | Account lifecycle, roles, key revocation, group and OU controls, delegated access, private histories and delivery checks |
| `node tests/email.mjs && node tests/page.mjs "" directory mailchat inbound scopes` | Directory, policy inheritance, message routing, chat replies, private notes and export. Start the local server first |
| `./build.sh native && RECEIPTS=/tmp/receipts.json node tests/cluster.mjs enterprise banking outside departments` | All 84 journeys and negative tests for signed handoffs, policy, privacy, stale bank attempts and department dependencies |
| `node tests/page.mjs "" practice outside` | Rehearse in two browser kernels, verify the receipt download and test manual sign-off, delivery, payroll and bank reconciliation. Start `node serve.mjs` first |
| `./build.sh native && node tests/cluster.mjs structure calendars` | OU editing, inherited restrictions, scope changes, private calendars and call invitations |
| `node tests/page.mjs "" structure calendar workspaces` | Edit units and delegations, schedule a meeting, join from chat and use department tabs |
| `node tests/meeting-worker.mjs` | Run the hosted WebSocket adapter against its compiled Rust room after `./build.sh` |
| `node tests/calls.mjs` | Three Chromium clients with synthetic media. Start `cargo run -p meet` first. Repeat with `RESTART=1` to test ICE recovery and `STATIC=1` for same-profile tabs |
| `node tests/upload.mjs` | Offline check of the two Pages manifests, missing asset upload and ordered runtime file assembly |
| `cargo test` | Slot format, takeovers with lost requests, SQLite limits on apps, policies, signatures, and each engine on its sample case |
| `cargo test` in `apps/books` and `apps/desk` | Posting examples, manifest validation, workflow reachability and sandbox limits |
| `./build.sh native && node tests/cluster.mjs` | Two node processes: approvals, agents and thin apps, budgets, rates and places, private channels, artifacts, all nine cases worked and signed off, a killed owner, a frozen owner, lost replies, and the old service desk through all of those. Needs Node 24, Git for the bundle checks, and root on x86-64 Linux with FUSE for the old service desk's disk |
| `./build.sh && node tests/chromium.mjs` | Runs Chromium in unkernel and checks actual navigation decisions for an internal page, a blocked host and an allowed host. Needs Playwright |
| `node --test tests/wisp.mjs tests/pages-wisp.mjs` | Tests origin, destination, TLS name, port and protocol restrictions and a local test proxy |
| `node tests/chromium.mjs --online` | Uses the default build and local gateway to verify HTTPS to example.org and Chromium policy blocks. Needs Playwright and internet access |
| `node serve.mjs &` then `node tests/page.mjs` | The desktop's own controls, in Chrome. Needs Playwright. Add a folder for screenshots and a scenario name to run one |

## Not here

For the service desk: a second program, apps that talk to other machines, apps that stay running between requests, single sign-on for apps that insist on a password, a seccomp filter, and reclaiming space in the volume. A change writes about 330 KB. If the power goes while the app is working, the ledger says that the outcome isn't known, and a person has to look.

An always-on scheduler, a model behind the agents, live public hosting, SMTP or provider delivery, payment processing, SSO, MFA, SCIM provisioning, budget periods, encryption, segments and snapshots, erasure, passkeys, hardware device checks, package signatures, planned handover and forwarding between nodes. A node replays the whole log when it starts.

unkernel is MIT for its JavaScript and GPL-2.0 for the kernel. Anyone you give the built page to must also be offered the kernel's source: <https://github.com/pithings/unkernel>.

The service desk adds Ubuntu 14.04's Fossil 1.27 (BSD), glibc 2.19 (LGPL-2.1), SQLite (public domain), OpenSSL 1.0.1f (OpenSSL license) and zlib, all unmodified. Each one's license is in `usr/share/doc` inside `legacy-root.bin`, and their source is in Ubuntu's archive under the paths in `apps/tickets/packages.txt`. That OpenSSL is the one with Heartbleed. It's loaded but never used, because the program has no network.
