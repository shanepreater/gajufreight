# Runbook: deploy the contracts

| | |
| :--- | :--- |
| **Status** | Testnet only. Mainnet deployments are signed by the admins' wallets over GRIDS ([ADR 0016](../adr/0016-hosting-and-environments.md)) and aren't built yet |
| **Last reviewed** | 2026-12-29 |
| **Related** | [ADR 0011](../adr/0011-agreed-booking-terms.md) (the order) · [Deployment plan §3](../deployment-plan.md#3-contracts) · [Testnet manifest](../../contracts/deployments/testnet.json) |

## Deploy, or finish a deployment

```sh
escript contracts/tools/deploy.escript
```

It needs the Gajumaru packages GajuDesk installs, or a [pinned build](../../contracts/README.md) passed with `--libs`. In order, it:

1. Creates throwaway admin and treasury keys in `gaju-private/testnet-platform.json` if there are none, and funds the two admins who sign from the public faucet.
2. Deploys `Platform` with three admins, two of whom must approve any change.
3. Deploys the quote and escrow templates. One admin proposes each and a second approves it.
4. Checks that the platform answers and clones quotes, with a dry run that sends nothing. The escrow template can't be tried without a booking, so its evidence is the mined vote.
5. Records everything in `contracts/deployments/testnet.json`, and the platform's address in `contracts/networks/testnet.json`.

**It's safe to run again.** It looks up each recorded transaction and sends only what's missing, so a second run sends nothing. If it stops for any reason, run it again: it finds the transaction it was waiting for, or sends that same one again, so nothing is deployed twice. Run only one at a time, and don't edit or discard the manifest halfway: until a step finishes, it holds the only copy of its transaction.

Then:

1. Check the build matches: `escript contracts/tools/build.escript --network testnet`, and compare each `bytecode_sha256` in `contracts/build/testnet/manifest.json` with the deployment manifest.
2. Run the deploy again after about 20 minutes. If the network dropped a block in the meantime, it says so.
3. Commit the two JSON files in a PR. The rule that `main` takes only signed commits through a PR applies to them too.
4. Rebuild the tx-builder image: `docker compose -f infra/local/compose.yaml up --build`.

## Set up the demo's arbiters (testnet)

Every quote names a panel of verified arbiters, so a new platform can't take bookings until some exist:

```sh
escript contracts/tools/setup-demo.escript
```

1. The admins vote in a verifier, the account that vouches for companies. It's the first admin's account.
2. The verifier verifies three fictional arbiters for 365 days. Their keys and made-up company details are created in `gaju-private/testnet-arbiters.json`; only a fingerprint of the details goes on-chain.
3. It checks, without sending anything, that the platform accepts a quote request naming them.

It reads what's already done from the chain, so it's safe to run again, and running it after they lapse renews them. It also puts back what it sets up: a revoked arbiter is verified again, and the first admin becomes the verifier again. It leaves the fees at their standard values ([decision log](../decision-log.md) #50). If the arbiters' file is lost, it makes three new ones; the old ones stay verified until they lapse, or until the verifier revokes them.

## If something goes wrong

| What you see | What to do |
| :--- | :--- |
| It waits a long time | Testnet has one miner and can go 20 minutes without a block. Leave it, or stop it and run it again later |
| `the faucet's payment … hasn't arrived` | The public faucet didn't pay out on 2026-12-29 within 10 minutes. Run it again later, or send 0.1 test Gaju to each address it names from another testnet account |
| `isn't answering` | Try another node: `--node tsuriai.jp:4013` |
| `this node doesn't know its transaction` | The node is behind or on another network, or a fork dropped the block. Try another node before anything else. If both agree, treat the deployment as lost and start a new one (below) |
| `rejected when posted` | The node refused the transaction. Run it again. If it's still refused after about an hour (20 blocks), the next run signs a new one |
| `its admin keys aren't in`, or `isn't a platform key file` | You're in a new clone or worktree, which has no `gaju-private/`, or `--keys` names the wrong file. Pass the original with `--keys`; the arbiters' file is expected beside it |
| `failed on the chain` | The contract refused it, and the message says why. The next run starts that step again |
| `was deployed with other admin keys` | You're using a different `gaju-private/testnet-platform.json` from the one that deployed it. Find the original (`--keys FILE`). If it's lost, nobody can change this platform's settings: start a new one |

## Changing the contracts later

- **A template** (`quote-request.aes`, `shipment-escrow.aes`): run the same command. It deploys the new template and votes it in. Escrows already booked keep the code they started with.
- **The platform** (`platform.aes`): the script refuses, because a new platform leaves the old one's open escrows behind and every service must follow the new address. Agree it with the project owner first.
- **To start a new platform on testnet:** delete `contracts/deployments/testnet.json` and run the command. Git keeps the old manifest, and the old platform's escrows can still be finished on the chain.

**Keep `gaju-private/testnet-platform.json`.** It isn't in the repo, and it's the only copy of the keys that control this platform. They're for testnet only: never send real funds to them.
