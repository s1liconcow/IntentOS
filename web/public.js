// Export a standalone page. No runtime dependency on the desk, its storage,
// private record identifiers, signing keys, or a privileged callback endpoint.
import { el } from "./ui.js";

const fields = {
  jobs: ["title", "team", "level", "location", "description", "criteria", "start"],
  status: ["service", "public"],
};

export function publicFields(r) {
  if (!r) return {};
  const keys = fields[r.kind === "role" ? "jobs" : "status"];
  return { stage: r.stage, ...Object.fromEntries(keys.map((k) => [k, r.fields[k]])) };
}

export function download(name, blob) {
  const url = URL.createObjectURL(blob);
  el("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// This function is embedded verbatim. All dynamic values are in text nodes
// or escaped attributes. Application files cannot select their own command.
function apply() {
  for (const form of document.forms) form.onsubmit = (event) => {
    event.preventDefault();
    const application = Object.fromEntries(new FormData(form));
    const a = document.createElement("a");
    a.download = "application.json";
    a.href = URL.createObjectURL(new Blob([JSON.stringify(application)], { type: "application/json" }));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    form.querySelector("output").textContent = "Send application.json to the hiring team. Nothing has been sent yet.";
  };
}

const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
export function boardHTML(board, page, contact) {
  const jobs = page === "jobs";
  const title = jobs ? "Open positions" : "Service updates";
  const article = (item) => {
    const f = Object.fromEntries([...fields[page], "stage", "id"].map((k) => [k, escape(item[k])]));
    if (!jobs) return `<article><small>${f.stage}</small><h2>${f.service}</h2><p>${f.public}</p></article>`;
    return `<article><small>${f.team} · ${f.level} · ${f.location}</small>
      <h2>${f.title}</h2><p>${f.description}</p><h3>What we look for</h3><p>${f.criteria}</p>
      <p>Target start date ${f.start}</p>
      <details><summary>Apply for this position</summary><form>
      <p>Download your application, then send the file to ${escape(contact)}.</p>
      <input type="hidden" name="listing" value="${f.id}">
      <label>Full name<input required maxlength="120" name="name"></label>
      <label>Email<input required type="email" maxlength="200" name="email"></label>
      <label>Skills and experience<textarea required rows="5" maxlength="400" name="skills"></textarea></label>
      <label>Portfolio or work sample (optional)<input maxlength="400" name="portfolio"></label>
      <button>Download application</button><output></output></form></details></article>`;
  };
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <title>${title} · Halden Rowe</title>
    <style>*{box-sizing:border-box}body{font:16px/1.55 system-ui;background:#f2f5f3;color:#153632;margin:4vw auto;padding:20px;max-width:760px}
    h1,h2{font:normal 2rem Georgia,serif;margin:.4em 0}h1{font-size:clamp(2.4rem,7vw,4rem)}article{background:white;padding:5%;margin:24px 0;border-radius:16px;overflow-wrap:anywhere}
    small,summary{color:#046453;font-weight:600}summary,button{cursor:pointer}p{white-space:pre-wrap}
    input,textarea,button{display:block;width:100%;font:inherit;padding:10px;border:1px solid #87aca6;border-radius:8px;margin:.25em 0 1em}
    input[type=hidden]{display:none}button{background:#046453;color:white}</style>
    <header><b>Halden Rowe</b><h1>${title}</h1>Updated ${new Date().toISOString().slice(0,10)}</header>
    <main>${board.filter((item) => item.page === page).map(article).join("") || "<p>No current listings.</p>"}</main>
    ${jobs ? "<script>(" + apply.toString() + ")()</script>" : ""}</html>`;
}

export function application(text, records) {
  const data = JSON.parse(text);
  const role = records.find((r) => r.app === "app_hr" && r.kind === "role" && r.listing && r.listing === data?.listing);
  if (!role) throw new Error("This file does not match a current job listing.");
  const fields = { role: role.id };
  for (const key of ["listing", "name", "email", "skills", "portfolio"]) {
    if (key === "portfolio" && !data[key]) continue;
    if (typeof data[key] !== "string" || !data[key].trim() || data[key].length > 400) throw new Error("Check " + key + " in the application.");
    fields[key] = data[key].trim();
  }
  return fields;
}
