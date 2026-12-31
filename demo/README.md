# Demo data

The fictional companies the testnet demo uses. [`companies.json`](companies.json) is their only source: the local stack loads it into the app database, in the same table real companies will use ([ADR 0009](../docs/adr/0009-organisations-and-directory.md)), and [practice mode](../apps/dashboard/README.md) reads the same file.

- **It never reaches a live system.** The only image that holds it is practice mode's, which runs only in the local stack. For the testnet demo, the local stack mounts it, and loading it is refused unless the testnet demo is switched on.
- **To change a wallet,** edit `wallet` and start the stack again: it reloads the file. Each wallet belongs to one company, and testnet wallets only. An arbiter must also be verified on the platform ([runbook](../docs/runbooks/deploy-contracts.md#set-up-the-demos-arbiters-testnet)).
- **Keep each `id`.** Loading replaces companies by `id`, so removing one, or giving it a new `id`, needs `docker compose -f infra/local/compose.yaml down -v` first. That also deletes stored goods and evidence.
- A company with no wallet can be shown but not asked to sign..
