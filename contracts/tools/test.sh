#!/bin/sh
# Tests the deployment steps offline, against a pretend chain. Needs only Erlang.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT
erlc -Wall -Werror -o "$OUT" "$HERE"/*.erl
erl -noshell -pa "$OUT" -eval 'case eunit:test(deployment_tests, [verbose]) of ok -> halt(0); _ -> halt(1) end.'
