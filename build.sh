#!/bin/sh
# Builds everything the page serves into dist/web, or what tests/cluster.mjs needs (./build.sh native).
# Needs: Rust with the wasm32-unknown-unknown and aarch64-unknown-linux-musl targets, cargo-zigbuild
# (pip install ziglang cargo-zigbuild), Node 24.20+ with npm, and curl, dpkg-deb and mkfs.ext4 for the old service desk.
# The meeting client also needs wasm-bindgen-cli 0.2.131.
set -eu
cd "$(dirname "$0")"
UNKERNEL=0.3.0-261211-8c60aa6
FZSTD=0.1.1
NOVNC=1.7.0

for app in books desk; do (cd apps/$app && cargo build -q --release --target wasm32-unknown-unknown); done
(cd tools/pack && cargo build -q --release)
pack() { tools/pack/target/release/pack "apps/$1/target/wasm32-unknown-unknown/release/$1.wasm" "$2" "$3"; }

if [ "${1:-}" = native ]; then
  mkdir -p dist/native
  cp apps/books/app.toml apps/books/schema.sql dist/native/
  cp apps/desk/app.toml dist/native/desk.toml
  cp apps/desk/schema.sql dist/native/desk.sql
  cp apps/tickets/app.toml dist/native/tickets.toml
  cp apps/tickets/schema.sql dist/native/tickets.sql
  (cd volumed && cargo build -q --release)
  apps/tickets/pack.sh amd64 "${CARGO_TARGET_DIR:-volumed/target}/release/volumed" dist/native/legacy
  touch dist/native/legacy/ready
  for app in books desk; do pack $app "$(rustc -vV | sed -n 's/^host: //p')" dist/native/$app.cwasm; done
  cargo build -q -p noded
  exit
fi

if [ ! -d node_modules/ws ] || [ ! -d node_modules/ipaddr.js ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  npm ci --ignore-scripts
fi
cargo build -q -p meet
(cd apps/call && cargo build -q --release --target wasm32-unknown-unknown)
cargo build -q --release -p conference --features hosted --target wasm32-unknown-unknown
wasm-bindgen --target web --no-typescript --out-name room --out-dir dist/meeting \
  target/wasm32-unknown-unknown/release/conference.wasm
cp tools/meeting-worker.js dist/meeting/
cargo zigbuild -q --release --target aarch64-unknown-linux-musl -p noded
rm -rf dist/web
mkdir -p dist/web/vendor dist/npm
cp -r web/* dist/web/
wasm-bindgen --target web --no-typescript --out-name meeting --out-dir dist/web \
  apps/call/target/wasm32-unknown-unknown/release/call.wasm
cp apps/books/app.toml apps/books/schema.sql dist/web/
cp apps/desk/app.toml dist/web/desk.toml
cp apps/tickets/app.toml dist/web/tickets.toml
cp apps/tickets/schema.sql dist/web/tickets.sql
cp apps/desk/schema.sql dist/web/desk.sql
for app in books desk; do
  pack $app aarch64-unknown-linux-musl dist/$app.cwasm
  gzip -9nc dist/$app.cwasm > dist/web/$app.bin
done
gzip -9nc target/aarch64-unknown-linux-musl/release/noded > dist/web/noded.bin
# The old service desk and its disk. The page fetches these when someone opens it.
(cd volumed && cargo zigbuild -q --release --target aarch64-unknown-linux-musl)
apps/tickets/pack.sh arm64 "${CARGO_TARGET_DIR:-volumed/target}/aarch64-unknown-linux-musl/release/volumed" dist/legacy
gzip -9nc dist/legacy/volumed > dist/web/volumed.bin
cp dist/legacy/root.tar.gz dist/web/legacy-root.bin
cp dist/legacy/disk.img.gz dist/web/legacy-disk.bin
cp dist/legacy/items.json dist/web/legacy-items.json
if [ ! -d dist/npm/node_modules/unkernel ]; then
  npm install --silent --no-save --ignore-scripts --prefix dist/npm "unkernel@$UNKERNEL" "fzstd@$FZSTD"
fi
mkdir -p dist/web/vendor/unkernel
cp -r dist/npm/node_modules/unkernel/dist/web.mjs dist/npm/node_modules/unkernel/dist/_chunks dist/npm/node_modules/unkernel/dist/unkernel.wasm \
  dist/npm/node_modules/unkernel/THIRD-PARTY.md dist/web/vendor/unkernel/
for f in LICENSE LICENSE-MIT; do cp "dist/npm/node_modules/unkernel/$f" "dist/web/vendor/unkernel/$f.txt"; done
cp dist/npm/node_modules/fzstd/esm/index.mjs dist/web/vendor/fzstd.mjs
node tools/split-assets.mjs

# Browser assets are only fetched by the page when the Chrome window opens.
if [ ! -d dist/vnc/node_modules/@novnc/novnc ]; then
  npm install --no-save --ignore-scripts --prefix dist/vnc "@novnc/novnc@$NOVNC"
fi
cp -r dist/vnc/node_modules/@novnc/novnc dist/web/vendor/novnc
if [ -n "${INTENTOS_BROWSER_CHUNKS:-}" ]; then
  cp -r "$INTENTOS_BROWSER_CHUNKS" dist/web/vendor/browser
else
if [ ! -f dist/browser/chromium.gz ]; then
  node --use-env-proxy --use-system-ca tools/build-browser.mjs
fi
if [ ! -f dist/browser/chunks-2m/index.json ] || [ dist/browser/chromium.gz -nt dist/browser/chunks-2m/index.json ] || [ tools/pack-browser.mjs -nt dist/browser/chunks-2m/index.json ]; then
  node tools/pack-browser.mjs
fi
cp -r dist/browser/chunks-2m dist/web/vendor/browser
fi
node --input-type=module -e '
  import { readFileSync, writeFileSync } from "node:fs";
  const file = "dist/web/vendor/browser/index.json", index = JSON.parse(readFileSync(file));
  if (process.env.INTENTOS_WISP_URL) {
    const gateway = new URL(process.env.INTENTOS_WISP_URL);
    if (gateway.protocol !== "wss:") throw Error("Use a secure Wisp gateway");
    index.wisp = gateway.href;
    writeFileSync(file, JSON.stringify(index));
  }
'

# Everything but the page itself goes in a folder named for its contents. Caches may keep those files
# for hours, and a new page must never run with an old script.
cd dist/web
v="v-$(find . -type f ! -name index.html ! -name 404.html | sort | xargs sha256sum | sha256sum | cut -c1-10)"
mkdir "$v"
for f in *; do case "$f" in index.html|404.html|v-*) ;; *) mv "$f" "$v/" ;; esac; done
sed -i "s|\./style.css|./$v/style.css|; s|\./main.js|./$v/main.js|" index.html
# The landing page, at /about.
cp -r ../../landing about
