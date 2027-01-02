# Critical user journeys

Each role has a walkthrough, an observable outcome and a boundary to test. The names refer to the demo directory. Use the identity picker to switch participants. Take the lift to a department to see its apps. People and Deals are on the People and Sales floors. Agent tasks is on Executive. Forge is shared across floors. For Room booking, Contract tracker and Incident log, have Sam or Victoria review the draft in App store and publish it first. Starter kits arrives through the app request thread.

| Role | Main tools | Related automated scenarios |
| --- | --- | --- |
| [Employee](docs/roles/employee/CUJ.md) | People, Purchase orders, Room booking | people, approvals, operations |
| [Team lead](docs/roles/manager/CUJ.md) | People, Resources, Forge | approvals, desk, schedules, recurring |
| [Executive](docs/roles/executive/CUJ.md) | Policy, Chat, App store, Resources | policy, rules, tour |
| [People operations](docs/roles/people/CUJ.md) | People, Interview planner, Pay review, Starter kits | people, recruiting, feedback, story, workspaces, cases |
| [Candidate](docs/roles/candidate/CUJ.md) | Standalone job board | recruiting, people |
| [Interviewer and performance reviewer](docs/roles/reviewer/CUJ.md) | People → Reviews | feedback |
| [Campaign manager](docs/roles/campaign-manager/CUJ.md) | Copy desk, Campaign budget | workspaces, cases |
| [Marketing lead](docs/roles/marketing-lead/CUJ.md) | Copy desk, Campaign budget, Resources | workspaces, cases |
| [Service desk technician](docs/roles/service-desk/CUJ.md) | Service desk | legacy, legacy_takeover, legacy_storage, legacy_frozen |
| [Engineering responder](docs/roles/engineering/CUJ.md) | Bug hunt, Release watch, Incident log, Issues | operations, forge, workspaces, cases |
| [IT administrator](docs/roles/it/CUJ.md) | People, App store, Forge | apps, rules, forge |
| [Finance controller](docs/roles/finance/CUJ.md) | Bank match, Cash forecast, Purchase orders, Contract tracker, Resources | procurement, operations, policy, workspaces, cases |
| [Account executive](docs/roles/sales/CUJ.md) | Deals, Quote desk | operations, rules, workspaces, cases |
| [Sales lead](docs/roles/sales-lead/CUJ.md) | Deals, Quote desk, Chat | desk, rules, tour, cases |
| [Workplace coordinator](docs/roles/workplace/CUJ.md) | Starter kits, Room booking | story, engine, operations |
| [App owner and developer](docs/roles/developer/CUJ.md) | Forge, App store | forge, apps |
| [Delegated agent](docs/roles/agent/CUJ.md) | Assignments, Agent tasks | schedules, recurring, forge |
| [Platform operator](docs/roles/operator/CUJ.md) | Engine room, Resources | engine, storage, frozen, killed |
| [Collaborator](docs/roles/collaborator/CUJ.md) | Chat, Artifacts | chat, artifacts, recurring |

## Verification

The native service desk tests require root on Linux with FUSE. The browser scenario `legacy` runs the service desk in the page’s Linux kernel. Run `./build.sh native && node tests/cluster.mjs` for signed commands against two native processes. Run `./build.sh`, start `node serve.mjs`, then run `node tests/page.mjs` with Playwright. To isolate a browser scenario use `node tests/page.mjs "" recruiting`. The walkthroughs include manual checks beyond the automated assertions. The browser tests exercise the actual forms and identity switches. Native tests send commands directly to the nodes, including attempts to bypass the controls. External delivery, payroll, real identity provisioning, vendor fulfillment, sending mail and actual payment remain outside this browser demo.
