// Thin apps as the platform stores them: a description of records, steps and views. There is no code in one.

const f = (id, label, type, more) => ({ id, label, type, ...more });
const maybe = { optional: true };
const step = (from, to, label, approve) => ({ from, to, label, ...(approve && { approve }) });

const note = (id, label) => f(id, label, "text", maybe);
const date = (id, label) => f(id, label, "date", maybe);
const person = (id, label) => f(id, label, "person", maybe);
const candidate = {
  id: "candidate", name: "Candidate", title: "name",
  fields: [
    f("name", "Full name", "text"), f("role", "Opening", "text"), f("email", "Email", "text"), f("skills", "Skills and experience", "text"),
    note("portfolio", "Portfolio or work sample"), note("listing", "Public listing ID"), note("screening", "Evidence against criteria"),
    person("interviewer", "Interviewer"), date("interview", "Interview day"), note("time", "Time and zone"),
    note("feedback", "Interview scorecard"), note("terms", "Proposed offer and start date"), note("reason", "Reason for rejection"),
  ],
  stages: ["Applied", "Screened", "Interview", "Finalist", "Offer", "Hired", "Rejected", "Withdrawn"],
  steps: [step("Applied", "Screened", "Shortlist"), step("Screened", "Interview", "Schedule interview"),
    step("Interview", "Finalist", "Recommend offer"), step("Finalist", "Offer", "Approve offer", true),
    step("Offer", "Hired", "Record acceptance"), step("Offer", "Withdrawn", "Offer declined"),
    ...["Applied", "Screened", "Interview", "Finalist"].flatMap((s) => [step(s, "Rejected", "Reject"), step(s, "Withdrawn", "Withdraw")])],
};
const employee = {
  id: "employee", name: "Employee", title: "name",
  fields: [f("name", "Full name", "text"), note("candidate", "Accepted offer"), f("position", "Position", "text"), f("start", "Start date", "date"),
    f("manager", "Manager", "person"), person("buddy", "Buddy"), note("equipment", "Equipment and kit reference"),
    note("accounts", "Account setup confirmation"), note("checkin", "First week check-in"), note("handover", "Handover and last day"), note("returned", "Asset return and access closure")],
  stages: ["Preboarding", "First week", "Active", "Leaving", "Departed"],
  steps: [step("Preboarding", "First week", "Confirm setup"), step("First week", "Active", "Complete onboarding"),
    step("Active", "Leaving", "Begin offboarding"), step("Leaving", "Departed", "Confirm exit", true)],
};
const performance = {
  id: "performance", name: "Review", title: "employee",
  fields: [f("employee", "Employee", "text"), person("subject", "Invite for self assessment"), f("manager", "Manager", "person"), f("due", "Review date", "date"),
    f("goals", "Goals and measures", "text"), note("reflection", "Self assessment"), note("feedback", "Manager feedback"),
    f("rating", "Rating", "choice", { options: ["Developing", "Meets", "Exceeds"], optional: true }), note("next", "Development plan")],
  stages: ["Goals", "Manager review", "Calibration", "Approved", "Shared"],
  steps: [step("Goals", "Manager review", "Record reflection"), step("Manager review", "Calibration", "Submit assessment"),
    step("Calibration", "Approved", "Sign off", true), step("Approved", "Shared", "Record discussion")],
};

/** An app around one of the platform's engines. The manifest names the engine and can't change what it does. */
const bench = (id, owner, team, name, tagline, icon, accent, engine, version, kind) => ({
  id: `app_${id}`, owner: `person_${owner}`, by: "agent_forge07", version, published_by: "person_victoria",
  manifest: { name, tagline, icon, accent, team, kinds: [{ ...kind, engine }], views: [{ type: "bench", title: "Work", kind: kind.id }, { type: "table", title: "Everything", kind: kind.id }] },
});
const signs = (from, to, label) => ({ stages: [from, to], steps: [step(from, to, label, true)] });
const BENCHES = [
  bench("hunt", "ada", "platform", "Bug hunt", "Find the change that broke it, and prove the repair", "bug", "#e07a6a", "hunt", 5,
    { id: "bug", name: "Bug", title: "what", fields: [f("what", "What customers see", "text"), f("severity", "Severity", "choice", { options: ["Minor", "Major", "Critical"] })], ...signs("Open", "Merged", "Merge the repair") }),
  bench("release", "ada", "platform", "Release watch", "New builds earn their traffic a step at a time", "rocket", "#6fb0d8", "release", 4,
    { id: "release", name: "Release", title: "what", fields: [f("what", "What's in it", "text"), f("service", "Service", "text")], ...signs("Trying", "Live", "Release to everyone") }),
  bench("planner", "nadia", "people", "Interview planner", "Fits a week of interviews around everyone's calendar", "calendar", "#d79bc0", "planner", 3,
    { id: "round", name: "Interview week", title: "what", fields: [f("what", "Who's coming", "text"), f("from", "Week of", "date")], ...signs("Planning", "Invited", "Send the invites") }),
  bench("pay", "nadia", "people", "Pay review", "Raises that fit the pool and treat people alike", "scales", "#e0b35c", "pay", 4,
    { id: "review", name: "Pay review", title: "what", fields: [f("what", "Who it covers", "text"), f("from", "Starts on", "date")], ...signs("Drafting", "Agreed", "Agree the raises") }),
  bench("copy", "theo", "marketing", "Copy desk", "Every claim we publish has something behind it", "pen", "#f08fa0", "copy", 6,
    { id: "page", name: "Page", title: "what", fields: [f("what", "What it is", "text"), f("where", "Where it runs", "choice", { options: ["Website", "Email", "Event"] })], ...signs("Drafting", "Cleared", "Clear to publish") }),
  bench("mix", "theo", "marketing", "Campaign budget", "Puts the next dollar where it brings the most", "megaphone", "#b79bea", "mix", 2,
    { id: "campaign", name: "Campaign", title: "what", amount: "total", fields: [f("what", "Campaign", "text"), f("starts", "Starts on", "date"), f("total", "Budget", "money")], ...signs("Planning", "Funded", "Release the money") }),
  bench("match", "mei", "finance", "Bank match", "Squares the bank statement with the books, to the cent", "match", "#74c0a4", "matching", 7,
    { id: "month", name: "Month", title: "what", fields: [f("what", "Month", "text"), f("account", "Account", "text")], ...signs("Matching", "Closed", "Close the month") }),
  bench("cash", "mei", "finance", "Cash forecast", "Thirteen weeks ahead, played out hundreds of times", "wave", "#5fb7c4", "cash", 3,
    { id: "forecast", name: "Forecast", title: "what", fields: [f("what", "Forecast", "text"), f("from", "From", "date")], ...signs("Working", "Agreed", "Agree the plan") }),
  bench("quote", "lena", "sales", "Quote desk", "Every discount is paid for with something", "tag", "#9cc069", "quote", 5,
    { id: "quote", name: "Quote", title: "company", amount: "value", fields: [f("company", "Customer", "text"), f("contact", "Contact", "text"), f("value", "Yearly value", "money")], ...signs("Pricing", "Sent", "Send the quote") }),
];

export const LIVE = [
  {
    id: "app_crm", owner: "person_tomas", by: "agent_forge07", version: 6, published_by: "person_victoria",
    manifest: {
      name: "Deals", tagline: "Who we're selling to, and how close it is", icon: "handshake", accent: "#e8925a", team: "sales",
      kinds: [{
        id: "deal", name: "Deal", title: "company", amount: "value",
        fields: [f("company", "Company", "text"), f("contact", "Contact", "text"), f("value", "Value", "money"), f("close", "Expected close", "date"), note("next", "Next step"), date("followup", "Follow-up date"), note("notes", "Activity notes"), note("reason", "Loss reason"), note("handoff", "Implementation brief"), person("success", "Account owner")],
        stages: ["Lead", "Qualified", "Proposal", "Won", "Lost", "Handed over"],
        steps: [step("Lead", "Qualified", "Qualify"), step("Qualified", "Proposal", "Send proposal"), step("Proposal", "Won", "Sign off", true), step("Proposal", "Lost", "Mark lost"), step("Lead", "Lost", "Disqualify"), step("Qualified", "Lost", "Mark lost"), step("Won", "Handed over", "Hand off")],
      }],
      views: [{ type: "board", title: "Pipeline", kind: "deal" }, { type: "table", title: "All deals", kind: "deal" }],
    },
  },
  {
    id: "app_hr", owner: "person_nadia", by: "agent_forge07", version: 4, published_by: "person_victoria",
    manifest: {
      name: "People", tagline: "Who works here, who's away, who's joining", icon: "people", accent: "#5fae9b", team: "people",
      kinds: [
        {
          id: "leave", name: "Time away", title: "what",
          fields: [f("what", "What for", "text"), f("from", "From", "date"), f("to", "Until", "date")],
          stages: ["Asked", "Approved", "Declined", "Cancelled"],
          steps: [step("Asked", "Approved", "Approve", true), step("Asked", "Declined", "Decline", true), step("Asked", "Cancelled", "Withdraw"), step("Approved", "Cancelled", "Cancel leave")],
        },
        {
          id: "role", name: "Role", title: "title",
          fields: [f("title", "Role", "text"), f("team", "Team", "choice", { options: ["Engineering", "Finance", "People", "Sales"] }), f("level", "Level", "choice", { options: ["Mid", "Senior", "Staff"] }), f("start", "Start date", "date"),
            f("location", "Location", "text"), f("description", "Job description", "text"), f("criteria", "Selection criteria", "text"), note("internal", "Private headcount notes")],
          stages: ["Draft", "Open", "Interviewing", "Hired", "Closed"],
          steps: [step("Draft", "Open", "Approve opening", true), step("Open", "Interviewing", "Start interviews"),
            ...["Draft", "Open", "Interviewing"].map((s) => step(s, "Closed", "Close role")),
            ...["Open", "Interviewing"].map((s) => step(s, "Hired", "Mark filled"))],
        }, candidate, employee, performance,
      ],
      views: [{ type: "directory", title: "Directory" }, { type: "calendar", title: "Time away", kind: "leave" }, { type: "board", title: "Hiring", kind: "role" },
        { type: "board", title: "Candidates", kind: "candidate" }, { type: "board", title: "Onboarding", kind: "employee" },
        { type: "board", title: "Performance", kind: "performance" }],
    },
  },
  {
    id: "app_fleet", owner: "person_nadia", by: "agent_atlas", version: 2, published_by: "person_sam",
    manifest: {
      name: "Agent tasks", tagline: "What the agents have been asked to do", icon: "nodes", accent: "#8f9bea", team: "exec",
      kinds: [{
        id: "task", name: "Task", title: "what",
        fields: [f("what", "Task", "text"), f("agent", "Agent", "text"), f("app", "For", "text"), date("due", "Deadline"), note("blocker", "Blocker"), note("result", "Output or link")],
        stages: ["Queued", "Working", "Done", "Blocked", "Cancelled"],
        steps: [step("Queued", "Working", "Start"), step("Working", "Done", "Finish"), step("Working", "Blocked", "Block"), step("Blocked", "Queued", "Retry"), ...["Queued", "Working", "Blocked"].map((s) => step(s, "Cancelled", "Cancel"))],
      }, {
        id: "issue", name: "Issue", title: "summary",
        fields: [f("summary", "Summary", "text"), f("repo", "Repository", "text"),
          f("priority", "Priority", "choice", { options: ["Urgent", "Normal", "Low"] }), f("steps", "Steps to reproduce", "text"),
          person("assignee", "Assignee"), note("resolution", "Resolution"), note("commit", "Merged commit")],
        stages: ["Reported", "In progress", "Fixed", "Closed"],
        steps: [step("Reported", "In progress", "Assign"), step("In progress", "Fixed", "Verify fix"),
          step("Fixed", "Closed", "Close"), step("Reported", "Closed", "Close without code"),
          step("In progress", "Closed", "Close without code"), step("Fixed", "In progress", "Reopen")],
      }],
      views: [{ type: "board", title: "Tasks", kind: "task" }, { type: "board", title: "Issues", kind: "issue" }],
    },
  },
  ...BENCHES,
];

export const DRAFTS = [
  {
    id: "app_incidents", owner: "person_ada", by: "agent_forge07", version: 3,
    manifest: {
      name: "Incident log", tagline: "What broke, who's on it, whether it's over", icon: "siren", accent: "#df6a6a", team: "platform",
      kinds: [{
        id: "incident", name: "Incident", title: "what",
        fields: [f("what", "What's happening", "text"), f("severity", "Severity", "choice", { options: ["Minor", "Major", "Critical"] }), f("service", "Service", "text"), f("lead", "Lead", "person"), note("impact", "Impact"), note("public", "Public update"), note("mitigation", "Mitigation"), note("cause", "Root cause"), note("followup", "Follow-up and owner")],
        stages: ["Open", "Contained", "Closed"],
        steps: [step("Open", "Contained", "Contained"), step("Contained", "Closed", "Close")],
      }],
      views: [{ type: "board", title: "Incidents", kind: "incident" }, { type: "table", title: "History", kind: "incident" }],
    },
  },
  {
    id: "app_contracts", owner: "person_mei", by: "agent_forge07", version: 2,
    manifest: {
      name: "Contract tracker", tagline: "What we've signed and when it renews", icon: "scroll", accent: "#b99557", team: "finance",
      kinds: [{
        id: "contract", name: "Contract", title: "party", amount: "value",
        fields: [f("party", "With", "text"), f("kind", "Kind", "choice", { options: ["Supplier", "Customer", "Lease"] }), f("value", "Yearly value", "money"), f("renews", "Renews on", "date"), note("terms", "Terms and obligations"), person("lead", "Contract owner"), date("notice", "Notice deadline"), note("outcome", "Renewal decision")],
        stages: ["In review", "Signed", "Ended", "Declined", "Renewal due"],
        steps: [step("In review", "Signed", "Approve", true), step("Signed", "Ended", "End"), step("In review", "Declined", "Withdraw"), step("Signed", "Renewal due", "Review renewal"), step("Renewal due", "Ended", "Retire agreement")],
      }],
      views: [{ type: "table", title: "Contracts", kind: "contract" }, { type: "calendar", title: "Renewals", kind: "contract" }],
    },
  },
  {
    id: "app_rooms", owner: "person_grace", by: "agent_forge07", version: 1,
    manifest: {
      name: "Room booking", tagline: "The good rooms, without the spreadsheet", icon: "door", accent: "#6da7d8", team: "people",
      kinds: [{
        id: "booking", name: "Booking", title: "what",
        fields: [f("what", "What for", "text"), note("guests", "Participants"), f("room", "Room", "choice", { options: ["Harbor, 52nd", "Observatory, 51st", "Library, 40th"] }), f("on", "Day", "date"), f("time", "Time", "choice", { options: ["Morning", "Midday", "Afternoon"] })],
        stages: ["Booked", "Cancelled"],
        steps: [step("Booked", "Cancelled", "Cancel")],
      }],
      views: [{ type: "calendar", title: "Bookings", kind: "booking" }, { type: "table", title: "List", kind: "booking" }],
    },
  },
];

/** The app the agents shape in the chat, before anyone has asked for changes. */
export const KITS = {
  name: "Starter kits", tagline: "Everything a new colleague needs on day one", icon: "box", accent: "#c98ad0", team: "people",
  kinds: [{
    id: "kit", name: "Kit", title: "who", amount: "cost",
    fields: [f("who", "New colleague", "text"), f("laptop", "Laptop", "choice", { options: ["Light, 13-inch", "Standard, 14-inch", "Workstation, 16-inch"] }), f("supplier", "Supplier", "choice", { options: ["Copperline IT", "Dovetail Office"] }), f("extras", "Anything else", "text", maybe), f("cost", "Cost", "money"), note("tracking", "Order reference"), note("asset", "Asset tag")],
    stages: ["Asked", "Approved", "Ordered", "Received", "Issued", "Cancelled"],
    steps: [step("Asked", "Approved", "Approve", true), step("Approved", "Ordered", "Mark ordered"), step("Ordered", "Received", "Confirm delivery"), step("Received", "Issued", "Issue to colleague"), step("Asked", "Cancelled", "Withdraw")],
  }],
  views: [{ type: "board", title: "Kits", kind: "kit" }, { type: "table", title: "All kits", kind: "kit" }],
  links: [{ kind: "kit", stage: "Approved", label: "Raise a purchase order", command: "books.request_po", fill: { vendor: "supplier", purpose: "who", amount: "cost" } }],
};
