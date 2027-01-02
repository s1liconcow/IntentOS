// What each rule says, in plain words. The words are the rules' own: a node sends them with the policy text.
export const RULES = {};
/** Rules the platform applies before any policy is asked. */
const BUILT_IN = { "org.restricted": "An organizational unit blocks this action", "agent.scope": "That isn't among the things this agent was given to do" };
export function learn(rules) { for (const r of rules) RULES[r.id] = r.about; Object.assign(RULES, BUILT_IN); }
learn([]);

export const KINDS = { permission: "Permission", spend: "Spending", rate: "Rate", place: "Place", agent: "Agents" };
export const ACTIONS = {
  view_calendar: "See a calendar", schedule: "Manage calendars and events", start_call: "Start a group call in chat",
  view_profile: "Review access history", grant_access: "Grant workplace access", promote_person: "Promote a colleague",
  view_exchange: "Read an exchange", exchange: "Open an exchange", receive_exchange: "Record a response", authorize_exchange: "Sign an operation",
  view_transfer: "Inspect a payment", view_bank: "Read the statement", pay_vendor: "Pay a vendor", prepare_transfer: "Prepare a payment",
  release_transfer: "Release a payment", file_tax: "File withholding", bank_event: "Record a bank response",
  view_prompt: "Read an invitation", answer_prompt: "Respond to a review",
  delegate: "Sign an assignment", cancel_job: "Cancel work", view_job: "See a schedule", edit_record: "Edit a record",
  release_record: "Release public fields", view_board: "Export public board", view_code: "See code", commit_code: "Commit to a branch",
  run_code: "Run a build", review_code: "Review a change", merge_code: "Merge to main",
  match_invoice: "Match invoice", withdraw_po: "Withdraw order", receive_po: "Confirm delivery",
  manage_chrome: "Manage Chrome policy",
  view_po: "See an order", view_ledger: "See the ledger", view_people: "See the directory", view_policy: "Read the rules", request_po: "Request an order", approve_po: "Approve an order",
  end_person: "End someone's access", end_agent: "Stop an agent", open_entity: "Set up the ledger", import: "Set up the desk",
  view_app: "See an app", draft_app: "Draft an app", publish_app: "Publish an app",
  view_record: "See a record", create_record: "Add a record", move_record: "Move a record along", approve_record: "Approve a record", auto_approve: "Approve by rule", work_record: "Work on a case",
  view_project: "See a budget", use_resource: "Do work that costs money", set_cap: "Set a budget",
  view_channel: "Read a channel", post_message: "Write in a channel", make_artifact: "Make an artifact", edit_artifact: "Edit an artifact", suggest_edit: "Suggest an edit", open_dm: "Message a colleague",
  view_tickets: "Open the service desk", view_ticket: "See a ticket", file_ticket: "File a ticket", change_ticket: "Change a ticket", close_ticket: "Close a ticket", record_outcome: "Record what an old app did",
};
