# The intentos desk

A company's desktop in a browser tab. Agents write its apps as short descriptions, and every app sits on the same identity, data and policy. Two Linux nodes and an object store run in the page, and you can break them while it works. It follows sections 5.8 and 9.1 of a design spec, SPEC.md, that is kept outside this repository. Live at <https://intentos.challoner.dev>.

## Run it

You need Chrome or Edge 137, Firefox 153 or Safari 27, or later. Tested in Chrome 159 only.

From the built zip: `python3 -m http.server 8787 --bind 127.0.0.1` in the unzipped folder, then open <http://localhost:8787>.

From source: `./build.sh`, then `node serve.mjs`. The top of `build.sh` lists what it needs.

## What's real and what's staged

Real: the kernels, the Rust nodes, SQLite, Cedar, Wasmtime, a signing key for every person and agent, the thin apps, and the hash-chained log. The nodes also enforce who is in a channel, project budgets, changes per second, approval by rule and every refusal. The policy checks are their own dry runs, and each item's history comes from the log.

Staged:

- Agents and colleagues follow a script (`web/story.js`), and requests in chat are understood by pattern (`web/assist.js`). No AI model is called. Each line, draft and suggestion is still a real signed command.
- The amounts that agents report using, and the day-by-day charts (`web/usage.js`), are made up. The budgets that those amounts count against are enforced. They don't start again each month.
- Picking a person stands in for signing in, and you choose where they're working from. The rules about places are enforced on that choice.
- The object store is this browser.

## Where things are

| Path | What it does |
|---|---|
| `apps/desk` | Runs thin apps: checks a manifest, checks records against it, follows its steps. Also budgets, chat and artifacts |
| `apps/books` | Purchase orders and the ledger they post to |
| `policy/live.cedar` | Every rule, for people and agents, in every app |
| `crates/noded/src/judge.rs` | Puts each request to policy. An agent needs its own rules, its scope and its person to agree. Also the dry run, and each item's history |
| `web/manifests.js` | The thin apps |
| `web/thin.js` | Draws any thin app from its manifest |
| `web/platform.js` | The page's one way to the nodes |
| `web/chat.js`, `web/assist.js` | The chat drawer, and what the agents in it answer |
| `web/checks.js`, `web/graph.js` | The policy check, and the Policy window |
| `web/resources.js` | Budgets and use, by team and project |
| `web/artifacts.js` | Documents, slides, sheets and dashboards that people and agents share |
| `web/origin.js` | The small icon that says who made something, and its history |
| `web/os.js`, `web/office.js` | Windows, and the view |
| `web/tour.js` | The walkthrough a first-time visitor gets. The Tour button replays it |

## Tests

| Command | Covers |
|---|---|
| `cargo test` | Slot format, takeovers with lost requests, SQLite limits on apps, policies, signatures |
| `cargo test` in `apps/books` and `apps/desk` | Posting rules against their examples; what a manifest may and may not say |
| `./build.sh native && node tests/cluster.mjs` | Two node processes: approvals, agents and thin apps, budgets, rates and places, private channels, artifacts, a killed owner, a frozen owner, lost replies. Needs Node 24 |
| `node serve.mjs &` then `node tests/page.mjs` | The desktop's own controls, in Chrome. Needs Playwright. Add a folder for screenshots and a scenario name to run one |

## Not here

A model behind the agents, budget periods, expiry of an agent's delegation, encryption, segments and snapshots, erasure, workflows, passkeys, device checks, package signatures, planned handover, and forwarding between nodes (the client tries each node instead). A node replays the whole log when it starts.

unkernel is MIT for its JavaScript and GPL-2.0 for the kernel. Anyone you give the built page to must also be offered the kernel's source: <https://github.com/pithings/unkernel>.
