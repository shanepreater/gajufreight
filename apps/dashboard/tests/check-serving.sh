#!/bin/sh
# Checks how the image's Caddy serves the app: security headers on every answer, errors
# never cached, and no signing link in its log. Needs Docker; uses the pinned Caddy image
# with this Caddyfile, a stand-in page, and no API.
set -eu
cd "$(dirname "$0")/.."
image=$(sed -n 's/^FROM \(caddy:.*\)$/\1/p' Dockerfile)
mkdir -p test-results # ignored by git; Colima can only see folders under home
site=$(mktemp -d "$PWD/test-results/site.XXXXXX")
echo '<!doctype html>' > "$site/index.html"
chmod -R a+rX "$site"
id=$(docker run --detach --user 10001 --read-only --tmpfs /tmp --cap-drop ALL \
  --publish 127.0.0.1::8080 --env API_ADDRESS=127.0.0.1:9 --env XDG_CONFIG_HOME=/tmp --env XDG_DATA_HOME=/tmp \
  --volume "$PWD/Caddyfile:/etc/caddy/Caddyfile:ro" --volume "$site:/site:ro" "$image")
trap 'docker rm --force "$id" >/dev/null; rm -r "$site"' EXIT
url="http://$(docker port "$id" 8080)"
curl --silent --output /dev/null --retry 20 --retry-delay 1 --retry-all-errors "$url/"

failed=0
fail() { echo "✗ $1" >&2; failed=1; }
# check <path> <status> <cache-control>
check() {
  headers=$(curl --silent --dump-header - --output /dev/null "$url$1" | tr -d '\r')
  has() { echo "$headers" | grep --quiet --ignore-case "$1" || fail "$path: no '$1'"; }
  path=$1
  has "^HTTP/1.1 $2"
  has "^content-security-policy: default-src 'none'"
  has '^x-content-type-options: nosniff'
  has '^referrer-policy: no-referrer'
  has "^cache-control: $3"
  if echo "$headers" | grep --quiet --ignore-case '^server:'; then fail "$path: names its server"; fi
}
check / 200 no-cache
check /shipments/ct_any 200 no-cache
check /assets/missing.js 404 no-store
check /api/grids/SECRET-LINK 502 no-store
if docker logs "$id" 2>&1 | grep --quiet SECRET-LINK; then fail 'a signing link is in the log'; fi
[ "$failed" = 0 ] && echo '✓ serving: headers, caching and logs'
exit "$failed"
