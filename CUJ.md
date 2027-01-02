# Critical user journeys

Each role has a walkthrough, an observable outcome and a boundary to test. The names refer to the demo directory. Use the identity picker to switch participants. Choose a department in the top bar to see its apps. People and Deals are on the People and Sales workspaces. Agent tasks is on Executive. Forge is shared across workspaces. For Room booking, Contract tracker and Incident log, have Sam or Victoria review the draft in App store and publish it first. Starter kits arrives through the app request thread.

The [enterprise rehearsal](docs/enterprise.md) covers 84 representative journeys, including the employee lifecycle across HR, identity and finance. In **Outside world → Journeys**, open the isolated company to run them and inspect the results. The same checks run in `enterprise` on the native cluster and `practice` in Chromium. The role guides below also cover alternate paths and refusals.

| Role | Main tools | Related automated scenarios |
| --- | --- | --- |
| [Employee](docs/roles/employee/CUJ.md) | People, Purchase orders, Room booking | people, approvals, operations |
| [Team lead](docs/roles/manager/CUJ.md) | People, Resources, Forge | approvals, desk, schedules, recurring |
| [Executive](docs/roles/executive/CUJ.md) | Policy, Chat, App store, Resources | policy, rules, tour |
| [People operations](docs/roles/people/CUJ.md) | People, Interview planner, Pay review, Starter kits | people, recruiting, employment, feedback, enterprise, story, workspaces, cases |
| [Candidate](docs/roles/candidate/CUJ.md) | Standalone job board, Public sites | recruiting, employment, people |
| [Interviewer and performance reviewer](docs/roles/reviewer/CUJ.md) | People → Reviews | feedback |
| [Campaign manager](docs/roles/campaign-manager/CUJ.md) | Copy desk, Campaign budget | workspaces, cases |
| [Marketing lead](docs/roles/marketing-lead/CUJ.md) | Copy desk, Campaign budget, Resources | workspaces, cases |
| [Service desk technician](docs/roles/service-desk/CUJ.md) | Service desk | legacy, legacy_takeover, legacy_storage, legacy_frozen |
| [Engineering responder](docs/roles/engineering/CUJ.md) | Bug hunt, Release watch, Incident log, Issues | operations, forge, workspaces, cases |
| [IT administrator](docs/roles/it/CUJ.md) | People, App store, Forge | apps, rules, forge, employment |
| [Finance controller](docs/roles/finance/CUJ.md) | Bank match, Cash forecast, Purchase orders, Contract tracker, Resources | procurement, operations, policy, workspaces, cases |
| [Account executive](docs/roles/sales/CUJ.md) | Deals, Quote desk | operations, rules, workspaces, cases |
| [Sales lead](docs/roles/sales-lead/CUJ.md) | Deals, Quote desk, Chat | desk, rules, tour, cases |
| [Workplace coordinator](docs/roles/workplace/CUJ.md) | Starter kits, Room booking | story, engine, operations |
| [App owner and developer](docs/roles/developer/CUJ.md) | Forge, App store | forge, apps |
| [Delegated agent](docs/roles/agent/CUJ.md) | Assignments, Agent tasks | schedules, recurring, forge |
| [Platform operator](docs/roles/operator/CUJ.md) | Engine room, Resources | engine, storage, frozen, killed |
| [Collaborator](docs/roles/collaborator/CUJ.md) | Chat, Artifacts | chat, artifacts, recurring |
| [Payroll administrator](docs/roles/payroll/CUJ.md) | People, Bank & payroll | enterprise, banking, outside |
| [Procurement and treasury](docs/roles/treasury/CUJ.md) | Purchase orders, Bank & payroll | procurement, banking, enterprise |
| [Operations coordinator](docs/roles/operations/CUJ.md) | Operations, Activity, Send & receive | departments, enterprise, outside |
| [Compliance and privacy officer](docs/roles/compliance/CUJ.md) | Operations, Activity, Policy | departments, enterprise |
| [Customer success](docs/roles/customer-success/CUJ.md) | Deals, Quote desk, Operations | operations, enterprise, cases |

## Verification

The native service desk tests require root on Linux with FUSE. The browser scenario `legacy` runs the service desk in the page’s Linux kernel. Run `./build.sh native && node tests/cluster.mjs` for signed commands against two native processes. Run `./build.sh`, start `node serve.mjs`, then run `node tests/page.mjs` with Playwright. To isolate a browser scenario use `node tests/page.mjs "" recruiting`. The walkthroughs include manual checks beyond the automated assertions. The browser tests exercise the actual forms and identity switches. Native tests send commands directly to the nodes, including attempts to bypass the controls. Simulated external users and counterparties exercise the boundaries. Public HTML export remains available separately. No external account, bank, carrier, tax authority or mail system is contacted.
