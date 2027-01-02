// Every rule, for people and agents, in every app. `kind` groups them, and `about` says each one in plain words.

@id("po.request") @kind("permission") @about("You can request an order for your own cost center")
permit (principal is Person, action == Action::"request_po", resource is PurchaseOrder)
when { resource.requested_by == principal && resource.cost_center == principal.cost_center };

@id("po.view") @kind("permission") @about("You see your own orders and your cost center's; finance and the chief executive see them all")
permit (principal is Person, action == Action::"view_po", resource is PurchaseOrder)
when { resource.requested_by == principal
    || resource.cost_center == principal.cost_center
    || principal in Team::"finance"
    || principal in Team::"exec" };

@id("po.approve") @kind("spend") @about("A cost center's approver can approve orders up to their limit")
permit (principal is Person, action == Action::"approve_po", resource is PurchaseOrder)
when { resource.cost_center == principal.cost_center
    && resource.amount <= principal.approval_limit };

@id("po.approve_exec") @kind("spend") @about("The chief executive can approve any order up to their limit")
permit (principal is Person, action == Action::"approve_po", resource is PurchaseOrder)
when { principal in Team::"exec" && resource.amount <= principal.approval_limit };

@id("po.no_self_approval") @kind("permission") @about("Nobody approves their own order")
forbid (principal is Person, action == Action::"approve_po", resource is PurchaseOrder)
when { resource.requested_by == principal };

@id("ledger.view") @kind("permission") @about("Finance and the chief executive see the ledger")
permit (principal is Person, action == Action::"view_ledger", resource is Cell)
when { principal in Team::"finance" || principal in Team::"exec" };

@id("people.view") @kind("permission") @about("Everyone sees the directory")
permit (principal is Person, action == Action::"view_people", resource is Cell);

@id("directory.groups") @kind("permission") @about("Staff can look up groups and their members")
permit (principal is Person, action == Action::"view_directory_groups", resource is Cell);

@id("directory.admin") @kind("permission") @about("In the office, IT and executives manage accounts and groups and inspect directory security")
permit (principal is Person, action in [Action::"manage_directory", Action::"manage_user", Action::"view_directory_security"], resource)
when { (principal in Team::"it" || principal in Team::"exec") && context.place == "office" };

@id("directory.other_user") @kind("permission") @about("Directory administrators cannot use administration to change their own account")
forbid (principal is Person, action == Action::"manage_user", resource is Person)
when { resource == principal };

@id("directory.security_current") @kind("place") @about("Security records require a current directory")
forbid (principal, action == Action::"view_directory_security", resource is Cell)
when { context.policy_age > 5 };

@id("policy.view") @kind("permission") @about("Everyone can read the rules")
permit (principal, action == Action::"view_policy", resource is Cell);

@id("chrome.manage") @kind("permission") @about("IT manages the sites everyone can visit in Chrome")
permit (principal is Person, action == Action::"manage_chrome", resource is Cell)
when { principal in Team::"it" };

@id("chrome.office") @kind("place") @about("Chrome policy can only be changed in the office")
forbid (principal, action == Action::"manage_chrome", resource is Cell)
unless { context.place == "office" };

@id("person.end") @kind("permission") @about("IT ends someone's access, but not their own")
permit (principal is Person, action == Action::"end_person", resource is Person)
when { principal in Team::"it" && resource != principal };

@id("cell.open") @kind("permission") @about("Setup fills an empty database once")
permit (principal == Service::"service_setup", action in [Action::"open_entity", Action::"import"], resource is Cell);

@id("legacy.outcome") @kind("permission") @about("Only the node itself says what became of a request to an old app")
permit (principal == Service::"service_setup", action == Action::"record_outcome", resource is Cell);

// Thin apps. None of these rules came with an app, and an app can't bring its own.

@id("app.view") @kind("permission") @about("Everyone sees every app")
permit (principal, action == Action::"view_app", resource is App);

@id("app.draft") @kind("permission") @about("Anyone can draft an app")
permit (principal is Person, action == Action::"draft_app", resource is Cell);

@id("app.publish") @kind("permission") @about("IT or the chief executive publishes apps")
permit (principal is Person, action == Action::"publish_app", resource is App)
when { principal in Team::"it" || principal in Team::"exec" };

@id("app.no_self_publish") @kind("permission") @about("Nobody publishes an app that was made for them")
forbid (principal is Person, action == Action::"publish_app", resource is App)
when { resource.owner == principal };

@id("record.create") @kind("permission") @about("You add records in your own name and cost center")
permit (principal is Person, action == Action::"create_record", resource is Record)
when { resource.owner == principal && resource.cost_center == principal.cost_center };

@id("crm.sales_only") @kind("permission") @about("Only Sales adds deals")
forbid (principal is Person, action == Action::"create_record", resource is Record)
when { resource.app == "app_crm" } unless { principal in Team::"sales" };

@id("record.view") @kind("permission") @about("You see your own records, and your cost center's if you approve for it")
permit (principal is Person, action == Action::"view_record", resource is Record)
when { resource.owner == principal
    || (resource.cost_center == principal.cost_center && principal.approval_limit > 0)
    || principal in Team::"exec" };

@id("hr.view") @kind("permission") @about("The People team sees every HR record")
permit (principal is Person, action == Action::"view_record", resource is Record)
when { resource.app == "app_hr" && principal in Team::"people" };

@id("crm.view") @kind("permission") @about("Sales and finance see every deal")
permit (principal is Person, action == Action::"view_record", resource is Record)
when { resource.app == "app_crm" && (principal in Team::"sales" || principal in Team::"finance") };

@id("fleet.view") @kind("permission") @about("Everyone sees what the agents are doing")
permit (principal is Person, action == Action::"view_record", resource is Record)
when { resource.app == "app_fleet" };

@id("record.move") @kind("permission") @about("You move your own records along, and Sales moves any deal")
permit (principal is Person, action in [Action::"move_record", Action::"edit_record"], resource is Record)
when { resource.owner == principal || (resource.app == "app_crm" && principal in Team::"sales") };

@id("record.approve") @kind("spend") @about("A cost center's approver can approve up to their limit")
permit (principal is Person, action == Action::"approve_record", resource is Record)
when { resource.amount <= principal.approval_limit && principal.approval_limit > 0
    && (resource.cost_center == principal.cost_center || principal in Team::"exec") };

@id("record.no_self_approval") @kind("permission") @about("Nobody approves their own record")
forbid (principal is Person, action == Action::"approve_record", resource is Record)
when { resource.owner == principal };

// Cases that an engine works out. Anyone may try something. The engine says what's still wrong, and these rules read that.

@id("work.run") @kind("permission") @about("You work on your own cases and your cost center's; the chief executive works on any")
permit (principal is Person, action == Action::"work_record", resource is Record)
when { resource.owner == principal || resource.cost_center == principal.cost_center || principal in Team::"exec" };

@id("work.checked") @kind("spend") @about("Nothing is signed off while its own check still finds a problem")
forbid (principal, action in [Action::"approve_record", Action::"auto_approve"], resource is Record)
when { resource has findings && resource.findings > 0 };

@id("work.second_look") @kind("permission") @about("Whoever made the last change to a case can't be the one who signs it off")
forbid (principal is Person, action == Action::"approve_record", resource is Record)
when { resource has worked_by && resource.worked_by == principal };

// Approval by rule. With no permit here for a kind of record, a person always decides.

@id("auto.small") @kind("spend") @about("Spending of $1,500 or less can be approved without a person")
permit (principal is Person, action == Action::"auto_approve", resource is Record)
when { resource.owner == principal && resource has spends && resource.spends
    && resource.amount > 0 && resource.amount <= 150000 };

@id("auto.person_total") @kind("spend") @about("Rules approve at most $5,000 for any one person, however it's split up")
forbid (principal, action == Action::"auto_approve", resource is Record)
when { resource has auto_total && resource.auto_total + resource.amount > 500000 };

// Budgets. Each project has one, in dollars. What people approve and what work costs both come out of it.

@id("budget.approve") @kind("spend") @about("Nothing is approved beyond what its project has left")
forbid (principal, action in [Action::"approve_record", Action::"auto_approve"], resource is Record)
when { resource has budget_left && resource.amount > resource.budget_left };

@id("budget.work") @kind("spend") @about("Work stops when its project can't pay for it")
forbid (principal, action in [Action::"use_resource", Action::"run_code"], resource is Project)
when { context.cost > resource.budget_left };

@id("budget.use") @kind("permission") @about("You use your own cost center's resources")
permit (principal is Person, action == Action::"use_resource", resource is Project)
when { resource.cost_center == principal.cost_center };

@id("budget.view") @kind("permission") @about("You see your own cost center's budgets; finance and the chief executive see them all")
permit (principal is Person, action == Action::"view_project", resource is Project)
when { resource.cost_center == principal.cost_center || principal in Team::"finance" || principal in Team::"exec" };

@id("budget.set") @kind("permission") @about("Finance and the chief executive set budgets")
permit (principal is Person, action == Action::"set_cap", resource is Project)
when { principal in Team::"finance" || principal in Team::"exec" };

@id("budget.not_your_own") @kind("permission") @about("Finance doesn't set its own budget")
forbid (principal is Person, action == Action::"set_cap", resource is Project)
when { principal in Team::"finance" && resource.cost_center == principal.cost_center };

// Chat, and the artifacts made in it.

@id("channel.open") @kind("permission") @about("Everyone reads and writes in an open channel")
permit (principal, action in [Action::"view_channel", Action::"post_message", Action::"make_artifact", Action::"edit_artifact", Action::"suggest_edit"], resource is Channel)
when { resource.open };

@id("channel.team") @kind("permission") @about("A team channel is for that team")
permit (principal is Person, action in [Action::"view_channel", Action::"post_message", Action::"make_artifact", Action::"edit_artifact", Action::"suggest_edit"], resource is Channel)
when { principal in resource.teams };

@id("channel.member") @kind("permission") @about("A private channel is for the people in it, whoever else asks")
permit (principal is Person, action in [Action::"view_channel", Action::"post_message", Action::"make_artifact", Action::"edit_artifact", Action::"suggest_edit"], resource is Channel)
when { resource.people.contains(principal) };

@id("channel.dm") @kind("permission") @about("Anyone can message a colleague")
permit (principal is Person, action == Action::"open_dm", resource is Cell);

// The old service desk. The app has no rule about who may close what. These are the platform's.

@id("ticket.view") @kind("permission") @about("Everyone sees the service desk")
permit (principal, action in [Action::"view_tickets", Action::"view_ticket"], resource);

@id("ticket.file") @kind("permission") @about("Anyone can file a ticket, in their own name")
permit (principal is Person, action == Action::"file_ticket", resource is Ticket)
when { resource.reporter == principal };

@id("ticket.change") @kind("permission") @about("IT and whoever reported a ticket can change it")
permit (principal is Person, action == Action::"change_ticket", resource is Ticket)
when { resource.reporter == principal || principal in Team::"it" };

@id("ticket.close") @kind("permission") @about("IT closes tickets")
permit (principal is Person, action == Action::"close_ticket", resource is Ticket)
when { principal in Team::"it" };

@id("ticket.close_exec") @kind("permission") @about("The chief executive can close a critical ticket")
permit (principal is Person, action == Action::"close_ticket", resource is Ticket)
when { principal in Team::"exec" && resource.severity == "Critical" };

@id("ticket.not_your_own") @kind("permission") @about("Someone else has to change or close a critical ticket that you reported")
forbid (principal, action in [Action::"change_ticket", Action::"close_ticket"], resource is Ticket)
when { resource.severity == "Critical" && (principal == resource.reporter || (principal is Agent && principal.owner == resource.reporter)) };

@id("agent.ticket") @kind("agent") @about("An agent can file a ticket for its person, but not change or close one")
permit (principal is Agent, action == Action::"file_ticket", resource is Ticket)
when { resource.reporter == principal.owner };

@id("calendar.members") @kind("permission") @about("People can see calendars, schedule events and start group video calls in their channels")
permit (principal is Person, action in [Action::"view_calendar", Action::"schedule", Action::"start_call"], resource is Channel)
when { resource.open || principal in resource.teams || resource.people.contains(principal) };

// Agents. The person an agent acts for has to be allowed too, and so does its delegation (section 5.6).

@id("agent.work") @kind("agent") @about("An agent works on its person's records")
permit (principal is Agent, action in [Action::"view_record", Action::"create_record", Action::"move_record", Action::"work_record", Action::"auto_approve"], resource is Record)
when { resource.owner == principal.owner };

@id("agent.assists") @kind("agent") @about("Your own assistant sees what you see")
permit (principal is Agent, action in [Action::"view_record", Action::"view_project", Action::"view_po"], resource)
when { principal.assists };

@id("agent.draft") @kind("agent") @about("Agents can draft apps")
permit (principal is Agent, action == Action::"draft_app", resource is Cell);

@id("agent.channel") @kind("agent") @about("An agent reads and writes only in open channels and the ones it's been added to")
permit (principal is Agent, action in [Action::"view_channel", Action::"post_message", Action::"make_artifact", Action::"edit_artifact", Action::"suggest_edit"], resource is Channel)
when { resource.agents.contains(principal) };

@id("agent.suggests") @kind("agent") @about("Agents suggest changes to an artifact, and a person accepts them")
forbid (principal is Agent, action == Action::"edit_artifact", resource is Channel);

@id("agent.use") @kind("agent") @about("An agent's work is charged to its person's cost center")
permit (principal is Agent, action in [Action::"use_resource", Action::"view_project"], resource is Project)
when { resource.cost_center == principal.owner.cost_center };

@id("agent.never_publishes") @kind("agent") @about("Agents never publish an app")
forbid (principal is Agent, action == Action::"publish_app", resource is App);

@id("agent.never_approves") @kind("agent") @about("Agents never approve anything on their own judgment")
forbid (principal is Agent, action == Action::"approve_record", resource is Record);

@id("agent.stop") @kind("agent") @about("An agent's person, IT or the chief executive can stop it")
permit (principal is Person, action == Action::"end_agent", resource is Agent)
when { resource.owner == principal || principal in Team::"it" || principal in Team::"exec" };

// Rates and places.

@id("agent.rate") @kind("rate") @about("An agent makes only so many changes a second")
forbid (principal is Agent, action in Action::"write", resource)
when { context.recent >= principal.per_second };

@id("person.rate") @kind("rate") @about("A person makes at most 20 changes a second")
forbid (principal is Person, action in Action::"write", resource)
when { context.recent >= 20 };

@id("agent.place") @kind("place") @about("Agents work only from the company's own datacenter")
forbid (principal is Agent, action in Action::"write", resource)
unless { context.place == "datacenter" };

@id("place.sign_off") @kind("place") @about("Approving, delegating, merging, publishing, setting budgets and ending access can't be done from abroad")
forbid (principal is Person, action in [Action::"approve_po", Action::"approve_record", Action::"publish_app", Action::"set_cap", Action::"end_person", Action::"match_invoice", Action::"delegate", Action::"merge_code", Action::"release_record"], resource)
when { context.place == "abroad" };

@id("write.fresh_and_attested") @kind("place") @about("Changes need a known device, and a node whose rules are current")
forbid (principal, action in Action::"write", resource)
unless { context.device_attested && context.policy_age <= 5 };

// Work orders and repositories
@id("job.sign") @kind("agent") @about("Only the person an agent works for signs its instructions")
permit (principal is Person, action == Action::"delegate", resource is Agent)
when { resource.owner == principal };

@id("job.owner") @kind("agent") @about("You can inspect and cancel your own instructions")
permit (principal is Person, action in [Action::"view_job", Action::"cancel_job"], resource is Job)
when { resource.owner == principal };

@id("job.worker") @kind("agent") @about("Agents can read only their own assignments")
permit (principal is Agent, action == Action::"view_job", resource is Job)
when { resource.agent == principal };

@id("forge.read") @kind("permission") @about("Everyone in the company can read internal code and check results")
permit (principal, action == Action::"view_code", resource is Revision);

@id("forge.branch") @kind("permission") @about("People and authorized agents can propose code on a branch")
permit (principal, action == Action::"commit_code", resource is Cell);

@id("forge.build") @kind("permission") @about("Builds use compute in your own cost center")
permit (principal is Person, action == Action::"run_code", resource is Project)
when { resource.cost_center == principal.cost_center && context.cost == resource.prices.compute };

@id("forge.worker") @kind("agent") @about("Agents build using their owner's compute")
permit (principal is Agent, action == Action::"run_code", resource is Project)
when { resource.cost_center == principal.owner.cost_center };

@id("forge.review") @kind("permission") @about("Colleagues can leave a review on a change")
permit (principal is Person, action == Action::"review_code", resource is Revision);

@id("forge.merge") @kind("permission") @about("IT or the chief executive can merge a tested revision for someone else")
permit (principal is Person, action == Action::"merge_code", resource is Revision)
when { (principal in Team::"it" || principal in Team::"exec") && resource.owner != principal };

// Personal information and public projections
@id("hr.staff") @kind("permission") @about("Only People maintains hiring, onboarding and performance records")
forbid (principal, action in [Action::"create_record", Action::"move_record", Action::"edit_record"], resource is Record)
when { resource.app == "app_hr" && resource has kind && resource.kind != "leave" }
unless { principal is Person && principal in Team::"people" };

@id("hr.confidential") @kind("permission") @about("Recruiting and performance records stay with People and executive reviewers")
forbid (principal, action in [Action::"view_record", Action::"approve_record"], resource is Record)
when { resource.app == "app_hr" && resource has kind && resource.kind != "leave" }
unless { principal is Person && (principal in Team::"people" || principal in Team::"exec") };

@id("rooms.availability") @kind("permission") @about("Room reservations are visible company-wide")
permit (principal is Person, action == Action::"view_record", resource is Record)
when { resource.app == "app_rooms" };

@id("incident.response") @kind("permission") @about("Engineering can see and coordinate incidents")
permit (principal is Person, action in [Action::"view_record", Action::"edit_record", Action::"move_record"], resource is Record)
when { resource.app == "app_incidents" && principal in Team::"eng" };

@id("board.release") @kind("permission") @about("People publishes jobs and Engineering publishes service updates. Executives can publish either")
permit (principal is Person, action == Action::"release_record", resource is Record)
when { resource has kind && ((resource.app == "app_hr" && resource.kind == "role" && principal in Team::"people")
    || (resource.app == "app_incidents" && resource.kind == "incident" && principal in Team::"eng")
    || principal in Team::"exec") };

@id("board.export") @kind("permission") @about("Staff can export only the approved public fields of listed records")
permit (principal is Person, action == Action::"view_board", resource is Cell);

@id("po.requester") @kind("permission") @about("Requesters can withdraw an open request or confirm delivery")
permit (principal is Person, action in [Action::"withdraw_po", Action::"receive_po"], resource is PurchaseOrder)
when { resource.requested_by == principal };

@id("po.match") @kind("spend") @about("Finance matches someone else's received order to an invoice")
permit (principal is Person, action == Action::"match_invoice", resource is PurchaseOrder)
when { (principal in Team::"finance" || principal in Team::"exec") && resource.requested_by != principal };

@id("agent.signed_job") @kind("agent") @about("Agent builds, commits and personal assistants creating records need a signed assignment")
forbid (principal is Agent, action in [Action::"commit_code", Action::"run_code", Action::"create_record"], resource)
when { !context.has_job && (action != Action::"create_record" || principal.assists) };

@id("forge.triage") @kind("permission") @about("Engineering can triage and resolve issues across the company")
permit (principal is Person, action in [Action::"edit_record", Action::"move_record"], resource is Record)
when { resource.app == "app_fleet" && resource has kind && resource.kind == "issue" && principal in Team::"eng" };

@id("people.prompt") @kind("permission") @about("Only the requester and the named reviewer see an invitation")
permit (principal is Person, action == Action::"view_prompt", resource is Prompt)
when { resource.reviewer == principal || resource.owner == principal };

@id("people.respond") @kind("permission") @about("Only the named reviewer can submit their response")
permit (principal is Person, action == Action::"answer_prompt", resource is Prompt)
when { resource.reviewer == principal };

// Outside world. A demo operator can request a simulated outcome, never set the ledger directly.
@id("mail.routing") @kind("permission") @about("IT and executive staff in the office can manage shared addresses without reading their mail")
permit (principal is Person, action in [Action::"configure_mail", Action::"view_routes"], resource is Cell)
when { (principal in Team::"it" || principal in Team::"exec") && context.place == "office" && context.policy_age <= 5 };

@id("mail.account") @kind("permission") @about("An account restricted from external email cannot send, receive or delegate it")
forbid (principal is Person, action in [Action::"exchange", Action::"receive_exchange"], resource is Exchange)
when { ["email","inbox"].contains(resource.channel) && principal has mail_blocked && principal.mail_blocked };

@id("mail.direction") @kind("permission") @about("The mailbox must allow this direction when queuing, delivering and receiving replies")
forbid (principal, action in [Action::"exchange", Action::"receive_exchange"], resource is Exchange)
when { resource has direction && resource has mail_mode &&
    !(resource.mail_mode == "both" || resource.mail_mode == resource.direction) };

@id("mail.shared") @kind("agent") @about("Only people use a shared mailbox. Signed assistants can send personal mail")
forbid (principal is Agent, action == Action::"exchange", resource is Exchange)
when { resource has shared && resource.shared };

@id("directory.location") @kind("place") @about("An office-only account cannot use an overseas session")
forbid (principal is Person, action, resource)
when { context.place == "abroad" && principal has office_only && principal.office_only };

@id("channel.current") @kind("place") @about("Chat, channel history and mail require a current directory")
forbid (principal, action in [Action::"view_channel", Action::"view_calendar", Action::"view_exchange"], resource)
when { context.policy_age > 5 };

@id("bank.feed") @kind("permission") @about("Only Finance and the chief executive see the bank statement")
permit (principal is Person, action == Action::"view_bank", resource is Cell)
when { principal in Team::"finance" || principal in Team::"exec" };

@id("bank.operations") @kind("permission") @about("Finance and the chief executive prepare instructions, inspect the bank feed and reconcile")
permit (principal is Person, action in [Action::"view_transfer", Action::"prepare_transfer", Action::"bank_event", Action::"file_tax"], resource is Transfer)
when { principal in Team::"finance" || principal in Team::"exec" };

@id("bank.vendor") @kind("spend") @about("Finance or the chief executive can prepare another person's matched invoice for payment")
permit (principal is Person, action == Action::"pay_vendor", resource is PurchaseOrder)
when { (principal in Team::"finance" || principal in Team::"exec") && resource.requested_by != principal };

@id("bank.release") @kind("spend") @about("An independent financial signer must have enough authority for the whole instruction")
permit (principal is Person, action == Action::"release_transfer", resource is Transfer)
when { (principal in Team::"finance" || principal in Team::"exec") && resource.amount <= principal.approval_limit };

@id("bank.second") @kind("spend") @about("The preparer and purchase requester cannot release this instruction")
forbid (principal is Person, action == Action::"release_transfer", resource is Transfer)
when { resource.owner == principal || (resource has requester && resource.requester == principal) };

@id("outside.office") @kind("place") @about("Sending outside, acting on replies and moving money require a trusted location")
forbid (principal is Person, action in [Action::"pay_vendor", Action::"prepare_transfer", Action::"release_transfer", Action::"file_tax", Action::"bank_event", Action::"exchange", Action::"receive_exchange"], resource)
when { context.place == "abroad" };

@id("outside.owner") @kind("permission") @about("Keep simulated correspondence and its history with the person who signed")
permit (principal is Person, action in [Action::"view_exchange", Action::"receive_exchange"], resource is Exchange)
when { resource.owner == principal };

@id("outside.send") @kind("permission") @about("Staff can contact known demo destinations and use approved external services")
permit (principal is Person, action == Action::"exchange", resource is Exchange)
when { resource.owner == principal && (
  ["email","inbox","sms","voice","post","calendar","web","model","file","ship"].contains(resource.channel)
  || (["apply","verify","benefits"].contains(resource.channel) && principal in Team::"people")
  || (["device","badge","account"].contains(resource.channel) && principal in Team::"it")
  || (["deploy","dns"].contains(resource.channel) && (principal in Team::"eng" || principal in Team::"it"))
  || (principal in Team::"exec" && !(resource.channel like "ops_*"))) };

@id("outside.worker") @kind("agent") @about("An assistant may execute signed correspondence or research only for its sponsor")
permit (principal is Agent, action == Action::"exchange", resource is Exchange)
when { context.has_job && resource.owner == principal.owner &&
  ["email","sms","calendar","web","model","file","ship","post","voice"].contains(resource.channel) };

@id("outside.destinations") @kind("permission") @about("Mail and HTTPS stay on the approved demo directory and hosts")
forbid (principal, action == Action::"exchange", resource is Exchange)
when { (["email","inbox","calendar"].contains(resource.channel) &&
    !["orders@northstar.test","hiring@isola.test","marta@oriel.test"].contains(resource.endpoint))
    || (resource.channel == "web" &&
    !["https://northstar.test/catalog","https://isola.test/status"].contains(resource.endpoint)) };

@id("outside.intake") @kind("permission") @about("Only People receives job applications into the hiring inbox")
forbid (principal, action == Action::"exchange", resource is Exchange)
when { resource.channel == "apply" }
unless { principal is Person && principal in Team::"people" };

@id("starter.pending") @kind("permission") @about("An enrolled starter cannot use the desk before IT grants access")
forbid (principal is Person, action, resource)
when { principal in Team::"pending" };

@id("starter.review") @kind("permission") @about("IT and executive signers can review access changes")
permit (principal is Person, action == Action::"view_profile", resource is Person)
when { principal in Team::"it" || principal in Team::"exec" };

@id("starter.grant") @kind("permission") @about("IT can assign the starter Engineering profile")
permit (principal is Person, action == Action::"grant_access", resource is Person)
when { principal in Team::"it" && resource != principal && context.place == "office" };

@id("starter.promotion") @kind("permission") @about("Only the chief executive can sign a promotion to the lead profile")
permit (principal is Person, action == Action::"promote_person", resource is Person)
when { principal in Team::"exec" && resource != principal && context.place == "office" };

@id("staff.pay") @kind("spend") @about("Staff pay must match the current active profile at preparation and again at release")
forbid (principal, action in [Action::"prepare_transfer",Action::"release_transfer"], resource is Transfer)
when { resource.rail == "staff" }
unless { resource has profile && ((resource.profile == "engineer" && resource.amount == 500000)
    || (resource.profile == "lead" && resource.amount == 600000)) };

@id("outside.department") @kind("permission") @about("Prepare an operating request only for your own department")
permit (principal is Person, action == Action::"exchange", resource is Exchange)
when { resource.owner == principal && (
    (resource.channel == "ops_platform" && principal in Team::"eng") ||
    (resource.channel == "ops_people" && principal in Team::"people") ||
    (resource.channel == "ops_it" && principal in Team::"it") ||
    (resource.channel == "ops_sales" && principal in Team::"sales") ||
    (resource.channel == "ops_marketing" && principal in Team::"marketing") ||
    (resource.channel == "ops_finance" && principal in Team::"finance")) };

@id("outside.review") @kind("permission") @about("The chief executive can inspect operating requests and sign another team's intent in the office")
permit (principal is Person, action in [Action::"view_exchange",Action::"authorize_exchange"], resource is Exchange)
when { resource.channel like "ops_*" && principal in Team::"exec" && principal != resource.owner && context.place == "office" };

@id("outside.agent_request") @kind("agent") @about("An assistant can prepare a signed operating request within its sponsor's team")
permit (principal is Agent, action == Action::"exchange", resource is Exchange)
when { context.has_job && resource.owner == principal.owner && resource.channel like "ops_*" };
