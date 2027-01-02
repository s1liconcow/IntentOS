# Running the company rehearsal

Open **Outside world → Journeys → Open company rehearsal**. Choose **Run all 84**. You can also start at `/?practice`. Use a current browser that supports JSPI. The run creates two Linux nodes, objects and session keys in memory. The desktop’s database and the ordinary story and scheduler are left alone. Closing or reloading the tab discards this company.

Each check uses a demo identity through the signed client. The runner plays both sides of human approvals using separate demo keys. Expand a completed row for its observed result, related object and last committed command. Download the JSON for command IDs, actors, cells, slots and expected refusals between checks. The download is a test report. It contains neither private keys nor a portable copy of the log. A failure stops the run and leaves later steps unverified.

## What a successful check means

[The catalog](../web/journeys.json) lists all 84 journeys and what a production operator would look for. [The rehearsal](../web/rehearsal.js) exercises one representative route through each journey. Use the recorded observation to see exactly what ran. For example the wire check settles a USD vendor payment. It does not execute an FX trade. The call check receives a response on a fictional line. It does not record audio.

Fifty checks use app commands, simulations of specific outside services or both. The other 34 use [department forms](../web/procedures.json) in **Outside world → Operations**. Choose a named operator, inspect the reference and measures, and send the request or delegate preparation. In **Activity**, switch to Victoria to inspect the server’s expected result and sign. Switch back to the requester and choose **Deliver**. A delivery refusal leaves the same instruction available to retry. A department form simulates the decision and receipt for a business step. It does not implement a complete specialized business system. For example, a restore drill compares measured duration with an objective. The independent takeover tests actually kill and freeze nodes.

| Journey numbers | What to inspect | Where to try it manually |
|---|---|---|
| 1–6 | Two-way correspondence, calendar conflict and RSVP, team thread, call, text retry and signed mail | Send & receive, Activity, Room booking, Chat |
| 7–10 | Public fields, listing withdrawal, candidate intake, portal seat limit and partner acknowledgment | Public sites, People, Operations, Send & receive |
| 11–16 | Initial denial, granted permissions, returned equipment, terminated access, SLA and reclaimed seats | Directory, Activity, Operations, Service desk |
| 17–22 | Screened and hired candidate, checked offer, onboarding, manager-approved leave, calibrated review, promotion | People, Interview planner, Pay review, Directory |
| 23–26 | Gross, withheld and net pay, bank settlement, benefit enrollment and authority receipt | Bank & payroll, Activity |
| 27–33 | Verified supplier, approval, receipt, invoice variance, ACH recovery, equipment card and travel limit | Purchase orders, Bank & payroll, Operations |
| 34–41 | Cash movements, plan, wire, balanced journal, close, tax, depreciation and insurance calculations | Bank & payroll, Cash forecast, Bank match, Operations |
| 42–53 | Won deal and handoff, quote, provisioning, usage, invoice, collection, reversal, cancellation and dunning | Deals, Quote desk, Operations, Bank & payroll |
| 54–56 | Suppression count, approved creative, budget, sample delivery and aggregate cost per conversion | Copy desk, Campaign budget, Operations, Activity |
| 57–62 | Countersignature response, renewal notice, legal hold counts, limited export, screening and board report | Contract tracker, Activity, Operations |
| 63–69 | Equipment, badge, inventory reservations, shipment, warranty return, inspected lot and field time | Send & receive, Activity, Operations |
| 70–76 | Git revision, sandbox result, release read-back, status withdrawal, containment and rotation counts | Forge, App store, Incident log, Public sites, Operations |
| 77–84 | Versioned document, recurring agent checkpoint, import, private receipt, local model suggestion, reporting, restore and eligibility drill | Artifacts, Forge, Activity, Operations |

## Check workspace access and mail

Use the [directory and mail walkthrough](../README.md#administer-the-workspace) on the regular desktop. The additional access checks run separately from the 84 journeys. Try receiving the [sample order](order.eml) as Lena, replying as Tomas and looking for the conversation as Sam. Sam can change routing from the office. Reading the conversation requires Sales membership.

The node checks membership both for the channel and for access to a personal transport receipt linked to it. Removing a member cuts off those reads and pending deliveries. Replication between the two nodes takes time. Chat and mail reads fail closed once the directory is more than five seconds stale. Revocation cannot recall downloaded messages or copies made outside the demo.

## Follow one employee

1. As Nadia, create an Engineering role and have Victoria approve it. Publish it. As Nadia, simulate an application from **Mina Farahani** in Public sites. Review the received fields in Activity before importing them. Fill the interview and offer fields in People. Obtain approval, accept the offer and start onboarding.
2. Use **Show directory reference** on the employee. Share the employee ID with Sam. In People → Directory, Sam selects **Grant Engineering access** for Mina. The node checks the local Desk replica for the matching hire. The candidate ID alone is insufficient. IT sees the reference without access to confidential notes.
3. Provision the demo account, badge and encrypted laptop as Sam. Choose **Deliver** in Activity and record the results in the employee plan. Confirm setup and check-in. As Mina, send a message and request leave. As Grace, approve the dates. Mina can request an order but initially has no purchase approval limit.
4. As Mei, prepare **Employee payroll** for March 2027 at $5,000. Victoria must release it. Post and reconcile the deposit. Prepare the withholding return against the reconciled instruction, then sign and settle that separately. The example uses fictional flat 20% withholding. The separate **Payroll** option pays an existing fixture, Jordan Rice.
5. Create a review from the active employee with the same manager and Mina selected as the subject. Complete reflection, feedback, calibration, approval and sharing. Use **Show directory reference** on that review. Victoria signs the promotion in Directory. Verify the $5,000 purchase approval limit on someone else’s order and the new $6,000 gross pay in the following month.
6. Arrange handover and record equipment return. In Activity, revoke the simulated resources under their respective owners. Approve departure in People and end access as Sam in Directory. The two actions are separate. Check the employee and assistant can no longer sign requests, and that Finance cannot prepare another month. Use the temporary rehearsal for a reversible exercise.

Mina is a pre-enrolled, initially blocked identity. The demo matches a unique fixture name, approved Engineering opening and manager with opaque HR record IDs. Real identity proofing, stable personnel identifiers, effective dates across jurisdictions, and distributed revocation guarantees would require additional work. Directory and HR changes propagate between nodes. An unrecognized reference fails closed.

## Follow money and operations

- **Payables** — Request an order from Northstar, Hetzner or Isola Hotels. A different authorized person approves. The requester confirms delivery. Finance matches the exact supplier invoice before preparing a payment. The requester and preparer cannot release it. A lost acknowledgment keeps funds reserved. Look up the original before settling. A return preserves the first journal and adds a reversing entry. A new release increments the attempt and rejects old responses.
- **Receivables** — INV-204 is a $1,250 debit mandate. INV-205 is an $850 card authorization. These are fixed examples. Reconcile a deposit, return it, and inspect the original and reversing entries in the statement. The independent Bank match and Cash forecast teaching cases keep their own fixtures.
- **Department chains** — Reuse the reference within each chain. For NORTHSTAR, run 61 then 27. For ORIEL, run 9 → 44 → 45 → 48 → 49, then 47. For NEWS-Q3, run 55 before 56. For LOT-8, run 68 → 65 → 66 → 67. Try reserving quarantined units or reporting more conversions than eligible contacts.
- **Code** — Assign a commit and build from Forge. A different authorized person checks the exact revision and merges it. Publish the resulting draft in App store, then use Deploy from Forge. Delivery checks the Git object against the currently published version. Withdrawing that simulated deployment leaves the published app and Git history intact.

## Where trust ends

The company owns its workflows. Mock counterparties provide transport responses, bank entries, equipment status and acknowledgments. No user-entered URL is fetched. The model is a local keyword classifier. Outside text is untrusted data. Cedar checks the acting identity, target, permitted service and location. Agents also need their scope, owner and exact signed job for these requests. A demo participant can play an outside party through an authorized session. Production would need separately authenticated callbacks, verified financial and legal credentials, stronger identity assurance, durable delivery workers, and reconciliation to actual statements and filings.

```sh
./build.sh native
RECEIPTS=/tmp/receipts.json node tests/cluster.mjs enterprise outside banking departments
node tests/cluster.mjs directory access mailchat
node tests/email.mjs
./build.sh
node serve.mjs &
node tests/page.mjs "" practice outside recruiting employment recurring directory mailchat
```
