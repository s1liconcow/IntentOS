// Serves the built desk and its loopback-only Wisp gateway. node serve.mjs [port]
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { attachWisp, localOrigin, settings } from "./tools/wisp.mjs";

const here = import.meta.dirname, root = existsSync(join(here, "dist/web")) ? join(here, "dist/web") : here;
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".json": "application/json" };

export function deskServer(config = settings()) {
  const server = createServer(async (req, res) => {
    try {
      const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname));
      let body = await readFile(join(root, path.endsWith("/") ? `${path}index.html` : path));
      const origin = localOrigin(req);
      if (origin && path.endsWith("/vendor/browser/index.json") && config.sites.length) {
        const index = JSON.parse(body);
        // An explicitly configured deployment gateway takes precedence over local development.
        if (!index.wisp) body = JSON.stringify({ ...index, wisp: origin.replace("http:", "ws:") + "/wisp/",
          wispSites: config.sites, wispCA: config.ca });
      }
      res.writeHead(200, { "content-type": types[extname(path) || ".html"] ?? "application/octet-stream", "cache-control": "no-cache" }).end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  attachWisp(server, config);
  return server;
}

if (import.meta.main) {
  const port = Number(process.argv[2] ?? 8787);
  deskServer().listen(port, "127.0.0.1", () => console.log(`Open http://localhost:${port}`));
}
