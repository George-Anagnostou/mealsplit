#!/bin/sh
# Exercise real file switches with fake service and HTTPS endpoints, without root.
set -eu
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export work
mkdir -p "$work/bin" "$work/releases/old/web" "$work/input/dist"
ln -s "$work/releases/old" "$work/current"
echo https://example.invalid/meals/ > "$work/url"
sed -e "s|^base=.*|base=$work|" -e "s|^PATH=|PATH=$work/bin:|" \
  -e "s|/etc/mealsplit-url|$work/url|" scripts/activate.sh > "$work/run"
cat > "$work/bin/systemctl" <<'EOF'
#!/bin/sh
echo "$*" >> "$work/events"
EOF
cat > "$work/bin/curl" <<'EOF'
#!/bin/sh
for arg do url=$arg; done
case "$url" in
  */api/health) echo '{"ok":true}';;
  */release.json) cat "$work/current/web/release.json";;
  */meals/) cat "$work/current/web/index.html";;
  *) exit 1;;
esac
EOF
chmod +x "$work/bin/"*
for path in "$work/input" "$work/releases/old"; do
  echo server > "$path/mealsplit-server"
  chmod +x "$path/mealsplit-server"
done
echo old > "$work/current/web/index.html"
echo worker > "$work/current/web/sw.js"
echo new > "$work/input/dist/index.html"
echo marker > "$work/input/dist/release.json"
echo worker > "$work/input/dist/sw.js"
(cd "$work/input" && sha256sum mealsplit-server dist/* > SHA256SUMS)
sh "$work/run" "$work/input"
test "$(cat "$work/current/web/index.html")" = new
test "$(head -1 "$work/events")" = 'start mealsplit-backup.service'
sh "$work/run" rollback
test "$(cat "$work/current/web/index.html")" = old
echo 'exit 1' > "$work/bin/curl"
if sh "$work/run" "$work/input"; then exit 1; fi
test "$(cat "$work/current/web/index.html")" = old
echo changed > "$work/input/dist/sw.js"
if sh "$work/run" "$work/input"; then exit 1; fi
test "$(wc -l < "$work/events")" = 7
echo 'Verified activation, rollback, failed health and damaged upload.'
