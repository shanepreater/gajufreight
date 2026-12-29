# Journey: deliver the final mile (driver)

| | |
| :--- | :--- |
| **Status** | Draft (wireframe round 5) |
| **Last reviewed** | 2026-10-03 |
| **Related** | [Wireframes](../wireframes/proof-of-delivery.html) · [Track and receive](receive-delivery-journey.md) · [ADR 0006](../adr/0006-final-mile-proof-of-delivery.md) · [ADR 0008: sessions](../adr/0008-app-sessions.md) |

The consignee may have no wallet ([decision log](../decision-log.md) #8). The driver's proof of delivery and the code check never need one.

## Job

When I reach a delivery address, I want to prove I delivered quickly, so I'm paid and can get to the next stop.

## Journey

| Stage | Doing | Thinking | Feeling | Pain point | Opportunity |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Start shift | Unlocks the app | "Let me just get going" | Busy | Logging in on every stop | One wallet signature per shift, then the screen lock ([ADR 0008](../adr/0008-app-sessions.md)) |
| Arrive | Opens the stop | "Which door, and what's for here?" | Rushed | Hunting for the right parcels | Stop address, door, and the packages expected here |
| **Hand over** 📦 | Scans each package off the van | "Did I get them all?" | Rushed | Missing items found later | A running "2 of 3", with known-missing items already marked |
| Prove | Takes photos, asks for the code | "Is that enough proof?" | Hurried | Arguments about deliveries later | At least 1 photo, then the code (or why there's none) |
| **Sign** 💰 | Signs proof of delivery | "Am I done?" | Relieved | No signal | Saved on the phone, then signed once there's signal ([ADR 0012](../adr/0012-transaction-building-and-grids-relay.md)). Pending, then final |

## Flow

**Entry:** the day's route → *Stop 3 of 9*.

1. **Scan at the door:** each package against the manifest.
2. **Photos:** at least 1. *Received by* is optional.
3. **Delivery code:** enter it, or choose *Left in a safe place* or *Receiver didn't have the code*.
4. **Review and sign** in GajuMobile.
5. **If the consignee reports a problem** (now or within the window): **Flag a problem for the consignee** with the photos as evidence. The consignee never pays or signs; the shipper raises the dispute with the deposit within 3 days, or the flag lapses. Once a delivery is held only the shipper can raise it; the forwarder can raise a flag only before delivery. A shipment can be flagged once ([ADR 0022](../adr/0022-arbitration.md)).

**Steps:** 4 screens and 1 signature per stop.

**Exits and edge cases:**
- **Wrong code:** "2 tries left". After 5 tries, entry locks, and the driver delivers without a code.
- **Not an attestor on this shipment** (joined after booking): blocked before scanning, with who can sign instead.
- **Package not on board:** recorded as missing, and the delivery still goes ahead. The final payment is held for 24 h.
- **No signal:** the delivery is saved on the phone, and the app asks for the signature once there's signal. The scan times are in the evidence.
