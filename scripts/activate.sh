#!/bin/sh
# Install as /usr/local/sbin/mealsplit-activate on the target Linux host.
# /etc/mealsplit-url contains the public-facing base URL, including any prefix.
set -eu
PATH=/usr/sbin:/usr/bin:/sbin:/bin
umask 022
base=/opt/mealsplit
url=$(cat /etc/mealsplit-url)
url=${url%/}
case "$url" in https://*|http://127.0.0.1:*) ;; *) exit 1;; esac
exec 9>"$base/.activate.lock"
flock -n 9
old=$(readlink -e "$base/current")
case "$old" in "$base"/releases/*) ;; *) exit 1;; esac
if [ "$1" = rollback ]; then
  release=$(readlink -e "$base/previous")
  case "$release" in "$base"/releases/*) ;; *) exit 1;; esac
else
  src=$(realpath -e -- "$1")
  test -d "$src/dist"
  test -f "$src/mealsplit-server"
  test -f "$src/SHA256SUMS"
  unexpected=$(find "$src" ! -type f ! -type d -print -quit)
  test -z "$unexpected"
  release=$(mktemp -d "$base/releases/$(date -u +%Y%m%d-%H%M%S)-XXXXXXXX")
  install -d -m 0755 "$release/data"
  install -m 0755 "$src/mealsplit-server" "$release/"
  cp -R "$src/dist" "$release/dist"
  install -m 0644 "$src/SHA256SUMS" "$release/"
  (cd "$release"
    find mealsplit-server dist -type f -exec sha256sum {} + > hashes
    sort hashes > actual
    sort SHA256SUMS > expected
    cmp actual expected
    rm hashes actual expected)
  mv "$release/dist" "$release/web"
  chmod -R u=rwX,go=rX "$release"
fi
test -x "$release/mealsplit-server"
test -s "$release/web/index.html"
test -s "$release/web/sw.js"
systemctl start mealsplit-backup.service
link() {
  ln -sfn "$1" "$base/$2.new"
  mv -Tf "$base/$2.new" "$base/$2"
}
verify() {
  curl -fsS --retry 2 --retry-all-errors --max-time 10 "$url/api/health" | grep -q '"ok":true' &&
    curl -fsS --max-time 10 "$url/" | cmp - "$release/web/index.html" &&
    { test ! -f "$release/web/release.json" || curl -fsS --max-time 10 "$url/release.json" | cmp - "$release/web/release.json"; }
}
link "$old" previous
link "$release" current
if systemctl restart mealsplit.service && verify; then
  echo "Active: $release, previous: $old"
else
  link "$old" current
  systemctl restart mealsplit.service
  echo 'Verification failed. Previous code restored.' >&2
  exit 1
fi
