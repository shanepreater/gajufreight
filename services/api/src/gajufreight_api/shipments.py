"""Works out each shipment's status, money and history from the chain's events.

``project`` is a pure function of the event list, so the same chain always gives the
same shipments. The contracts log every state change and payout (shipment-escrow.aes);
terms too large for an event come from the call that carried them (ADR 0013).
"""

from collections.abc import Iterable, Sequence
from typing import Annotated, cast

from pydantic import BaseModel, Field, PlainSerializer

from gajufreight_api.chain_reader import ChainEvent, contract_address

# Amounts are puck (10^18 = 1 Gaju), past what JavaScript's numbers hold exactly, so
# they leave the API as decimal strings.
Puck = Annotated[int, PlainSerializer(str, return_type=str)]

# Each event's fields by name, in the contracts' order (test_shipments checks them
# against the source). The timeline shows them, so the names are part of the API.
EVENT_FIELDS: dict[str, tuple[str, ...]] = {
    # platform.aes, for the events that belong to a shipment
    "QuoteCreated": ("quote", "requester"),
    "EscrowBooked": ("escrow", "quote", "payer"),
    "LegReleased": ("leg", "returned"),
    # quote-request.aes
    "Quoted": ("invitee", "terms_hash", "round"),
    "Countered": ("invitee", "price"),
    "Declined": ("invitee",),
    "Accepted": ("invitee", "terms_hash"),
    "RequestWithdrawn": (),
    # shipment-escrow.aes
    "Booked": ("quote", "payee", "job_hash"),
    "CheckpointAdded": ("attestor", "kind", "evidence", "location"),
    "StatusChanged": ("status",),
    "MilestonePaid": ("location", "amount"),
    "Voted": ("arbiter", "payee_pct"),
    "Settled": ("to_payee", "to_payer"),
    "RefundPaid": ("amount",),
    "Confirmed": ("bond", "fee"),
    "Cancelled": ("by",),
    "FeePaid": ("treasury", "amount"),
    "BondReleased": ("to_payee", "to_payer"),
    "AttestorAdded": ("attestor",),
    "AttestorRemovalApproved": ("attestor", "by"),
    "AttestorRemoved": ("attestor",),
    "ChargeProposed": ("id", "kind", "amount"),
    "ChargeAccepted": ("id", "amount"),
    "ChargeDeclined": ("id",),
    "DisputeRaised": ("raiser", "deposit"),
    "Flagged": ("attestor", "evidence"),
    "DisputeLapsed": (),
    "ArbiterPaid": ("arbiter", "amount"),
    "DepositReturned": ("to", "amount"),
    "DepositForfeited": ("to", "amount"),
}
CHECKPOINT_KINDS = ("Milestone", "ScanIn", "ScanOut", "Delivery")
CHARGE_KINDS = ("Demurrage", "Detention", "Waiting", "Redelivery", "Duty", "Other")
CONTRACT_FIELDS = {"quote", "escrow", "leg"}  # logged as accounts, like any address
KINDS = {"CheckpointAdded": CHECKPOINT_KINDS, "ChargeProposed": CHARGE_KINDS}


class Milestone(BaseModel):
    """Part of the price, paid when an attestor records this location."""

    location: str
    pct: int
    paid: bool = False


class Terms(BaseModel):
    """What a forwarder offers, or what was agreed."""

    price: Puck
    schedule: list[Milestone]
    deadline: int  # key-block height
    attestors: list[str]
    replace: tuple[str, str] | None  # an arbiter swapped: outgoing, newcomer


class Offer(BaseModel):
    """One invited forwarder's side of the negotiation."""

    forwarder: str
    terms: Terms | None = None
    valid_until: int | None = None  # key-block height
    terms_hash: str | None = None  # what the requester accepts
    countered_price: Puck | None = None  # waiting for the forwarder's answer
    declined: bool = False


class CargoLine(BaseModel):
    """Identical units, as stated on the request."""

    count: int
    length_mm: int
    width_mm: int
    height_mm: int
    weight_g: int


class Consignment(BaseModel):
    """What is moving, and where."""

    units: list[CargoLine]
    origin: str
    destination: str
    incoterm: str
    deliver_by: int | None


class Dispute(BaseModel):
    """Who settles a dispute, and how."""

    panel: list[str]
    quorum: int
    window: int
    fallback: int
    challenge: int


class Money(BaseModel):
    """Where the money is: ``price`` = ``paid + refunded + arbiters + held``.

    The bond, the dispute deposit and extra charges are on top of the price.
    """

    price: Puck
    held: Puck
    paid: Puck = 0  # to the forwarder
    refunded: Puck = 0  # to the shipper
    arbiters: Puck = 0
    fee: Puck = 0  # taken from the forwarder's bond
    bond_held: Puck = 0
    deposit_held: Puck = 0
    charges: Puck = 0  # accepted extras, paid straight to the forwarder


class TimelineEntry(BaseModel):
    """One thing that happened, and the transaction that proves it."""

    event: str
    details: dict[str, str]
    caller: str
    tx_hash: str
    height: int
    time: int  # Unix milliseconds
    final: bool


class ShipmentSummary(BaseModel):
    """A shipment as a list shows it, from the request for quotes onwards."""

    id: str  # the quote request's address
    escrow: str | None = None
    parent: str | None = None  # the main escrow, if this is a leg
    status: str = "Requested"
    shipper: str
    forwarder: str | None = None  # once agreed
    consignment: Consignment
    money: Money | None = None  # once booked
    settled_money: Money | None = None  # the same, counting only what is final
    requested_at: int  # Unix milliseconds
    final: bool = True  # nothing here can still be dropped


class Shipment(ShipmentSummary):
    """A shipment in full."""

    job: str  # the hash of the goods and the consignee, which stay off-chain
    dispute: Dispute
    offers: list[Offer]
    agreed: Terms | None = None
    timeline: list[TimelineEntry] = Field(default_factory=list)


def shipments_from(events: Sequence[ChainEvent], final: int) -> list[Shipment]:
    """Return every shipment, newest first; the first ``final`` events are settled."""
    settled = {s.id: s.money for s in project(events[:final])}
    shipments = project(events)
    by_address = {s.id: s for s in shipments}
    by_address |= {s.escrow: s for s in shipments if s.escrow is not None}
    for index, event in enumerate(events):
        shipment = by_address.get(_subject(event))
        if shipment is not None:
            entry = _timeline_entry(event, final=index < final)
            shipment.timeline.append(entry)
            shipment.final = shipment.final and entry.final
    for shipment in shipments:
        shipment.settled_money = settled.get(shipment.id)
    return shipments[::-1]


def project(events: Iterable[ChainEvent]) -> list[Shipment]:
    """Apply the events in order; return the shipments, oldest first."""
    shipments: dict[str, Shipment] = {}  # by quote address
    by_escrow: dict[str, Shipment] = {}
    for event in events:
        if event.name == "QuoteCreated":
            shipment = _requested(event)
            if shipment is not None:
                shipments[shipment.id] = shipment
        elif event.name == "Booked":
            booked = shipments.get(contract_address(event.fields[0]))
            if booked is not None:
                _book(booked, event)
                by_escrow[event.contract] = booked
        elif (quoted := shipments.get(event.contract)) is not None:
            _apply_to_quote(quoted, event)
        elif (moving := by_escrow.get(event.contract)) is not None:
            _apply_to_escrow(moving, event)
    return list(shipments.values())


def _subject(event: ChainEvent) -> str:
    """Return the quote or escrow an event is about."""
    if event.contract_name == "platform" and event.name in EVENT_FIELDS:
        return contract_address(event.fields[0])
    return event.contract


def _timeline_entry(event: ChainEvent, final: bool) -> TimelineEntry:
    names = EVENT_FIELDS.get(event.name, ())
    details = {n: str(v) for n, v in zip(names, event.fields, strict=False)}
    for name in CONTRACT_FIELDS & details.keys():
        details[name] = contract_address(details[name])
    if event.name in KINDS:
        details["kind"] = KINDS[event.name][int(details["kind"])]
    return TimelineEntry(
        event=event.name,
        details=details,
        caller=event.caller,
        tx_hash=event.tx_hash,
        height=event.height,
        time=event.time,
        final=final,
    )


def _args(event: ChainEvent, function: str) -> dict[str, object] | None:
    """Return the arguments of ``event``'s call, if it was a call to ``function``."""
    if event.call is None or event.call.function != function:
        return None
    return event.call.args


def _requested(event: ChainEvent) -> Shipment | None:
    """Start a shipment; None if another contract asked, so its details aren't known."""
    args = _args(event, "new_quote")
    if args is None:
        return None
    invited = cast("list[str]", args["invited"])
    return Shipment(
        id=contract_address(event.fields[0]),
        parent=contract_address(args["parent"]) if args["parent"] else None,
        shipper=str(event.fields[1]),
        consignment=Consignment.model_validate(args["consignment"]),
        job=str(args["job"]),
        dispute=Dispute.model_validate(args["dispute"]),
        offers=[Offer(forwarder=a) for a in dict.fromkeys(invited)],
        requested_at=event.time,
    )


def _apply_to_quote(shipment: Shipment, event: ChainEvent) -> None:
    if event.name == "RequestWithdrawn":
        shipment.status = "Withdrawn"
        return
    offer = next(o for o in shipment.offers if o.forwarder == event.fields[0])
    match event.name:
        case "Quoted":
            args = _args(event, "quote")
            offer.terms = _terms(args["t"]) if args else None
            offer.valid_until = cast("int", args["valid_until"]) if args else None
            offer.terms_hash = str(event.fields[1])
            offer.countered_price = None
            shipment.status = "Quoted"
        case "Countered":
            offer.countered_price = cast("int", event.fields[1])
        case "Declined":
            offer.declined = True
            offer.countered_price = None
        case "Accepted":
            shipment.status = "Agreed"
            shipment.forwarder = offer.forwarder
            # A copy: paying a milestone mustn't change the offer it came from.
            shipment.agreed = offer.terms and offer.terms.model_copy(deep=True)
            if shipment.agreed is not None and shipment.agreed.replace is not None:
                outgoing, newcomer = shipment.agreed.replace
                panel = shipment.dispute.panel
                shipment.dispute.panel = [
                    newcomer if arbiter == outgoing else arbiter for arbiter in panel
                ]


def _terms(terms: object) -> Terms:
    given = cast("dict[str, object]", terms)
    schedule = cast("list[tuple[str, int]]", given["schedule"])
    milestones = [Milestone(location=place, pct=pct) for place, pct in schedule]
    return Terms.model_validate({**given, "schedule": milestones})


def _book(shipment: Shipment, event: ChainEvent) -> None:
    """The escrow opens holding exactly the agreed price (WRONG_AMOUNT otherwise)."""
    shipment.escrow = event.contract
    shipment.status = "Unconfirmed"
    if shipment.agreed is not None:
        price = shipment.agreed.price
        shipment.money = Money(price=price, held=price)


def _apply_to_escrow(shipment: Shipment, event: ChainEvent) -> None:
    if event.name == "StatusChanged":
        shipment.status = str(event.fields[0])
    elif event.name == "CheckpointAdded" and event.fields[1] != 3:
        shipment.status = "InTransit"  # the one change with no StatusChanged of its own
    elif event.name == "MilestonePaid" and shipment.agreed is not None:
        # The contract only ever pays the next one (release_milestone).
        unpaid = (m for m in shipment.agreed.schedule if not m.paid)
        next(unpaid).paid = True
    if shipment.money is not None:
        _move_money(shipment.money, event)


def _move_money(money: Money, event: ChainEvent) -> None:
    """Follow one payout, as the escrow's own pay functions make it."""
    amounts = [field if isinstance(field, int) else 0 for field in event.fields]
    match event.name:
        case "Confirmed":
            bond, money.fee = amounts
            money.bond_held = bond - money.fee
        case "MilestonePaid":
            _pay(money, amounts[1])
        case "StatusChanged" if event.fields[0] == "Released":
            _pay(money, money.held)
        case "RefundPaid":
            money.refunded += amounts[0]
            money.held -= amounts[0]
        case "DisputeRaised":
            money.deposit_held = amounts[1]
        case "Settled":
            _pay(money, amounts[0])
            money.refunded += amounts[1]
            money.held -= amounts[1]
        case "ArbiterPaid":
            money.arbiters += amounts[1]
            money.held -= amounts[1]
        case "DepositReturned" | "DepositForfeited":
            money.deposit_held = 0
        case "BondReleased":
            money.bond_held = 0
        case "ChargeAccepted":
            money.charges += amounts[1]


def _pay(money: Money, amount: int) -> None:
    money.paid += amount
    money.held -= amount
