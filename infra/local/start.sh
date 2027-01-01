#!/bin/sh
# Starts the whole of GajuFreight on this machine, and says where to find it.
# Safe to run again: it rebuilds what changed and keeps the data.
set -eu
cd "$(dirname "$0")"

if ! docker info >/dev/null 2>&1; then
  echo "Docker isn't running. Start it first (on a Mac with Colima: colima start --cpu 4 --memory 8)." >&2
  exit 1
fi

./init-env.sh
if ! docker compose up --build --detach --wait --remove-orphans; then
  echo "It didn't start. To see why: docker compose -f infra/local/compose.yaml logs" >&2
  exit 1
fi

address() { echo "http://localhost:$(docker compose port "$1" "$2" | sed 's/.*://')"; }
cat <<TEXT

GajuFreight is running.

  Practice mode (nothing real)   $(address practice 8080)
  The testnet demo               $(address dashboard 8080)
  The API's docs                 $(address api 8000)/docs

To stop it: docker compose -f infra/local/compose.yaml down
TEXT
