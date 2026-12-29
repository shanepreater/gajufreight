# API

The GajuFreight API (Python, FastAPI). It builds unsigned transactions and never holds user keys (hard rule 1). So far it has a health check and, when the testnet demo is on, the signing relay and the shipment reader.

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
| `DEPLOYMENT_FILE` | `contracts/deployments/testnet.json` | Which Platform to follow, and from which height |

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

## Shipments

Read from the chain, never stored: `chain_reader` follows the Platform and every quote and escrow it registers, and `shipments` works out each one's state from their events. After a restart it reads everything again from the Platform's creation (about 100 heights a second), and serves what it has so far.

| Request | Returns |
| :--- | :--- |
| `GET /shipments` | `shipments` (newest first), the chain's `height`, and `read_to`, which is lower while catching up |
| `GET /shipments/{id}` | One shipment with its `offers`, `agreed` terms, `dispute` terms and `timeline`. The id is its quote request's address |

- **`status`** is the contract's: `Requested`, `Quoted`, `Agreed` or `Withdrawn`, then `Unconfirmed`, `Funded`, `InTransit`, `Delivered`, `DisputeFlagged`, `Disputed`, `Released`, `Refunded` or `Resolved`.
- **`money`** counts what has happened; **`settled_money`** counts only what is final (3 key blocks deep on testnet). Show something as paid only from `settled_money`. In both, `price` = `paid` + `refunded` + `arbiters` + `held`; accepted extra charges are paid on top, in `charges`.
- Amounts are puck, as decimal strings: they're too large for JavaScript numbers.
- Before the forwarder confirms, `fee` is 0: the events don't carry it yet.
- Anyone can call the contracts with odd data. A call that can't be decoded never stops the reader: an offer's `terms` are then `null`, and a request whose own call can't be read isn't listed.
- A call wrapped in another transaction (`PayingForTx`, `GAMetaTx`) isn't read yet; the log warns about each one. Our own signing never makes them.
- `offers[].terms.replace` is an arbiter the forwarder wants swapped, `[outgoing, newcomer]`. Show it before the shipper accepts: accepting agrees to it.

Errors: `NOT_READ_YET` (503) before the first pass, or for an id not found while still catching up; `UNKNOWN_SHIPMENT` (404).
