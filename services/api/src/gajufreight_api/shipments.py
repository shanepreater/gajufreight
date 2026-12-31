"""Works out each shipment's status, money and history from the chain's events.

``project`` is a pure function of the event list, so the same chain always gives the
same shipments. The contracts log every state change and payout (shipment-escrow.aes);
terms too large for an event come from the call that carried them (ADR 0013).
"""

from collections.abc import Iterable, Sequence
from typing import Annotated, cast

from pydantic import (
    Field,
    PlainSerializer,
    TypeAdapter,
    ValidationError,
    computed_field,
)

from gajufreight_api.api_docs import Documented
from gajufreight_api.chain_reader import ChainEvent, contract_address

# Amounts are puck (10^18 = 1 Gaju), past what JavaScript's numbers hold exactly, so
# they leave the API as decimal strings.
Puck = Annotated[int, PlainSerializer(str, return_type=str)]
# Any other number, as far as JavaScript holds it exactly. Strangers can put larger ones
# on the chain, and a page that can't read one shipment can't show the list.
Whole = Annotated[int, Field(ge=0, lt=2**53)]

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


class Milestone(Documented):
    """Part of the price, paid when an attestor records this location."""

    location: str
    """Place whose scan-in pays this stage."""
    pct: Annotated[int, Field(ge=1, le=100)]
    """Share of the price, in percent."""
    paid: bool = False
    """Whether it has been paid."""


class Terms(Documented):
    """What a forwarder offers, or what was agreed."""

    price: Annotated[Puck, Field(gt=0, lt=10**30)]
    """Whole price, in puck."""
    schedule: list[Milestone]
    """Stages paid on the way; the rest is paid on delivery."""
    deadline: Whole
    """Last key-block height before the shipper can claim a refund."""
    attestors: list[str] = Field(min_length=1)
    """Accounts that may record scans and the delivery."""
    replace: tuple[str, str] | None
    """Arbiter to swap: outgoing, then newcomer. Accepting the offer agrees to it."""


class Offer(Documented):
    """One invited forwarder's side of the negotiation."""

    forwarder: str
    """Invited forwarder's account."""
    terms: Terms | None = None
    """Terms offered; null before an offer, or if no escrow could take them."""
    valid_until: int | None = None
    """Last key-block height at which it can be accepted."""
    terms_hash: str | None = None
    """Hash of the terms. Send it back to accept exactly these."""
    countered_price: Puck | None = None
    """Price the shipper asked for, while it waits for an answer."""
    declined: bool = False
    """Whether the forwarder has declined."""


class CargoLine(Documented):
    """Identical units, as stated on the request."""

    count: Whole
    """How many units."""
    length_mm: Whole
    """Length of one unit, in millimetres."""
    width_mm: Whole
    """Width of one unit, in millimetres."""
    height_mm: Whole
    """Height of one unit, in millimetres."""
    weight_g: Whole
    """Weight of one unit, in grams."""


class Consignment(Documented):
    """What is moving, and where."""

    units: list[CargoLine]
    """Goods, one line for each kind of unit."""
    origin: str
    """Where it leaves from, as a UN/LOCODE."""
    destination: str
    """Where it goes, as a UN/LOCODE."""
    incoterm: str
    """Agreed Incoterm, such as `FCA`."""
    deliver_by: Whole | None
    """Latest delivery deadline an offer may have, as a key-block height."""


class Dispute(Documented):
    """Who settles a dispute, and how."""

    panel: list[str]
    """Arbiters' accounts."""
    quorum: Whole
    """How many arbiters must vote the same way."""
    window: Whole
    """Key blocks the arbiters have to decide."""
    fallback: Whole
    """Percentage paid to the forwarder if they don't decide."""
    challenge: Whole
    """Key blocks in which a delivery can be challenged."""


class Money(Documented):
    """Where the money is: ``price`` = ``paid + refunded + arbiters + held``.

    The bond, the dispute deposit and extra charges are on top of the price.
    """

    price: Puck
    """Agreed price."""
    held: Puck
    """Still in the contract."""
    paid: Puck = 0
    """Paid to the forwarder."""
    refunded: Puck = 0
    """Returned to the shipper."""
    arbiters: Puck = 0
    """Paid to the arbiters."""
    fee: Puck = 0
    """GajuFreight's fee, taken from the forwarder's bond; 0 until it confirms."""
    bond_held: Puck = 0
    """Forwarder's bond still in the contract."""
    deposit_held: Puck = 0
    """Dispute deposit still in the contract."""
    charges: Puck = 0
    """Accepted extra charges, paid straight to the forwarder."""


class TimelineEntry(Documented):
    """One thing that happened, and the transaction that proves it."""

    event: str
    """Name of the contract's event."""
    details: dict[str, str]
    """Event's fields, by name."""
    caller: str
    """Account that signed the transaction."""
    tx_hash: str
    """Transaction that proves it."""
    height: int
    """Key-block height."""
    time: int
    """Time, in Unix milliseconds."""
    final: bool
    """Whether it can no longer be dropped."""


class ShipmentSummary(Documented):
    """A shipment as a list shows it, from the request for quotes onwards."""

    id: str
    """Quote request's contract address."""

    @computed_field(  # type: ignore[prop-decorator]
        description="Short code people call it by, such as `GF-7K2M`."
    )
    @property
    def code(self) -> str:
        """Made from the end of the id, so it never changes and needs no storage."""
        return f"GF-{self.id[-4:].upper()}"

    escrow: str | None = None
    """Contract holding the money, once booked."""
    parent: str | None = None
    """Main shipment's escrow, if this is a leg."""
    status: str = "Requested"
    """Contract's status, such as `Quoted`, `InTransit` or `Released`."""
    shipper: str
    """Shipper's account."""
    forwarder: str | None = None
    """Forwarder's account, once agreed."""
    consignment: Consignment
    """Goods and route that forwarders price."""
    offers: list[Offer]
    """One for each invited forwarder, answered or not."""
    agreed: Terms | None = None
    """Terms the shipper accepted."""
    money: Money | None = None
    """Where the money is, once booked, counting what could still be dropped."""
    settled_money: Money | None = None
    """The same, counting only what is final. Show money as paid from here."""
    requested_at: int
    """Time of the request, in Unix milliseconds."""
    final: bool = True
    """Whether nothing here can still be dropped."""
    latest: TimelineEntry | None = None
    """Last thing that happened."""


class Shipment(ShipmentSummary):
    """A shipment in full."""

    job: str
    """Hash of the goods and the consignee, which stay off-chain."""
    dispute: Dispute
    """Arbiters and rules agreed for a dispute."""
    timeline: list[TimelineEntry] = Field(default_factory=list)
    """Everything that has happened, oldest first."""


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
            shipment.latest = entry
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
    """Start a shipment; None if its details aren't known or make no sense.

    They aren't known if another contract asked.
    """
    args = _args(event, "new_quote")
    if args is None:
        return None
    try:
        consignment = Consignment.model_validate(args["consignment"])
        dispute = Dispute.model_validate(args["dispute"])
    except ValidationError:
        return None
    invited = cast("list[str]", args["invited"])
    return Shipment(
        id=contract_address(event.fields[0]),
        parent=contract_address(args["parent"]) if args["parent"] else None,
        shipper=str(event.fields[1]),
        consignment=consignment,
        job=str(args["job"]),
        dispute=dispute,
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
            offer.terms, offer.valid_until = _offered(args) if args else (None, None)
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


def _offered(args: dict[str, object]) -> tuple[Terms, int] | tuple[None, None]:
    """Return an offer's terms and last block, or neither if no escrow could take it.

    The quote contract checks little of an offer, so a stranger's can hold anything.
    """
    given = cast("dict[str, object]", args["t"])
    schedule = cast("list[tuple[str, int]]", given["schedule"])
    try:
        stages = [Milestone(location=place, pct=pct) for place, pct in schedule]
        terms = Terms.model_validate({**given, "schedule": stages})
        valid_until = TypeAdapter(Whole).validate_python(args["valid_until"])
    except ValidationError:
        return None, None
    if sum(stage.pct for stage in stages) > 100:
        return None, None
    return terms, valid_until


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
