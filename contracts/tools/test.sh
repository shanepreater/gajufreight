#!/bin/sh
# Tests the deployment and demo set-up steps offline, against a pretend chain, and checks the scripts compile. Needs only Erlang.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT
for script in "$HERE"/deploy.escript "$HERE"/setup-demo.escript; do escript -s "$script"; done
erlc -Wall -Werror -o "$OUT" "$HERE"/*.erl
erl -noshell -pa "$OUT" -eval 'case eunit:test([deployment_tests, demo_arbiters_tests], [verbose]) of ok -> halt(0); _ -> halt(1) end.'
