#!/bin/sh
# Build once for a target CPU. Optional argument: an SSH config alias.
set -eu
cd "$(dirname "$0")/.."
host=${1:-}
case "$host" in -*|*[!a-zA-Z0-9_@.-]*) echo 'Use an SSH alias' >&2; exit 2;; esac
test "$#" -le 1
test -z "$(git status --porcelain)" || { echo 'Commit changes before releasing.' >&2; exit 1; }
commit=$(git rev-parse HEAD)
arch=${MEALSPLIT_ARCH:-$(go env GOARCH)}
npm ci --ignore-scripts
npm run check
npm run build
(cd server && go test ./... && go vet ./...)
mkdir -p release
bundle=$(mktemp -d "release/$arch-XXXXXXXX")
(cd server && GOOS=linux GOARCH="$arch" CGO_ENABLED=0 go build -trimpath -o "../$bundle/mealsplit-server" .)
cp -R dist "$bundle/dist"
printf '{"commit":"%s","arch":"%s"}\n' "$commit" "$arch" > "$bundle/dist/release.json"
(cd "$bundle" && find mealsplit-server dist -type f -exec sha256sum {} + > SHA256SUMS)
echo "Release: $bundle"
if [ -n "$host" ]; then
  stage=$(ssh "$host" 'mktemp -d "$HOME/mealsplit.XXXXXXXX"')
  case "$stage" in /*) ;; *) exit 1;; esac
  case "$stage" in *[!a-zA-Z0-9_./-]*) exit 1;; esac
  scp -r "$bundle/." "$host:$stage/"
  ssh -t "$host" "sudo /usr/local/sbin/mealsplit-activate $stage"
fi
