# Contracts

GajuFreight's Sophia contracts and their toolchain ([ADR 0014](../docs/adr/0014-contract-toolchain.md)). The design they implement is [HLD §5](../docs/hld.md#5-contract-sketch-sophia).

| Path | What it is |
| :--- | :--- |
| `src/` | `platform.aes`, `quote-request.aes`, `shipment-escrow.aes`: the source of truth |
| `networks/` | Per-network settings: network id, node, and the platform address the build substitutes for `PLATFORM_ADDRESS` (`build.json` is a placeholder for compile checks) |
| `interface/` | The generated catalogue: each contract's ACI and `errors.json`. Read by the demo now, and by `chain-types`, the API and the indexer later. The human-readable version is [docs/contract-interface.md](../docs/contract-interface.md) |
| `tools/build-toolchain.sh` | Builds Sophia 9.0.0 and Hakuzaru 0.9.1 from pinned public sources (what CI uses) |
| `tools/check-toolchain.escript` | Checks that a Hakuzaru build signs exactly what the zx packages do (CI runs it) |
| `tools/deploy.escript` | Deploys the contracts to testnet, or finishes a deployment that stopped ([runbook](../docs/runbooks/deploy-contracts.md)). Its steps are in `deployment.erl`, tested offline by `tools/test.sh`; `chain_tx.erl` is the chain code it shares with the replay, and `platform_ops.erl` what it shares with the next script |
| `tools/setup-demo.escript` | Verifies the demo's fictional arbiters on testnet, so the platform can take bookings. Its steps are in `demo_arbiters.erl`, tested offline by `tools/test.sh` |
| `deployments/` | What is deployed on each network: addresses, transactions, votes, compiler and hashes. Written by the deploy script |
| `tools/build.escript` | Compiles the contracts for a network into `build/<network>/` (bytecode, ACI, manifest), and writes the catalogue |
| `test/` | The trace format the contract replay uses: demo tests recorded, then replayed on a chain ([#70](https://github.com/shanepreater/gajufreight/issues/70)) |
| `spike/` | The Phase 0 probe contracts and runner ([spike results](../docs/spikes/phase-0-testnet.md)) |

```sh
escript contracts/tools/build.escript                    # compile for "build", write the catalogue
escript contracts/tools/build.escript --check            # what CI runs: fail if the catalogue drifts
escript contracts/tools/build.escript --network testnet  # with the deployed Platform's address
```

The compiler comes from your zx packages (GajuDesk), or from a pinned build: `contracts/tools/build-toolchain.sh ~/sophia`, then `SOPHIA_LIBS=~/sophia`. Both give byte-identical bytecode. Change a contract, rebuild, and commit the updated catalogue with it.
