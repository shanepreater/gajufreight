# API

The GajuFreight API (Python, FastAPI). It builds unsigned transactions and never holds user keys (hard rule 1). So far it has a health check and, when the testnet demo is on, the signing relay.

## Run

```sh
docker compose -f infra/local/compose.yaml up --build -d    # the whole stack, demo on (infra/local/README.md)
DEMO_MODE=1 uv run uvicorn gajufreight_api.main:app --reload --no-access-log   # with a tx-builder on 127.0.0.1:8790
```

| Variable | Default | Meaning |
| :--- | :--- | :--- |
| `DEMO_MODE` | off | `1` adds the demo's endpoints. They have no sign-in, so never set it on a public host. Testnet only |
| `NODE_URL` | Groot testnet's public node | The node to read from and submit to |
| `TX_BUILDER_URL` | `http://127.0.0.1:8790` | The [tx-builder](../tx-builder/README.md) |
| `PUBLIC_URL` | `http://localhost:8000` | Where wallets reach this API: `https`, or `http` on localhost only |

## Signing relay

[ADR 0012](../../docs/adr/0012-transaction-building-and-grids-relay.md). Nothing public opens a request yet: the booking endpoints will ([#186](https://github.com/shanepreater/gajufreight/issues/186)), through `Relay.open`.

| Request | For | Returns |
| :--- | :--- | :--- |
| `GET /grids/{token}` | The wallet | The GRIDS message holding the unsigned transaction |
| `POST /grids/{token}` | The wallet | `{"ok": true}` once the answer is checked and taken: exactly our transaction, signed by the right account for this network. At most 64 KiB |
| `GET /signing-requests/{id}` | The screen | `state`, `tx_hash`, `height`, and `succeeded` once mined (false if the contract refused the call) |

States: `waiting` → `submitted` → `included` → `final`, or `replaced`, `expired` or `rejected`. `rejected` means the node refused every attempt for about a minute: testnet can refuse a valid transaction for a few seconds, so it is posted again until then. One that may have reached the network is followed until it is mined or expires, never rejected. A block can still be dropped while a request is `included`, so it can go back to `submitted`, and is posted again.

Errors are `{"code": …}`: `UNKNOWN_REQUEST` (404), `ALREADY_ANSWERED` (409), `REQUEST_CLOSED` (410), `ANSWER_TOO_LARGE` (413), `WRONG_ANSWER`, `MALFORMED`, `TX_CHANGED`, `BAD_SIGNATURE` (400) and `CHAIN_UNAVAILABLE` (503).

**The link's token is a secret**, so access logs stay off and our own logs name requests by `id` only.
