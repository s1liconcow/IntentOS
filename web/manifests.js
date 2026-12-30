// Thin apps as the platform stores them: a description of records, steps and views. There is no code in one.

const f = (id, label, type, more) => ({ id, label, type, ...more });
const maybe = { optional: true };
const step = (from, to, label, approve) => ({ from, to, label, ...(approve && { approve }) });

export const LIVE = [
  {
    id: "app_crm", owner: "person_tomas", by: "agent_forge07", version: 6, published_by: "person_victoria",
    manifest: {
      name: "Deals", tagline: "Who we're selling to, and how close it is", icon: "handshake", accent: "#e8925a",
      kinds: [{
        id: "deal", name: "Deal", title: "company", amount: "value",
        fields: [f("company", "Company", "text"), f("contact", "Contact", "text"), f("value", "Value", "money"), f("close", "Expected close", "date"), f("next", "Next step", "text", maybe)],
        stages: ["Lead", "Qualified", "Proposal", "Won", "Lost"],
        steps: [step("Lead", "Qualified", "Qualify"), step("Qualified", "Proposal", "Send proposal"), step("Proposal", "Won", "Sign off", true), step("Proposal", "Lost", "Mark lost")],
      }],
      views: [{ type: "board", title: "Pipeline", kind: "deal" }, { type: "table", title: "All deals", kind: "deal" }],
    },
  },
  {
    id: "app_hr", owner: "person_nadia", by: "agent_forge07", version: 4, published_by: "person_victoria",
    manifest: {
      name: "People", tagline: "Who works here, who's away, who's joining", icon: "people", accent: "#5fae9b",
      kinds: [
        {
          id: "leave", name: "Time away", title: "what",
          fields: [f("what", "What for", "text"), f("from", "From", "date"), f("to", "Until", "date")],
          stages: ["Asked", "Approved", "Declined"],
          steps: [step("Asked", "Approved", "Approve", true), step("Asked", "Declined", "Decline", true)],
        },
        {
          id: "role", name: "Open role", title: "title",
          fields: [f("title", "Role", "text"), f("team", "Team", "choice", { options: ["Engineering", "Finance", "People", "Sales"] }), f("level", "Level", "choice", { options: ["Mid", "Senior", "Staff"] }), f("start", "Start date", "date")],
          stages: ["Open", "Interviewing", "Offer", "Hired"],
          steps: [step("Open", "Interviewing", "Start interviews"), step("Interviewing", "Offer", "Make offer"), step("Offer", "Hired", "Accepted")],
        },
      ],
      views: [{ type: "directory", title: "Directory" }, { type: "calendar", title: "Time away", kind: "leave" }, { type: "board", title: "Hiring", kind: "role" }],
    },
  },
  {
    id: "app_fleet", owner: "person_nadia", by: "agent_atlas", version: 2, published_by: "person_sam",
    manifest: {
      name: "Agent tasks", tagline: "What the agents have been asked to do", icon: "nodes", accent: "#8f9bea",
      kinds: [{
        id: "task", name: "Task", title: "what",
        fields: [f("what", "Task", "text"), f("agent", "Agent", "text"), f("app", "For", "text")],
        stages: ["Queued", "Working", "Done"],
        steps: [step("Queued", "Working", "Start"), step("Working", "Done", "Finish")],
      }],
      views: [{ type: "board", title: "Tasks", kind: "task" }],
    },
  },
];

export const DRAFTS = [
  {
    id: "app_incidents", owner: "person_ada", by: "agent_forge07", version: 3,
    manifest: {
      name: "Incident log", tagline: "What broke, who's on it, whether it's over", icon: "siren", accent: "#df6a6a",
      kinds: [{
        id: "incident", name: "Incident", title: "what",
        fields: [f("what", "What's happening", "text"), f("severity", "Severity", "choice", { options: ["Minor", "Major", "Critical"] }), f("service", "Service", "text"), f("lead", "Lead", "person")],
        stages: ["Open", "Contained", "Closed"],
        steps: [step("Open", "Contained", "Contained"), step("Contained", "Closed", "Close")],
      }],
      views: [{ type: "board", title: "Incidents", kind: "incident" }, { type: "table", title: "History", kind: "incident" }],
    },
  },
  {
    id: "app_contracts", owner: "person_mei", by: "agent_forge07", version: 2,
    manifest: {
      name: "Contract tracker", tagline: "What we've signed and when it renews", icon: "scroll", accent: "#b99557",
      kinds: [{
        id: "contract", name: "Contract", title: "party", amount: "value",
        fields: [f("party", "With", "text"), f("kind", "Kind", "choice", { options: ["Supplier", "Customer", "Lease"] }), f("value", "Yearly value", "money"), f("renews", "Renews on", "date")],
        stages: ["In review", "Signed", "Ended"],
        steps: [step("In review", "Signed", "Approve", true), step("Signed", "Ended", "End")],
      }],
      views: [{ type: "table", title: "Contracts", kind: "contract" }, { type: "calendar", title: "Renewals", kind: "contract" }],
    },
  },
  {
    id: "app_rooms", owner: "person_grace", by: "agent_forge07", version: 1,
    manifest: {
      name: "Room booking", tagline: "The good rooms, without the spreadsheet", icon: "door", accent: "#6da7d8",
      kinds: [{
        id: "booking", name: "Booking", title: "what",
        fields: [f("what", "What for", "text"), f("room", "Room", "choice", { options: ["Harbor, 52nd", "Observatory, 51st", "Library, 40th"] }), f("on", "Day", "date"), f("time", "Time", "choice", { options: ["Morning", "Midday", "Afternoon"] })],
        stages: ["Booked", "Cancelled"],
        steps: [step("Booked", "Cancelled", "Cancel")],
      }],
      views: [{ type: "calendar", title: "Bookings", kind: "booking" }, { type: "table", title: "List", kind: "booking" }],
    },
  },
];

/** The app the agents shape in the chat, before anyone has asked for changes. */
export const KITS = {
  name: "Starter kits", tagline: "Everything a new colleague needs on day one", icon: "box", accent: "#c98ad0",
  kinds: [{
    id: "kit", name: "Kit", title: "who", amount: "cost",
    fields: [f("who", "New colleague", "text"), f("laptop", "Laptop", "choice", { options: ["Light, 13-inch", "Standard, 14-inch", "Workstation, 16-inch"] }), f("supplier", "Supplier", "choice", { options: ["Copperline IT", "Dovetail Office"] }), f("extras", "Anything else", "text", maybe), f("cost", "Cost", "money")],
    stages: ["Asked", "Approved", "Ordered"],
    steps: [step("Asked", "Approved", "Approve", true), step("Approved", "Ordered", "Mark ordered")],
  }],
  views: [{ type: "board", title: "Kits", kind: "kit" }, { type: "table", title: "All kits", kind: "kit" }],
  links: [{ kind: "kit", stage: "Approved", label: "Raise a purchase order", command: "books.request_po", fill: { vendor: "supplier", purpose: "who", amount: "cost" } }],
};
