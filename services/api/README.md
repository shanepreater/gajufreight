# API

The GajuFreight API (Python, FastAPI). It builds unsigned transactions and never holds user keys (hard rule 1). So far it has a health check and, when the testnet demo is on, the booking steps, the signing relay and the shipment reader.

## Run

```sh
infra/local/start.sh    # the whole stack, demo on (infra/local/README.md)
DEMO_MODE=1 uv run uvicorn gajufreight_api.main:app --reload --no-access-log   # with a tx-builder on 127.0.0.1:8790
```

| Variable | Default | Meaning |
| :--- | :--- | :--- |
| `DEMO_MODE` | off | `1` adds the demo's endpoints. They have no sign-in, so never set it on a public host. Testnet only |
| `NODE_URL` | `http://tsuriai.jp:4013/v3` (Groot testnet) | The node to read from and submit to |
| `TX_BUILDER_URL` | `http://127.0.0.1:8790` | The [tx-builder](../tx-builder/README.md) |
| `PUBLIC_URL` | `http://localhost:8000` | Where wallets reach this API: `https`, or `http` on localhost only |
| `DEPLOYMENT_FILE` | `contracts/deployments/testnet.json` | Which Platform to follow, and from which height |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | `127.0.0.1`, `5432`, `gajufreight`, `gf_api`, none | The app database. For the local stack's, the password is `API_DB_PASSWORD` in `infra/local/.env` |
| `DATA_DIR` | `.data` (`/data` in the image) | Where goods, evidence and delivery codes are kept. The API won't start if other accounts on the machine can open it. **Back it up:** the chain holds only their hashes |

## Companies

`GET /companies` lists who is behind each account: name, country, what it does, and its wallet. They are rows in the app database's `app.company` ([ADR 0009](../../docs/adr/0009-organisations-and-directory.md)). `DATABASE_UNAVAILABLE` (503) means it can't be reached; the other endpoints keep working.

```sh
uv run python -m gajufreight_api.admin migrate                          # create or update the tables
DEMO_MODE=1 uv run python -m gajufreight_api.admin load-demo demo/companies.json    # the fictional ones
```

The local stack runs both at each start. Run `migrate` yourself before starting the API against any other database. To change a table, add a module to [`migrations/versions/`](src/gajufreight_api/migrations/versions). `uv run pytest -m integration` tests them against a database it starts in Docker.

## API documentation

Swagger is at `/docs` on the running API (http://localhost:8000/docs), and its OpenAPI file is at `/openapi.json`. It covers every endpoint, field and refusal, with an example you can send from the page.

Tests fail if an endpoint is added without its description, field text, example or list of refusal statuses, or if a refusal code is explained nowhere. They can't tell whether a code is listed on the right endpoint, so check that by hand. Describe a field in the text under it, and list refusals with `refusals()` ([`api_docs.py`](src/gajufreight_api/api_docs.py)). The page's own scripts come from a public CDN, so it needs an internet connection.

## Booking steps

Each one builds a transaction, tries it on the chain, and returns it for one wallet to sign. **The contract decides** who may do what and when: a call it would refuse is never offered for signing, and its own [error code](../../docs/contract-interface.md) comes back instead. The one exception is an offer's terms: the contracts check those only at booking, when it's too late to change them, so the API refuses bad ones first, with the same codes, when they're offered and again when they're accepted.

Send every `POST` as `application/json`, even with no body: another website can't do that from someone's browser unasked.

| Request | Signed by | Body |
| :--- | :--- | :--- |
| `POST /shipments` | Shipper | `signer`, `invited` forwarders, `consignment`, `dispute` terms and `goods` |
| `POST /shipments/{id}/quote` | Forwarder | `signer`, `price` (puck, as text), `schedule`, `deadline`, `attestors`, `valid_until` |
| `POST /shipments/{id}/accept` | Shipper | `forwarder`, and the `terms_hash` of the offer they saw, so a changed offer is refused |
| `POST /shipments/{id}/book` | Shipper | None. Sends exactly the agreed price |
| `POST /shipments/{id}/confirm` | Forwarder | None. Sends the bond the fee comes from |
| `POST /shipments/{id}/scan-in` | An agreed attestor | `signer`, `location`, `packages`, `note` |
| `POST /shipments/{id}/deliver` | An agreed attestor | `signer`, `packages`, `note` and the customer's `code`, if they gave it |
| `GET /shipments/{id}/goods` | — | Returns what is in each package, the address, and the delivery code once booked |

The answer has the wallet's `link`, an `id` to follow at `/signing-requests/{id}`, the `amount` and `network_fee` in puck, and `expires_at`. On the forwarder's quote and confirmation, `platform_fee` holds our fee and the rate and minimum it comes from, read from that quote's own contract; it is never above 10% of the price.

- **Packages** are numbered `P1`, `P2`… in the order given, one for each unit in the consignment.
- **Stages pay in order:** a scan at a later stage's place is recorded but pays nothing, and has to be made again once the earlier stages are paid.
- **Off-chain:** goods, notes and scans are stored in `DATA_DIR`. The chain gets a hash, salted so nobody can guess what is behind it, and a document that no longer matches its hash is never returned.
- **Delivery code:** the last payment is released at once only with the right code *and* every package. Otherwise it waits for the shipper, or for the challenge window. After 5 wrong tries the code is locked, and delivery can still be recorded without it.
- **Not here yet:** sign-in ([#81](https://github.com/shanepreater/gajufreight/issues/81), [#82](https://github.com/shanepreater/gajufreight/issues/82)). Until then anyone who can reach the API can read `goods`, or lock a delivery code by guessing, which is why these exist only in the demo.

Errors, besides the contract's:

| Code | Status | When |
| :--- | :--- | :--- |
| `BAD_REQUEST` | 422 | The body is wrong, or an address is mistyped; `fields` says where |
| `BAD_SCHEDULE`, `BAD_DEADLINE`, `BAD_ATTESTORS`, `CONFLICTED_ATTESTOR`, `CONFLICTED_ARBITER`, `OVER_LIMIT` | 409 | An offer that could be accepted but never booked: stages above 100% or repeating a place, a deadline already past, more attestors or a higher price than the platform allows, or a forwarder who would also be an attestor or arbiter |
| `JSON_ONLY` | 415 | A `POST` not sent as `application/json` |
| `WRONG_PACKAGE_COUNT`, `UNKNOWN_PACKAGE`, `WRONG_DELIVERY_CODE` | 400 | The goods don't match the consignment, or a scan or code doesn't match the shipment |
| `UNKNOWN_DOCUMENT` | 404 | The shipment wasn't requested through this API, so it doesn't hold its goods |
| `NOT_AGREED` | 409 | No offer has been accepted |
| `INSUFFICIENT_FUNDS` | 409 | The signer can't cover the amount plus the most the call could cost (its whole gas limit, about 0.005 Gaju, although far less is charged) |
| `DELIVERY_CODE_LOCKED` | 409 | Five wrong codes |
| `TRANSACTION_IN_PROGRESS` | 409 | The signer's last transaction isn't in a block yet |
| `CALL_REFUSED` | 409 | The chain would refuse the call without giving a code |
| `ALTERED_DOCUMENT` | 500 | A stored document no longer matches its hash |

## Signing relay

[ADR 0012](../../docs/adr/0012-transaction-building-and-grids-relay.md). The booking steps open its requests.

| Request | For | Returns |
| :--- | :--- | :--- |
| `GET /grids/{token}` | The wallet | The GRIDS message holding the unsigned transaction |
| `POST /grids/{token}` | The wallet | `{"ok": true}` once the answer is checked and taken: exactly our transaction, signed by the right account for this network. At most 64 KiB |
| `GET /signing-requests/{id}` | The screen | `state`, `tx_hash`, `height`, and `succeeded` once mined (false if the contract refused the call) |

States: `waiting` → `submitted` → `included` → `final`, or `replaced`, `expired` or `rejected`. `rejected` means the node refused every attempt for about a minute: testnet can refuse a valid transaction for a few seconds, so it is posted again until then. One that may have reached the network is followed until it is mined or expires, never rejected. A block can still be dropped while a request is `included`, so it can go back to `submitted`, and is posted again.

Errors are `{"code": …}`: `UNKNOWN_REQUEST` (404), `ALREADY_ANSWERED` and `TRANSACTION_IN_PROGRESS` (409), `REQUEST_CLOSED` (410), `ANSWER_TOO_LARGE` (413), `WRONG_ANSWER`, `MALFORMED`, `TX_CHANGED`, `BAD_SIGNATURE` (400) and `CHAIN_UNAVAILABLE` (503).

**The link's token is a secret**, so access logs stay off and our own logs name requests by `id` only.

## Shipments

Read from the chain, never stored: `chain_reader` follows the Platform and every quote and escrow it registers, and `shipments` works out each one's state from their events. After a restart it reads everything again from the Platform's creation (about 100 heights a second), and serves what it has so far.

| Request | Returns |
| :--- | :--- |
| `GET /shipments` | `shipments` (newest first, each with its `offers`, `agreed` terms and `latest` event), the chain's `height`, `read_to`, which is lower while catching up, and `seconds_since_read`. That's normally a few; if it climbs, the chain can't be read and the list is getting old. It doesn't notice a node that answers but has stopped getting new blocks ([#233](https://github.com/shanepreater/gajufreight/issues/233)) |
| `GET /shipments/{id}` | One shipment with its `offers`, `agreed` terms, `dispute` terms and `timeline`. The id is its quote request's address |

- **`code`** is a short name for people, such as `GF-7K2M`: the last four characters of the id. Two shipments could share one, so never look one up by it.
- **`status`** is the contract's: `Requested`, `Quoted`, `Agreed` or `Withdrawn`, then `Unconfirmed`, `Funded`, `InTransit`, `Delivered`, `DisputeFlagged`, `Disputed`, `Released`, `Refunded` or `Resolved`.
- **`money`** counts what has happened; **`settled_money`** counts only what is final (3 key blocks deep on testnet). Show something as paid only from `settled_money`. In both, `price` = `paid` + `refunded` + `arbiters` + `held`; accepted extra charges are paid on top, in `charges`.
- Amounts are puck, as decimal strings: they're too large for JavaScript numbers.
- Before the forwarder confirms, `fee` is 0: the events don't carry it yet.
- Anyone can call the contracts with odd data. A call that can't be decoded never stops the reader: an offer's `terms` are then `null`, and a request whose own call can't be read isn't listed.
- A call wrapped in another transaction (`PayingForTx`, `GAMetaTx`) isn't read yet; the log warns about each one. Our own signing never makes them.
- `offers[].terms.replace` is an arbiter the forwarder wants swapped, `[outgoing, newcomer]`. Show it before the shipper accepts: accepting agrees to it.

Errors: `NOT_READ_YET` (503) before the first pass, or for an id not found while still catching up; `UNKNOWN_SHIPMENT` (404).
