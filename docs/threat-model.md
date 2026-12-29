# Threat model

| | |
| :--- | :--- |
| **Status** | Accepted (2026-10-09, [decision log](decision-log.md) #18): the project owner accepted residual risks R1–R5 and approved gaps G1–G4 |
| **Last reviewed** | 2026-10-11 |
| **Related** | [HLD §8](hld.md#8-system-architecture) · [HLD §5–6](hld.md#5-contract-sketch-sophia) · [ADR 0011](adr/0011-agreed-booking-terms.md) · [ADR 0012](adr/0012-transaction-building-and-grids-relay.md) · [ADR 0013](adr/0013-off-chain-data.md) · [Design audit F11](design-audit.md) · issue [#46](https://github.com/shanepreater/gajufreight/issues/46) |

**The biggest risk is a swapped transaction.** Both wallets show only raw transaction data (spikes E9, E9b), so a compromised API or relay could get a user to sign a payment to the wrong contract, and nothing in the wallet would warn them. Until QPQ ship the safer call request ([#118](https://github.com/shanepreater/gajufreight/issues/118)), the dashboard has to decode and show what is being signed, itself and independently of the API.

The contracts already carry the controls that matter most for funds: role, then status, then arguments; spends last; no path that freezes funds; agreed terms on-chain. The rest of this document covers what sits around them.

## What we protect

| Asset | Worst case |
| :--- | :--- |
| Escrowed funds | Paid to the wrong party, or locked forever |
| What a user signs | A swapped or malicious transaction signed in good faith |
| Custody and delivery records | A payee attests its own milestone; fake scans or a false delivery |
| Evidence and personal data | Swapped documents; consignee names, addresses and photos leaked |
| Sessions and the API | Acting as another party, or reading their prices and margins |
| Platform admin, treasury, deployer and maintainer keys | A malicious settings change or deployment; a rewritten repository |

## Data flow and trust boundaries

```
  Browser (dashboard, field app)                 Wallet (GajuDesk / GajuMobile)
        │ ① HTTPS + session                            │ ② fetches the request, posts it signed
        ▼                                              ▼
  ┌─────────────────────────── API (public HTTPS) ───────────────────────────┐
  │ sessions · organisations · evidence ingest · GRIDS relay (dead drop)      │
  └───┬───────────────┬──────────────────┬──────────────────────┬────────────┘
      │ ③ localhost   │ ④                │ ⑤                     │ ⑥ submit signed tx
      ▼               ▼                  ▼                       ▼
  tx-builder    operational store   evidence store         Gajumaru node ── ⑦ ── chain
  (no keys)     (PostgreSQL)        (private S3)                 ▲
                                                                 │ ⑧ events, finality
                                                          indexer → read model
  ⑨ external feeds (signed webhooks) → API      ⑩ GitHub: repository, CI, maintainer account
```

## Threats

Likelihood and impact are H, M or L. A **Control** cell names the control in each layer; **Test** is how it's proven. **Owner** is the issue that builds the control.

### Signing and the GRIDS relay (boundaries ② ③ ⑥)

| # | STRIDE | Threat | L / I | Controls | Test | Owner |
| :-: | :-: | :--- | :-: | :--- | :--- | :--- |
| T1 | T | A compromised API or relay swaps the unsigned transaction: another contract, function, amount or payee | M / H | **UI:** the dashboard decodes the unsigned transaction itself (`packages/grids`) and checks its target: a `Platform` call must go to the platform address pinned at build time; a quote or escrow is cloned per request, so it must be confirmed by that platform's registry (`is_quote`, `is_escrow`), read by the dashboard from a node directly, never through our API. It then shows the contract, function, arguments, amount and fee. **Relay:** builds only through the tx-builder. **Later:** the safer GRIDS call request | Playwright: a swapped payload is refused before the QR is shown, including a look-alike clone the registry doesn't know | [#91](https://github.com/shanepreater/gajufreight/issues/91), [#118](https://github.com/shanepreater/gajufreight/issues/118) |
| T2 | S, E | Someone answers a dead-drop request before the wallet does, or reads someone else's request | M / M | Request names are 128-bit capability URLs; a response must name the request's signer and type; the relay checks the inner transaction and the signature before submitting (the spike's `grids-submit`) | Unit tests: wrong signer, tampered transaction, guessable name | [#77](https://github.com/shanepreater/gajufreight/issues/77) |
| T3 | D | A user's account jams on a transaction that will never be mined (nonce lock) | M / M | Nonce from mined state; an unsigned request is replaced by the next, and a submitted one holds the account until its nonce is mined or its short TTL lapses | Integration: an abandoned request doesn't block the next | [#77](https://github.com/shanepreater/gajufreight/issues/77) |
| T4 | D | Flooding the public dead drop or sign-in endpoints | M / M | Rate limits per IP and per account at the API edge; request size caps (the spike's drop caps at 64 KiB) | Load test with abusive clients | [#77](https://github.com/shanepreater/gajufreight/issues/77), [#105](https://github.com/shanepreater/gajufreight/issues/105) |
| T5 | I | A plain-HTTP dead drop is read or altered in transit | L / M | Phones need HTTPS anyway (decision log #10); HTTPS everywhere with HSTS | Config check in deployment | [#74](https://github.com/shanepreater/gajufreight/issues/74) |
| T6 | T | The tx-builder runs on unpinned libraries: it loads whichever zx packages are newest on the host | M / H | Pin Hakuzaru and Sophia versions for the service, and ship exactly those in its image. **Still open:** `build-toolchain.sh` now builds both from pinned commits, and `check-toolchain.escript` shows that build signs as the zx package does, but the tx-builder (`paths.sh`, `run.sh`) still loads the host's newest zx packages until #146 wires the build in | CI builds the image from pinned sources | [#146](https://github.com/shanepreater/gajufreight/issues/146) (G1) |

### Sessions, the API and data (boundaries ① ④ ⑤)

| # | STRIDE | Threat | L / I | Controls | Test | Owner |
| :-: | :-: | :--- | :-: | :--- | :--- | :--- |
| T7 | S | A sign-in challenge is replayed, or reused on another site | M / H | Challenge bound to domain, network, account, nonce and expiry; verified against the challenge issued, never the text echoed (E9 tamper test); single use | Replay and tampered-message tests | [#82](https://github.com/shanepreater/gajufreight/issues/82) |
| T8 | E | Broken object-level authorisation: `/shipments/{id}` for someone else's shipment | H / H | Every endpoint authorises by party and status, reads included; no payload built for an action the caller can't take | Every endpoint called as every other role | [#81](https://github.com/shanepreater/gajufreight/issues/81) |
| T9 | I | Prices, margins or personal data leak through the API, exports or logs | M / H | Responses filtered by role; logs carry ids and hashes only (security skill); personal data encrypted per shipment | Role-filter tests; log-redaction tests | [#79](https://github.com/shanepreater/gajufreight/issues/79), [#101](https://github.com/shanepreater/gajufreight/issues/101) |
| T10 | T | An evidence document is swapped after its hash went on-chain | L / H | Content-addressed; digest verified on upload and every read; object lock | Swapped-object test | [#80](https://github.com/shanepreater/gajufreight/issues/80) |
| T11 | T, E | A malicious upload: oversized, wrong type, or active content | M / M | Size limits, type sniffing, served as a download with `nosniff`, outside the web root | Upload abuse tests | [#80](https://github.com/shanepreater/gajufreight/issues/80) |
| T12 | S | A guessed delivery code releases payment at once | M / M | 6 digits checked off-chain by the API, locked after 5 tries, and a signed check record in the evidence. **The API** builds `confirm_delivery` with `code_checked = true` only after a matching check, so without one the challenge window holds the payment. **The contract** can't verify the check: it trusts the attestor's `code_checked` flag (ADR 0006), so an attestor key used directly can release at once. The evidence record makes that visible afterwards, not impossible (R4) | Brute-force test; the API refuses `code_checked` without a stored check record | [#85](https://github.com/shanepreater/gajufreight/issues/85) |
| T13 | I | A walletless consignee's tracking link is forwarded or guessed | M / M | Unguessable, expiring, revocable capability links showing only the consignee's view | Link-scope tests | [#98](https://github.com/shanepreater/gajufreight/issues/98) |
| T14 | S, T | A forged external feed event (carrier TMS, port) | M / M | Signed webhooks (Ed25519 preferred), a timestamp window, dedupe; feeds only prompt an attestor and never change state | Forged and replayed webhook tests | [#114](https://github.com/shanepreater/gajufreight/issues/114) |
| T36 | I, E | A partner integration leaks a forwarder's carrier-account credentials, or a compromised partner pushes false data | L / H | Credentials encrypted per organisation with keys from the key service, used only for that organisation; partner data untrusted and never moves money or changes on-chain state; a threat row, runbook, feature flag and security review per partner (ADR 0021) | Adapter contract tests on recorded fixtures; credential-scope tests | [#165](https://github.com/shanepreater/gajufreight/issues/165), [#166](https://github.com/shanepreater/gajufreight/issues/166) |

### Contracts and the chain (boundaries ⑥ ⑦ ⑧)

| # | STRIDE | Threat | L / I | Controls | Test | Owner |
| :-: | :-: | :--- | :-: | :--- | :--- | :--- |
| T15 | E | A payee pays itself: attests its own milestone or delivery | M / H | `CONFLICTED_ATTESTOR` in the contract; the API also refuses the payee's staff wallets; removing an attestor needs both parties | Contract and API tests | [#68](https://github.com/shanepreater/gajufreight/issues/68), [#84](https://github.com/shanepreater/gajufreight/issues/84) |
| T16 | D | One party freezes funds: the consignee never confirms, the panel deadlocks, a dispute is raised and abandoned | M / H | Attestors can confirm; deadline refund; arbitration-window fallback; challenge-window release; payee release (ADR 0011) | Liveness tests per path; differential tests | [#65](https://github.com/shanepreater/gajufreight/issues/65)–[#68](https://github.com/shanepreater/gajufreight/issues/68), [#70](https://github.com/shanepreater/gajufreight/issues/70) |
| T17 | T | A look-alike quote or escrow is passed to the platform | L / H | Registry: only quotes and escrows the platform cloned; an escrow created by anyone but the platform is an inert template: unfunded, terminal, and rejected by every entrypoint (decision log #34) | Contract tests with look-alikes | [#63](https://github.com/shanepreater/gajufreight/issues/63) |
| T18 | D | Someone pre-funds a predictable clone address so a booking reverts (`WRONG_AMOUNT`) | L / L | The attacker loses what they sent; the booker retries at a new address | Documented (ADR 0005) | Accepted |
| T19 | T | A micro-fork drops a checkpoint or payout the UI already showed | M / M | Pending vs final; final by the network's rule (witness on mainnet); the indexer is reorg-safe; dropped transactions re-posted | Reorg test; fork watch E13 | [#78](https://github.com/shanepreater/gajufreight/issues/78), [#53](https://github.com/shanepreater/gajufreight/issues/53) |
| T20 | E | A bug in a live contract | L / H | External audit; pilot cap; `bookings_open` stops new bookings without touching live escrows; no upgrades to live escrows | Audit; runbook drill | [#107](https://github.com/shanepreater/gajufreight/issues/107), [#103](https://github.com/shanepreater/gajufreight/issues/103) |
| T21 | E | A captured admin quorum changes settings or templates | L / H | M-of-N with proposal expiry; bounded settings (the fee and bond rates capped at 10%); live escrows keep their terms; keys in hardware wallets | Contract tests on bounds | [#63](https://github.com/shanepreater/gajufreight/issues/63), [#104](https://github.com/shanepreater/gajufreight/issues/104) |
| T22 | D | Gaming the arbitration: a stacked panel or a 0% fallback | M / H | Panel members must be verified arbiters (`UNVERIFIED_ARBITER`), so a party can't name its own wallets; the shipper proposes and the forwarder can veto the panel or swap one arbiter; dispute terms are agreed by both sides and on-chain in full (ADR 0011, ADR 0022) | Contract tests: unverified, revoked and role-less arbiters refused; swap rules | [#64](https://github.com/shanepreater/gajufreight/issues/64), [#65](https://github.com/shanepreater/gajufreight/issues/65) |
| T28 | D | A payee never confirms, leaving the shipper's funds in an unconfirmed escrow | M / L | The shipper can `cancel_booking` at any time for a full refund; `confirm` closes after `confirm_window`; nothing else can happen to an unconfirmed escrow (ADR 0018) | Contract tests: cancel by the payer before and after `confirm_by`; every other call rejected while `Unconfirmed` | ADR 0018 |
| T29 | D | A forwarder books and declines repeatedly to waste shippers' time, since cancelling an unconfirmed booking costs nothing | L / L | `Cancelled` events are public and the directory records no-shows against the organisation (ADR 0009); verified organisations can be suspended | Indexer projection test: cancellations attributed to the canceller | [#83](https://github.com/shanepreater/gajufreight/issues/83) |
| T30 | S, E | A stolen verifier key issues false business-verification badges | L / M | The verifier is an admin's wallet, not a service key; the admins rotate it with `SetVerifier` and revoke what it issued; the app checks every badge against its own verification records (ADR 0019) | Contract tests: only the current verifier verifies or revokes; a rotated-out verifier is rejected | ADR 0019 |
| T31 | D, T | A payee floods an escrow with unfounded extra charges, or inflates one | M / L | The payer must accept each charge and attach exactly its amount; at most 20 per escrow; each carries an evidence hash; declines are public (ADR 0020) | Contract tests: only the payer accepts; the cap at 20 and 21; `WRONG_AMOUNT` at the amount ± 1 | ADR 0020 |
| T32 | T | An attestor signs an event milestone (`CUSTOMS:…`) that didn't happen | L / M | Attestors are named per shipment and never the payee; event labels pay only on an attestor's milestone checkpoint, in schedule order; evidence hash recorded | Contract tests: a scan-in can't pay an event label; the payee can't attest one | ADR 0020 |
| T33 | E | A shipper and forwarder understate the price and move ordinary freight into fee-free extra charges | M / L | Charge kinds are post-booking events with evidence; every charge's kind and amount is public; the app reports each forwarder's ratio of extras to price; admins can vote a fee or cap on extras if a pattern appears (ADR 0020) | Read-model report of extras-to-price by forwarder | ADR 0020 |
| T34 | T, E | Arbiters rule for one side to get paid, or a party raises frivolous disputes | M / M | Voting arbiters share the fee whichever way they vote; the raiser's deposit returns only if it wins at least half and otherwise goes to the other side, never to arbiters (ADR 0022) | Contract tests: fee shares with 1–3 voters and none; deposit at 49, 50 and 51% for each raiser | ADR 0022 |
| T35 | D | A shipper (with a friendly attestor) flags a dispute and leaves it unfunded, again and again, to freeze the escrow | M / M | The flag lapses after `deposit_window`; only one flag per escrow (`ALREADY_FLAGGED`); the challenge clock isn't reset, so a held delivery can still be released (ADR 0022) | Contract tests: fund at the window, `DEPOSIT_EXPIRED` and lapse one block after, re-flag refused; held-delivery paths with C10 ([#69](https://github.com/shanepreater/gajufreight/issues/69)) | ADR 0022 |

### Repository, CI and the maintainer account (boundary ⑩)

| # | STRIDE | Threat | L / I | Controls | Test | Owner |
| :-: | :-: | :--- | :-: | :--- | :--- | :--- |
| T23 | S | A phishing email or stolen session takes the maintainer's GitHub account | M / H | 2FA (passkey or key); review of SSH and GPG keys and tokens; the security log | Account review in the runbook | [#104](https://github.com/shanepreater/gajufreight/issues/104) |
| T24 | T | `main` is rewritten or bypassed | L / H | Ruleset (2026-10-06): signed commits, PR-only, the Quality gate required, no deletion or force push, bypass only through a PR | Ruleset verified by the API | Done |
| T25 | T, E | A malicious workflow from a fork PR, or a malicious dependency | M / H | Approval required for all outside contributors' workflows; actions pinned to SHAs; `permissions: contents: read`; lockfiles; Dependabot; CodeQL | actionlint; CI hygiene review | Done; [#73](https://github.com/shanepreater/gajufreight/issues/73) |
| T26 | T | A compiler or library swapped at its source | L / H | Compiler built from full commit hashes and shown byte-identical to zx (ADR 0014); the same for the tx-builder's libraries (G1) | CI builds from pinned commits | [#50](https://github.com/shanepreater/gajufreight/issues/50), [#146](https://github.com/shanepreater/gajufreight/issues/146) |
| T27 | I | A secret leaks into the repository or CI logs | L / H | No secrets in the repository; the secret store; CI by OIDC; feedback tokens server-side | Secret scanning on push | [#47](https://github.com/shanepreater/gajufreight/issues/47), [#87](https://github.com/shanepreater/gajufreight/issues/87) |

## Residual risks (accepted 2026-10-09)

| # | Risk | Why it remains | Until |
| :-: | :--- | :--- | :--- |
| R1 | A user signs a swapped transaction if both the API and the dashboard's own assets are compromised together | Wallets show raw data only, and the dashboard is the only place that decodes it | The safer GRIDS call request ([#118](https://github.com/shanepreater/gajufreight/issues/118)) |
| R2 | On-chain data is public: agreed terms, leg prices and margins, votes, fee income | A design decision (decision log #4, #5; HLD §6.8) | Permanent, by decision |
| R3 | A physical package label can be copied | Labels identify, signatures authorise (ADR 0003); cloning is made visible, not impossible | Permanent |
| R4 | An attestor is trusted for what it signs, including the `code_checked` flag that skips the challenge window (T12) | Named per escrow and agreed by both sides, never the payee; a false attestation or a release without a matching check record surfaces in a dispute | M-of-N attestation ([#113](https://github.com/shanepreater/gajufreight/issues/113)) |
| R5 | Pre-funding a predictable clone address reverts a booking | Costs the attacker the funds sent; the booker retries | Permanent, low impact |

## Gaps found

All four were approved on 2026-10-09; each is now an issue or an amendment to the issue named:

| # | Gap | Proposed handling |
| :-: | :--- | :--- |
| G1 | The tx-builder loads whichever zx package versions are newest on the host, including unrelated GajuDesk packages | [#146](https://github.com/shanepreater/gajufreight/issues/146), accepted with ADR 0012 on 2026-10-09: pin Hakuzaru and Sophia for the service from source with checksums (as `build-toolchain.sh` does), and ship them in its image. Blocks mainnet |
| G2 | Showing what's signed relies on the API's own description | Added to [#91](https://github.com/shanepreater/gajufreight/issues/91): the dashboard decodes the unsigned transaction itself and checks its target, the pinned `Platform` address or the platform's registry for a quote or escrow (T1) |
| G3 | No rate limits are specified for the public relay, sign-in and feedback endpoints | Added to [#77](https://github.com/shanepreater/gajufreight/issues/77), [#82](https://github.com/shanepreater/gajufreight/issues/82) and [#87](https://github.com/shanepreater/gajufreight/issues/87) with per-IP and per-account limits and size caps |
| G4 | No incident runbook for a compromised API host | Added to [#103](https://github.com/shanepreater/gajufreight/issues/103): containment (rotate service keys, switch `bookings_open` off), what funds in flight are exposed (none held by us), and who we tell |
