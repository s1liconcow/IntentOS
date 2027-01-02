# Engineering responder

As Ada, open Incident log after publication. Record the affected service, impact, severity and incident lead. Coordinate in the engineering channel. Put only the customer-facing message in Public update. Use **List publicly** and inspect the preview before exporting the status page.

Record mitigation and move to Contained. Update the public message and list again if needed. Enter a root cause, follow-up and responsible owner before closing. Changing an incident removes the old listing. Replace the externally hosted file with the new export.

For an app defect, open Forge → Issues. Select a repository, record priority and reproduction steps, assign an engineer and start work. An app owner can propose the fix from the card. Link the merged revision and record a resolution. Verify, close or reopen. A report may instead be closed with a reason and no code.

**Boundary** — A branch name or a revision from another repository cannot establish a verified fix. Internal incident details never enter the public projection.

In Bug hunt, run builds to narrow the regression, test the proposed repair and have Grace **Merge the repair**. In Release watch, ask tracer-09 to progress the rollout. Verify the release pauses if the linked fix still lacks sign-off. Review failure rates at each traffic level before an independent approver chooses **Release to everyone**. The two cases simulate a rollout with sample traffic.
