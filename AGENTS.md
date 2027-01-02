# Completing IntentOS changes

The repository owner wants each completed change merged into `main`, pushed to `origin/main` and deployed to [intentos.challoner.dev](https://intentos.challoner.dev/) through the Cloudflare MCP server. Apply any newer instructions from the owner.

- Fetch `origin/main` and integrate incoming work on `main`. Preserve local changes. Check the diff and run the relevant tests listed in README.md on the integrated tree. Build the site with `./build.sh`.
- Commit on `main`, push without forcing and confirm the remote contains the commit. Use the authenticated Cloudflare MCP connection to find the Pages project already serving the exact domain. Keep credentials and upload tokens out of the repository and logs.
- Run `node tools/upload.mjs --plan` to check the live index against `tools/live-manifest.json` and generate the two Pages manifests. Through Cloudflare MCP, use the matched project’s upload token only on the Pages asset endpoints. Publish `stage` first. Verify the new assets on the public domain, then publish `final`. This keeps the previous version available for already-open tabs.
- Include `tools/pages-worker.js` as `_worker.js` and `tools/pages-routes.json` as `_routes.json` in both Pages deployments. Omitting them removes the hosted Wisp gateway. Check `/wisp/` and verify an allowed TLS connection and a rejected destination before switching the index.
- Check the public site, the new version’s files and `/about/`. After verifying the deployment, record the active manifest in `tools/live-manifest.json` and push that bookkeeping commit. Report the remote commit, deployed version and test results. If authentication or deployment fails, give the last verified live version and explain what remains.
