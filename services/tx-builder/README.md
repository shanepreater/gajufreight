# tx-builder

Builds unsigned Gajumaru transactions for wallets to sign over GRIDS, with fee estimates, FATE hashes and event decoding ([ADR 0012](../../docs/adr/0012-transaction-building-and-grids-relay.md)). It's an Erlang OTP application on Hakuzaru and the Sophia compiler, used as libraries from the zx packages GajuDesk installs, not copied (hard rule 6). It **holds no keys** and listens on **127.0.0.1** unless `TX_BUILDER_BIND` says otherwise: its container binds all interfaces but publishes no port, so only the local stack's own services reach it ([infra/local](../../infra/local/README.md)). Python services use it through `gajufreight_chain.tx_builder`.

## Run

```sh
escript contracts/tools/build.escript --network testnet        # once Platform is deployed there
TX_BUILDER_CONTRACTS=contracts/build/testnet services/tx-builder/run.sh
```

| Variable | Default | Meaning |
| :--- | :--- | :--- |
| `TX_BUILDER_CONTRACTS` | none | Directory of the network's built `.aes` sources; each is compiled at start-up. It won't start without any |
| `TX_BUILDER_NODE` | `tsuriai.jp:4013` (Groot testnet) | Node, as `host:port` or `http://host:port` |
| `TX_BUILDER_PORT` | `8790` | Port to listen on |
| `TX_BUILDER_BIND` | `127.0.0.1` | Address to listen on. Only a container on a private network sets `0.0.0.0` |
| `TX_BUILDER_FIXED_CHARGE_GAS` | `182600` | The fixed charge a contract call carries beyond execution gas (spike E18) |
| `TX_BUILDER_CREATE_BASE_GAS` | `88000` | A create's base charge beyond execution gas (E18) |
| `TX_BUILDER_CREATE_GAS_PER_KB` | `11500` | A create's charge per 1,000 bytes of code and source (E18: about 11.5 per byte) |

## API

| Request | Body | Returns |
| :--- | :--- | :--- |
| `GET /health` | — | `status`, loaded `contracts` |
| `POST /calls` | `contract`, `contract_name`, `function`, `args` (Sophia literals), `caller`; optional `amount`, `nonce`, `ttl`, `gas`, `dry_run` | `tx` (unsigned `tx_…`), `nonce` (from mined state), `ttl`, `dry_run_gas`, `fee_estimate` (puck), `returned`, `refusal` |
| `POST /calls/decode` | `contract_name`, `call_data` (`cb_…`, as the node returns it) | `{function, args}`, the arguments by name: records as objects, `None` as `null`. Call data that can't be read, or holds a number over 256 bits, is a 400 |
| `POST /creates` | `contract_name`, `args`, `caller`; optional as above | as above |
| `POST /signed/check` | `unsigned`, `signed` (`tx_…`), `signer`, `network_id` | `{valid: true, tx_hash}`, or `{valid: false, reason}`: `MALFORMED`, `TX_CHANGED` or `BAD_SIGNATURE`. The relay submits nothing this refuses |
| `POST /hash` | `parts`: `[{contract_name, function, argument, value}]` | `hash` (`#…`), the blake2b of the value's FATE serialisation; several parts hash as a tuple |
| `POST /events/decode` | `contract_name`, `log` (as the node returns it) | `[{event, address, fields}]` |

A missing field, a field of the wrong type or an unknown contract is a 400 with the reason.

**The dry run** also says what would happen. `refusal` is why the call would fail: the contract's error code (`NOT_INVITED`), or the node's words (`insufficient_funds`). `returned` is the value the call returns, records by field name, so a read-only entrypoint is read by building a call to it and never signing it. Both are null if the node gave no usable answer.

**Fee estimate:** `(dry-run gas + fixed charge) × gas price`. A dry run reports execution gas only (E18), and the fixed charge grows slightly with transaction size, so the estimate runs about 1% low for larger calls (a booking: 1.989 × 10¹⁴ puck estimated, 2.013 × 10¹⁴ measured). A create's charge is instead the base plus its size in code and source: for the 4.4 KB escrow with 7.4 KB of source that's about 223,700 gas, which matches the 2.23 × 10¹⁴ puck E14 measured.

## Container

`services/tx-builder/Dockerfile` builds the pinned toolchain ([`build-toolchain.sh`](../../contracts/tools/build-toolchain.sh)), compiles the contracts for `--build-arg NETWORK=<name>`, and runs as a non-root user. The local stack builds it; see [infra/local](../../infra/local/README.md).

## Test

```sh
services/tx-builder/test.sh     # no network: builds match Hakuzaru's, hashes match the chain's (E8), events, HTTP
TX_BUILDER_URL=http://127.0.0.1:8790 uv run pytest -m live packages/chain-client   # against a running service
```

CI runs `test.sh` on the pinned toolchain: set `SOPHIA_LIBS` to a [`build-toolchain.sh`](../../contracts/tools/build-toolchain.sh) directory to do the same. Without it, the zx packages are used.
