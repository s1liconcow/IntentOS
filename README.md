# The intentos desk

A company's desktop in a browser tab. Agents write its apps as short descriptions, and every app sits on the same identity, data and policy. Each department has a floor of its own, with apps that do its real work: agents decide what to try, fixed calculations written in Rust check it, and a person signs it off. Two Linux nodes and an object store run in the page, and you can break them while it works. One of the apps is an unchanged program from 2014, held to the same rules. It follows sections 5.8, 5.10 and 9.1 of a design spec, SPEC.md, that is kept outside this repository. Live at <https://intentos.challoner.dev>.

## Run it

You need Chrome or Edge 137, Firefox 153 or Safari 27, or later. Tested in Chrome 159 only.

From the built zip: `python3 -m http.server 8787 --bind 127.0.0.1` in the unzipped folder, then open <http://localhost:8787>.

From source: `./build.sh`, then `node serve.mjs`. The top of `build.sh` lists what it needs.

## What's real and what's staged

Real: the kernels, the Rust nodes, SQLite, Cedar, Wasmtime, a signing key for every person and agent, the thin apps, and the hash-chained log. The nodes also enforce who is in a channel, project budgets in dollars, changes per second, approval by rule and every refusal. The policy checks are their own dry runs, and each item's history comes from the log.

The engines are real. These are the nine calculations behind the departments' apps:

| Floor | App | What the engine works out | What an agent or a person tries |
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

Staged:

- Agents and colleagues follow a script (`web/story.js`), and requests in chat are understood by pattern (`web/assist.js`). No AI model is called. Each line, draft and suggestion is still a real signed command.
- The agents that work on cases don't follow a script, but they don't call a model either. Each follows a short written method (`web/crew.js`) that reads what the engine said and picks the next thing to try. Change a case halfway and they carry on from there.
- The cases (`web/cases.js`) are made up, and so is the traffic that Release watch looks at.
- The amounts that agents report using, and the day-by-day charts (`web/usage.js`), are made up. The budgets that those amounts count against are enforced. They don't start again each month. What a token, a GB-hour, a processor hour and a GB-month cost (`PRICES` in `web/seed.js`) are placeholders.
- Picking a person stands in for signing in, and you choose where they're working from. The rules about places are enforced on that choice.
- The object store is this browser.

## Where things are

| Path | What it does |
|---|---|
| `apps/desk` | Runs thin apps: checks a manifest, checks records against it, follows its steps. Also budgets, chat and artifacts |
| `apps/books` | Purchase orders and the ledger they post to |
| `apps/tickets` | The old service desk: what runs, which of its pages may be shown, which of its forms are commands, and its disk as it was moved in |
| `crates/wrap` | The ledger of an app the platform can't see into |
| `crates/noded/src/legacy.rs` | Runs that app, once for each request, with its disk and nothing else |
| `volumed` | Shows an s3-append-proxy volume as a file that Linux can mount as a disk |
| `policy/live.cedar` | Every rule, for people and agents, in every app |
| `crates/noded/src/judge.rs` | Puts each request to policy. An agent needs its own rules, its scope and its person to agree. Also the dry run, and each item's history |
| `crates/engines` | The nine calculations a thin app can pick by name. `cargo run --example try` works a case from the command line |
| `web/manifests.js` | The thin apps |
| `web/spaces.js` | The floors, and the window that shows every department's work |
| `web/benches.js`, `web/crew.js` | What each engine's app looks like, and the agents that work its cases |
| `web/thin.js` | Draws any thin app from its manifest |
| `web/platform.js` | The page's one way to the nodes |
| `web/legacy.js` | The old service desk's window |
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
| `cargo test` | Slot format, takeovers with lost requests, SQLite limits on apps, policies, signatures, and each engine on its sample case |
| `cargo test` in `apps/books` and `apps/desk` | Posting rules against their examples; what a manifest may and may not say |
| `./build.sh native && node tests/cluster.mjs` | Two node processes: approvals, agents and thin apps, budgets, rates and places, private channels, artifacts, all nine cases worked and signed off, a killed owner, a frozen owner, lost replies, and the old service desk through all of those. Needs Node 24, and root on x86-64 Linux with FUSE for the old service desk's disk |
| `node serve.mjs &` then `node tests/page.mjs` | The desktop's own controls, in Chrome. Needs Playwright. Add a folder for screenshots and a scenario name to run one |

## Not here

For the service desk: a second program, apps that talk to other machines, apps that stay running between requests, single sign-on for apps that insist on a password, a seccomp filter, and reclaiming space in the volume. A change writes about 330 KB. If the power goes while the app is working, the ledger says that the outcome isn't known, and a person has to look.

And for all of it: a model behind the agents, budget periods, expiry of an agent's delegation, encryption, segments and snapshots, erasure, workflows, passkeys, device checks, package signatures, planned handover, and forwarding between nodes (the client tries each node instead). A node replays the whole log when it starts.

unkernel is MIT for its JavaScript and GPL-2.0 for the kernel. Anyone you give the built page to must also be offered the kernel's source: <https://github.com/pithings/unkernel>.

The service desk adds Ubuntu 14.04's Fossil 1.27 (BSD), glibc 2.19 (LGPL-2.1), SQLite (public domain), OpenSSL 1.0.1f (OpenSSL license) and zlib, all unmodified. Each one's license is in `usr/share/doc` inside `legacy-root.bin`, and their source is in Ubuntu's archive under the paths in `apps/tickets/packages.txt`. That OpenSSL is the one with Heartbleed. It's loaded but never used, because the program has no network.
