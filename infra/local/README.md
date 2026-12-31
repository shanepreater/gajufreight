# Local stack

The whole of GajuFreight on one laptop with one command: the `local` environment in the [deployment plan](../../docs/deployment-plan.md) (I1 [#72](https://github.com/shanepreater/gajufreight/issues/72)). The chain is Groot testnet until QPQ offer a local chain ([ADR 0014](../../docs/adr/0014-contract-toolchain.md)).

## Start

Needs a Docker engine and Compose. On macOS we use Colima ([decision log](../../docs/decision-log.md) #35):

```sh
brew install colima docker docker-compose
colima start --cpu 4 --memory 8
```

Then, from the repo root:

```sh
infra/local/start.sh
```

It creates random credentials the first time, builds and starts everything, waits until it's healthy, and prints the addresses. The first build of the tx-builder takes a few minutes. Run it again after pulling changes: it keeps your data. After a restart the API reads the chain from the start, so shipments can take a few minutes to appear.

```sh
docker compose -f infra/local/compose.yaml down            # stop; add -v to delete the data too, goods and evidence included
```

## What runs

| Service | What it is | From the host |
| :--- | :--- | :--- |
| `dashboard` | The [app](../../apps/dashboard/README.md) behind Caddy, which passes `/api` to `api` | `127.0.0.1:3000` |
| `practice` | The app in practice mode: no wallet, network or API. Local only | `127.0.0.1:3001` |
| `api` | [services/api](../../services/api) | `127.0.0.1:8000` |
| `tx-builder` | [services/tx-builder](../../services/tx-builder/README.md), built for `CONTRACTS_NETWORK` | Not published: only the stack's services reach it |
| `postgres` | PostgreSQL 17: schema `read` owned by `gf_indexer`, schema `app` owned by `gf_api`, which can only read `read` ([ADR 0013](../../docs/adr/0013-off-chain-data.md), [init-roles.sh](postgres/init-roles.sh)) | `127.0.0.1:5432` |
| `s3` | Versity Gateway: the evidence store's stand-in, with versioning and object lock ([decision log](../../docs/decision-log.md) #41) | `127.0.0.1:7070` |
| `openbao` | OpenBao in dev mode: the transit engine and the `evidence` key ([ADR 0016](../../docs/adr/0016-hosting-and-environments.md)). In memory, so keys reset on restart | `127.0.0.1:8200` |
| `s3-init`, `openbao-init`, `api-init` | One-shot jobs: the evidence bucket with object lock, the transit key, and the `app` tables with the [demo companies](../../demo/README.md). Safe to re-run | — |

The indexer joins the stack when it's built ([M1 build plan](../../docs/m1-build-plan.md), PR 6).

## Settings

**No credential is committed.** [`init-env.sh`](init-env.sh) writes `infra/local/.env` (gitignored, owner-only) with random passwords, S3 keys and an OpenBao token for this machine, and Compose refuses to start without them. The stack holds no real keys and no user keys (hard rule 1). Every other setting has a working default; to change one, add it to that `.env` ([`.env.example`](.env.example) lists them).

| Variable | Default | Meaning |
| :--- | :--- | :--- |
| `NODE_URL`, `NODE_HOST_PORT` | `tsuriai.jp:4013` (Groot testnet; QPQ's own host has been down since 2026-10-18) | The node the API and the tx-builder use |
| `DEMO_MODE` | `1` | The testnet demo's endpoints ([services/api](../../services/api/README.md)). They have no sign-in, so set this only where the port isn't public |
| `CONTRACTS_NETWORK` | `testnet` | Which `contracts/networks/<name>.json` the tx-builder image is built for. Rebuild after a new deployment ([runbook](../../docs/runbooks/deploy-contracts.md)) |
| `POSTGRES_PASSWORD`, `API_DB_PASSWORD`, `INDEXER_DB_PASSWORD` | Generated | Database passwords. The roles are created only when the volume is new, so after regenerating them run `down -v` |
| `S3_ACCESS_KEY`, `S3_SECRET_KEY` | Generated | Evidence store credentials |
| `BAO_TOKEN` | Generated | OpenBao's dev root token |
| `S3_BUCKET` | `evidence` | Evidence bucket |
| `DASHBOARD_PORT`, `PRACTICE_PORT`, `API_PORT`, `POSTGRES_PORT`, `S3_PORT`, `BAO_PORT` | `3000`, `3001`, `8000`, `5432`, `7070`, `8200` | Host ports, bound to 127.0.0.1 |

## In the cloud

The same images run on Hetzner with Docker Compose behind Caddy ([ADR 0016](../../docs/adr/0016-hosting-and-environments.md)), with Neon, Hetzner Object Storage and a production OpenBao in place of the local stand-ins. That deployment is I3 ([#74](https://github.com/shanepreater/gajufreight/issues/74)).
