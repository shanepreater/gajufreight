# Translation guide

What the app's words must mean in every language. The rules for messages in code are in [ADR 0024](../adr/0024-languages.md). Each language's chosen terms are in its own skill, `.claude/skills/translate-<language>/`.

## How to translate

1. **Start from the English message, its description and the screen it's on.** Never translate a word list without seeing the screen.
2. **Translate the meaning for the person using it,** such as a driver at a door or a shipper about to pay. Don't follow English word order.
3. **Use the skill's term every time.** If a term is wrong, change it there and in every message, in one PR.
4. **Leave alone** `{placeholders}`, ICU keywords, company names, product names (GajuFreight, Gajumaru, GajuDesk, GajuMobile, GRIDS), place and Incoterm codes, and what people typed.
5. **Never type a formatted number, date or amount.** `Intl` does it.
6. **Give every plural form the language has,** and test with 0, 1, 2 and 1,000,000.
7. **If the English is unclear, fix the English first.**
8. **Look at the screen afterwards,** on a phone, with the longest realistic text.

Check signing, payment and dispute wording twice: translate it back to English without looking, and compare. A person who misreads it can lose money.

**Agents produce drafts.** A language stays marked as a draft until a native speaker who knows freight has checked it. Never remove the mark without their name in the PR.

## What each term must mean

| Term | It means | It must not suggest |
| :--- | :--- | :--- |
| Shipper | The company sending the goods and paying | The carrier or the shipping line |
| Forwarder | The company that agrees one price and organises the whole journey | A company that only drives or sails |
| Carrier | The company that moves the goods on one leg | The forwarder |
| Receiver (consignee) | The company the goods are delivered to. It never pays or signs | The buyer in a sale |
| Quote | A forwarder's price, stages and date. Binding once accepted | An estimate |
| Locked | The whole price is in the contract, and nobody can take it out alone | A bank account, trust or licensed escrow service, or a frozen account |
| Stake to confirm | What the forwarder pays to take the job. It's our fee, and is **not returned**. True while `bond_bps` is 0; if that changes, so must this term ([ADR 0018](../adr/0018-confirmation-bond.md)) | A refundable deposit, or a bet |
| Stage payment | Part of the price, paid when an independent company confirms a stage | An instalment on a loan |
| Releasing | Sent, but could still be undone | Paid |
| Final | Can't be undone. Only now is money "paid" | Merely confirmed or received |
| Scan in | Goods arrive and are taken into custody at a place | Scanning a document |
| Delivery code | Six digits the receiver gives the driver | A password or payment code |
| Sign | Approve with a wallet | A handwritten signature, or signing for a parcel |
| Dispute | A formal disagreement the arbiters decide | A complaint to customer service, or a lawsuit |
| Arbiter | One of the independent panel who split the unpaid money | A judge or a mediator |
| Network fee | A tiny cost paid to the Gajumaru network | Our fee |
| Practice mode | A safe rehearsal: nothing is sent and no money moves | A test of the person, or the testnet |

**Legal check:** the words for "locked", "stake", "dispute" and "arbiter" can carry legal weight. Before mainnet, someone who knows that country's rules checks them too.
