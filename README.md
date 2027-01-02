# The intentos desk

A company's desktop in a browser tab. Agents write its apps as short descriptions, and every app sits on the same identity, data and policy. Two Linux nodes and an object store run in the page, and you can break them while it works. It follows sections 5.8 and 9.1 of a design spec, SPEC.md, that is kept outside this repository. The [hosted demo](https://intentos.challoner.dev) may run a different version.

## Run it

You need Chrome or Edge 137, Firefox 153 or Safari 27, or later. This version was tested with Playwright and Chromium.

For a built zip, run `python3 -m http.server 8787 --bind 127.0.0.1` in the unzipped folder, then open <http://localhost:8787>.

To build from source, run `./build.sh`, then `node serve.mjs`. The top of `build.sh` lists what it needs.

The company is initialized with the current Cedar policy and agent scopes. This build uses a new IndexedDB store, `intentos-desk-3`. It leaves v2 data in place. There is no automatic migration.

## Try the workflows

Start with [critical user journeys by role](CUJ.md). The walkthroughs use the demo's identity picker and include checks for actions that should be refused.

### Ship an app change

1. Open **Forge → New branch** as Victoria. Review the sample Requests app and choose **Delegate commit and build**. Check the branch, code, worker and compute project before signing.
2. Inspect Wren's commit in **Changes**. A repository belongs to an app owner. Each commit captures the current draft in `app.json` and the program in `build.rhai`. The program receives the draft as `app` and returns a manifest. It runs inside Desk's WebAssembly component with operation, recursion and allocation limits and no host or network access. Each build charges one compute second even if the script fails.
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

## What's real and what's staged

The page runs the kernels, Rust nodes, SQLite, Cedar, Wasmtime and thin apps. Every person and agent has a signing key. The event log is hash-chained. The nodes also enforce who is in a channel, project budgets, changes per second, approval by rule and every refusal. The policy checks are their own dry runs, and each item's history comes from the log.

### Demo assumptions

- The agents execute explicit assignments or scripts (`web/jobs.js` and `web/story.js`). Chat recognizes patterns in `web/assist.js`. No model is called. Each action uses a signed command.
- The amounts that agents report using, and the day-by-day charts (`web/usage.js`), are made up. The budgets that those amounts count against are enforced. They don't start again each month.
- Picking a person stands in for signing in, and you choose where they're working from. The rules about places are enforced on that choice.
- The object store and all demo sessions are in one browser. Anyone controlling the tab can switch identities and inspect local storage. Use fictional data.

## Where things are

| Path | What it does |
|---|---|
| `apps/desk` | Thin apps, workflows, review invitations, public fields, budgets, chat and artifacts |
| `apps/desk/src/forge.rs`, `web/forge.js`, `web/git.js` | Git revisions, reviews, builds, merges and bundle export |
| `apps/desk/src/jobs.rs`, `web/jobs.js` | Signed instructions, execution receipts, worker and scheduler |
| `web/public.js` | Standalone listings and application files |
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
| `cargo test` in `apps/books` and `apps/desk` | Posting examples, manifest validation, workflow reachability and sandbox limits |
| `./build.sh native && node tests/cluster.mjs` | Two nodes, business workflows, delegated actions, Git clone and integrity, private data, budgets, recovery and lost replies. Needs Node 24 and Git |
| `node serve.mjs &` then `node tests/page.mjs` | The desktop's own controls, in Chrome. Needs Playwright. Add a folder for screenshots and a scenario name to run one |

## Not here

An always-on scheduler, a model behind the agents, live public hosting, outbound email, payment processing, automatic directory provisioning, budget periods, encryption, segments and snapshots, erasure, passkeys, hardware device checks, package signatures, planned handover and forwarding between nodes. A node replays the whole log when it starts.

unkernel is MIT for its JavaScript and GPL-2.0 for the kernel. Anyone you give the built page to must also be offered the kernel's source: <https://github.com/pithings/unkernel>.
