// Machine policy for the Debian Chromium guest. In Chromium URL filters a leading dot
// means the exact host only. Keep the internal start page and policy diagnostics reachable.
export const START = "http://home.intentos.test/";
export function managedPolicy(sites, company, ca) {
  return {
    ...(ca ? { CACertificates: [ca] } : {}),
    URLBlocklist: ["*"],
    URLAllowlist: ["http://.home.intentos.test:80", "chrome://policy", "chrome://management", "chrome://version", "chrome://newtab",
      ...sites.map((host) => `https://.${host}:443`)],
    ManagedBookmarks: [{ toplevel_name: company }, { name: "Start", url: START }, ...sites.map((name) => ({ name, url: `https://${name}/` }))],
    NewTabPageLocation: START, HomepageLocation: START, HomepageIsNewTabPage: false, ShowHomeButton: true,
    IncognitoModeAvailability: 1, BrowserGuestModeEnabled: false, BrowserSignin: 0,
    PasswordManagerEnabled: false, ExtensionInstallBlocklist: ["*"], DownloadRestrictions: 3,
  };
}

// The gateway operator can narrow the organization's allowlist. Keep Chromium,
// the guest's TLS connection checks, and its bookmarks on the same list.
export function allowedSites(policy, { wispSites }) {
  return policy.sites.filter((host) => !wispSites || wispSites.includes(host));
}

export function browserNetwork(sdk, policy, config, ready, headers) {
  const { wisp } = config;
  const sites = allowedSites(policy, config);
  const external = wisp && sdk.policyBackend(sdk.wispBackend(wisp, { headers }),
    ({ transport, port, name }) => transport === "tcp" && port === 443 && sites.includes(name),
    { connectByName: true });
  const net = sdk.fetchRoutes(external || undefined, {
    "home.intentos.test": () => {
      ready?.();
      return new Response(startPage({ ...policy, sites }, !!external), { headers: { "Content-Type": "text/html; charset=utf-8" } });
    },
  });
  return { net, sites };
}

// Only the browser guest has this route. No session keys, storage or node addresses cross into it.
export function startPage({ sites, version }, online) {
  const links = sites.filter((host) => /^[a-z0-9.-]+$/.test(host))
    .map((host) => online ? `<a href="https://${host}/">${host}</a>` : `<li>${host}</li>`).join("");
  return `<!doctype html><meta charset="utf-8"><title>IntentOS · Work bookmarks</title>
    <style>body{font:16px/1.6 system-ui;background:#f6f8fd;color:#243049;max-width:620px;padding:7% 7% 0;margin:auto}
    small{font-weight:bold;letter-spacing:2px;color:#3757ac}h1{font-size:32px;margin:8px 0}a{display:block;margin:10px 0;
    padding:10px 18px;border:1px solid #dae1ee;border-radius:12px;background:white;color:#2449a6;text-decoration:none;overflow-wrap:anywhere}
    a:hover{border-color:currentColor}code{font-size:15px}p{color:#425476}</style>
    <small>INTENTOS · MANAGED BROWSER</small><h1>Work bookmarks</h1>
    <p>${online ? "IT approves these sites for this desk." : "Local browsing only. This desk has no web gateway configured."}</p>
    ${links ? online ? links : `<h3>Approved sites</h3><ul>${links}</ul>` : "<p>All external sites are blocked.</p>"}
    <p>Policy version ${version}. Enter <code>chrome://policy</code> in the address bar to inspect Chromium’s active policies.</p>`;
}

export async function provision(vm, policy) {
  // Write as root before starting the desktop. Only the unprivileged user runs the browser.
  const setup = await vm.exec("sh", ["-ec", `
    test -x /usr/bin/chromium && test -x /usr/bin/Xtigervnc || exit 1
    # The distro's default login has passwordless sudo. Give Chromium its own account.
    useradd --create-home --shell /bin/sh browser
    mkdir -p /etc/chromium/policies/managed
    cat > /etc/chromium/policies/managed/intentos.json
    chmod 644 /etc/chromium/policies/managed/intentos.json
    install -d -m 1777 /tmp/.X11-unix
  `], { user: "root", input: JSON.stringify(policy) });
  if (setup.exitCode !== 0) throw Error(setup.stderr || "Chromium is missing from the guest disk.");
}

export async function launch(vm, size, log) {
  const proc = await vm.spawn("sh", ["-ec", `
    export DISPLAY=:1
    Xtigervnc :1 -geometry "$1" -depth 24 -localhost -nolisten tcp -SecurityTypes None -rfbport 5901 &
    server=$!
    until [ -S /tmp/.X11-unix/X1 ]; do kill -0 "$server"; sleep 0.1; done
    exec chromium --no-first-run --no-default-browser-check --disable-gpu --disable-background-networking \\
      --window-position=0,0 --window-size="$2" "${START}"
  `, "browser", size.join("x"), size.join(",")], { pty: false, user: "browser" });
  async function lines(stream) {
    for await (const chunk of stream.pipeThrough(new TextDecoderStream())) log(chunk);
  }
  lines(proc.stdout);
  lines(proc.stderr);
  return proc;
}
