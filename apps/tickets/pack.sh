#!/bin/sh
# Collects what a node needs to run the old service desk: pack.sh <amd64|arm64> <volumed binary> <folder>.
# The program and its libraries are Ubuntu 14.04's own packages, checked against the digests in packages.txt.
set -eu
arch=$1 volumed=$2 out=$3
here=$(cd "$(dirname "$0")" && pwd)
case $arch in
  amd64) from=https://archive.ubuntu.com/ubuntu triple=x86_64-linux-gnu loader=lib64/ld-linux-x86-64.so.2 ;;
  arm64) from=https://ports.ubuntu.com/ubuntu-ports triple=aarch64-linux-gnu loader=lib/ld-linux-aarch64.so.1 ;;
esac
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/deb" "$tmp/all" "$tmp/root/usr/bin" "$tmp/root/lib" "$tmp/root/usr/share/doc" "$tmp/disk" "$out"
while read -r a sum path; do
  [ "$a" = "$arch" ] || continue
  curl -fsS --retry 3 -o "$tmp/deb/p.deb" "$from/pool/${path}_$arch.deb"
  echo "$sum  $tmp/deb/p.deb" | sha256sum -c --quiet
  dpkg-deb --fsys-tarfile "$tmp/deb/p.deb" | tar -x -C "$tmp/all" --exclude='*/ld-linux-x86-64.so.2'
done < "$here/packages.txt"
# Only what Fossil loads, each as a plain file under the name it's asked for.
cp "$tmp/all/usr/bin/fossil" "$tmp/root/usr/bin/"
mkdir -p "$tmp/root/$(dirname $loader)" "$tmp/root/lib/$triple"
cp "$tmp/all/lib/$triple/ld-2.19.so" "$tmp/root/$loader"
for lib in libc.so.6 libdl.so.2 libpthread.so.0 libz.so.1 libssl.so.1.0.0 libcrypto.so.1.0.0; do cp -L "$tmp/all/lib/$triple/$lib" "$tmp/root/lib/$triple/"; done
cp -L "$tmp/all/usr/lib/$triple/libsqlite3.so.0" "$tmp/root/lib/$triple/"
for p in fossil libc6 libsqlite3-0 libssl1.0.0 zlib1g; do mkdir "$tmp/root/usr/share/doc/$p"; cp -L "$tmp/all/usr/share/doc/$p/copyright" "$tmp/root/usr/share/doc/$p/"; done
printf '#!/usr/bin/fossil\nrepository: /data/tickets.fossil\n' > "$tmp/root/app.cgi"
chmod -R u=rwX,go=rX "$tmp/root"; chmod 755 "$tmp/root/app.cgi" "$tmp/root/usr/bin/fossil" "$tmp/root/$loader"
tar -C "$tmp/root" --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner -c . | gzip -9n > "$out/root.tar.gz"
# The old server's disk, as an image.
cp "$here/data/tickets.fossil" "$tmp/disk/"
"${MKFS_EXT4:-/usr/sbin/mkfs.ext4}" -qq -F -b 4096 -m 0 -N 256 -J size=4 -U 6e2f6f1c-9f0e-4a55-9d1b-0c5f3f6a1404 \
  -E hash_seed=6e2f6f1c-9f0e-4a55-9d1b-0c5f3f6a1404,lazy_itable_init=0,lazy_journal_init=0 -d "$tmp/disk" "$tmp/disk.img" 24M
gzip -9nc "$tmp/disk.img" > "$out/disk.img.gz"
cp "$here/data/items.json" "$out/"
cp "$volumed" "$out/volumed"
