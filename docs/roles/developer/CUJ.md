# App owner and developer

1. Use Forge → Issues to file a problem or feature request with reproduction steps and priority. Link it to the app, assign it and start work. A repository belongs to the person who owns the app.
2. Open Forge → New branch. Choose a starting draft or a new app ID. Review the input, edit the Rhai program and describe the change. The supplied example builds a request queue. The existing-app example adds an optional field.
3. Commit directly and run the build, or sign **Delegate commit and build**. The worker commits and builds under its own identity. Inspect the Git ID, generated changes, build output and history. Failure leaves the live app unchanged.
4. Ask Sam or Victoria for review. Address a change request with a new commit. A stale branch needs a fresh proposal from current main. Only the current passing tip can merge. Publication is a separate decision.
5. Open the published app, add a record and verify its access rules. In Issues, link the merged revision, verify the resolution and close the issue.
6. Download the Git bundle and run `git clone app_requests.bundle requests` followed by `git -C requests fsck --strict`. Each tree contains the input and script. Keep this internal repository private.

A script cannot issue host commands or grant permissions. To propose a correction, create a new revision. Existing data, approval edges and required fields must remain compatible.

After publishing the merged app, choose **Deploy from Forge** in Outside world. Deliver and compare the health result with the exact revision. Roll back the simulated endpoint. The published desk app remains available, and attempting to deploy an obsolete revision must fail.
