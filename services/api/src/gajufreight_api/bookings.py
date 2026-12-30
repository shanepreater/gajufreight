"""The demo's steps from quote to payout, each as one transaction for one wallet.

Every step is tried on the chain first (the tx-builder's dry run), so the contract
itself decides who may do what and when, and nobody is asked to sign a call it would
refuse.
"""

from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, TypeAdapter

from gajufreight_api.documents import Documents, Goods, Manifest, Package
from gajufreight_api.errors import ApiError
from gajufreight_api.relay import Relay, check_worth_signing
from gajufreight_api.shipment_routes import ShipmentStore
from gajufreight_api.shipments import (
    CargoLine,
    Consignment,
    Dispute,
    Milestone,
    Puck,
    Shipment,
    Terms,
)
from gajufreight_api.sophia import (
    HASH,
    TEXT,
    Literal,
    address,
    digest,
    is_account,
    some,
    sophia,
)
from gajufreight_chain.tx_builder import HashPart, TxBuilderClient

FEE_CAP_BPS = 1000  # fee_due in shipment-escrow.aes: never above 10% of the price


def _account(value: str) -> str:
    if not is_account(value):
        raise ValueError("not an account address")
    return value


Address = Annotated[str, AfterValidator(_account)]
Hash = Annotated[str, Field(pattern=HASH)]
Label = Annotated[str, Field(pattern=TEXT)]
Height = Annotated[int, Field(gt=0)]
Count = Annotated[int, Field(gt=0, lt=10**9)]
# Text, because JavaScript would round a number this large.
PuckText = Annotated[str, Field(pattern=r"^[1-9][0-9]{0,29}$")]


class Body(BaseModel):
    """A request body: anything it doesn't name is refused."""

    model_config = ConfigDict(extra="forbid")


class NewLine(Body, CargoLine):
    """Identical units, in millimetres and grams."""

    count: Annotated[int, Field(gt=0, le=1000)]
    length_mm: Count
    width_mm: Count
    height_mm: Count
    weight_g: Count


class NewConsignment(Body, Consignment):
    """What forwarders price. All of it is public."""

    units: list[NewLine] = Field(min_length=1, max_length=20)  # type: ignore[assignment]
    origin: Label
    destination: Label
    incoterm: Label
    deliver_by: Height | None = None


class NewDispute(Body, Dispute):
    """Who settles a dispute, and how."""

    panel: list[Address] = Field(min_length=1, max_length=20)
    quorum: Count
    window: Count
    fallback: Annotated[int, Field(ge=0, le=100)]
    challenge: Count


class NewGoods(Body):
    """What only the parties see: what is in each package, and where it goes."""

    packages: list[Annotated[str, Field(min_length=1, max_length=200)]] = Field(
        min_length=1, max_length=1000
    )
    deliver_to: str = Field(min_length=1, max_length=500)


class NewRequest(Body):
    """A shipper's request for quotes."""

    signer: Address
    invited: list[Address] = Field(min_length=1, max_length=20)
    consignment: NewConsignment
    dispute: NewDispute
    goods: NewGoods


class Stage(Body):
    """Part of the price, paid when the goods are scanned in at this place."""

    location: Label
    pct: Annotated[int, Field(ge=1, le=100)]


class NewQuote(Body):
    """A forwarder's offer. What the stages leave is paid on delivery."""

    signer: Address
    price: PuckText
    schedule: list[Stage] = Field(max_length=100)
    deadline: Height
    attestors: list[Address] = Field(min_length=1, max_length=20)
    valid_until: Height


class Acceptance(Body):
    """The offer the shipper saw: the contract refuses it if it has changed since."""

    forwarder: Address
    terms_hash: Hash


class Evidence(Body):
    """What was found at a scan."""

    signer: Address
    packages: list[Label] = Field(min_length=1, max_length=1000)
    note: str = Field(default="", max_length=500)


class NewCheckpoint(Evidence):
    """A scan-in at a place on the way."""

    location: Label


class NewDelivery(Evidence):
    """A delivery; without the customer's code the last payment waits."""

    code: Annotated[str, Field(pattern=r"^[0-9]{6}$")] | None = None


class PlatformFee(BaseModel):
    """GajuFreight's fee for one shipment, and the terms it comes from."""

    amount: Puck
    rate_bps: int  # hundredths of a percent
    minimum: Puck


class ToSign(BaseModel):
    """A transaction waiting for a wallet, and what signing it costs."""

    id: str  # follow it at /signing-requests/{id}
    action: str
    signer: str
    link: str  # opens the wallet; a secret
    amount: Puck  # sent with the call
    network_fee: Puck
    expires_at: int  # key-block height
    platform_fee: PlatformFee | None = None  # on the forwarder's own steps


class FeeTerms(BaseModel):
    """The rates fixed when the quote was requested (ADR 0018)."""

    fee_bps: int
    min_fee: int
    bond_bps: int

    def fee(self, price: int) -> PlatformFee:
        """Work out the fee as the escrow will (``fee_due``)."""
        fee = max(price * self.fee_bps // 10_000, self.min_fee)
        capped = min(fee, price * FEE_CAP_BPS // 10_000)
        return PlatformFee(amount=capped, rate_bps=self.fee_bps, minimum=self.min_fee)

    def bond(self, price: int) -> int:
        """Return what the forwarder pays to confirm: the fee, or a larger stake."""
        return max(self.fee(price).amount, price * self.bond_bps // 10_000)


class Bookings:
    """Builds each step's call and hands it to the relay."""

    def __init__(
        self,
        relay: Relay,
        tx_builder: TxBuilderClient,
        shipments: ShipmentStore,
        documents: Documents,
        platform: str,
    ) -> None:
        """Book through the ``platform`` contract."""
        self._relay = relay
        self._tx_builder = tx_builder
        self._shipments = shipments
        self._documents = documents
        self._platform = platform

    def request_quotes(self, body: NewRequest) -> ToSign:
        """Ask forwarders for a price. The goods are kept here; their hash is public."""
        if len(body.goods.packages) != sum(u.count for u in body.consignment.units):
            raise ApiError("WRONG_PACKAGE_COUNT", 400)
        packages = [
            Package(id=f"P{number}", contents=contents)
            for number, contents in enumerate(body.goods.packages, start=1)
        ]
        goods = Manifest(packages=packages, deliver_to=body.goods.deliver_to)
        manifest = self._documents.put(goods.model_dump())
        job = self._job_hash(manifest)
        self._documents.add_job(job, manifest)
        load, dispute = body.consignment, body.dispute
        return self._open(
            body.signer,
            "platform",
            self._platform,
            "new_quote",
            [
                [address(a) for a in body.invited],
                digest(job),
                {**load.model_dump(), "deliver_by": some(load.deliver_by)},
                {**dispute.model_dump(), "panel": [address(a) for a in dispute.panel]},
                some(None),
            ],
        )

    def quote(self, shipment_id: str, body: NewQuote) -> ToSign:
        """Offer a price."""
        shipment = self._shipments.find(shipment_id)
        offered = Terms(
            price=int(body.price),
            schedule=[Milestone(**stage.model_dump()) for stage in body.schedule],
            deadline=body.deadline,
            attestors=body.attestors,
            replace=None,
        )
        self._check_bookable(shipment, body.signer, offered)
        terms = {
            "price": offered.price,
            "schedule": [(stage.location, stage.pct) for stage in body.schedule],
            "deadline": body.deadline,
            "attestors": [address(a) for a in body.attestors],
            "replace": some(None),
        }
        fee = self._fee_terms(shipment, body.signer).fee(offered.price)
        return self._open(
            body.signer,
            "quote-request",
            shipment.id,
            "quote",
            [terms, body.valid_until],
            platform_fee=fee,
        )

    def accept(self, shipment_id: str, body: Acceptance) -> ToSign:
        """Accept one offer, exactly as shown."""
        shipment = self._shipments.find(shipment_id)
        for offer in shipment.offers:
            if offer.forwarder == body.forwarder and offer.terms is not None:
                self._check_bookable(shipment, body.forwarder, offer.terms)
        return self._open(
            shipment.shipper,
            "quote-request",
            shipment.id,
            "accept",
            [address(body.forwarder), digest(body.terms_hash)],
        )

    def book(self, shipment_id: str) -> ToSign:
        """Book the agreed shipment, locking its price."""
        shipment = self._shipments.find(shipment_id)
        price = _agreed_price(shipment)
        manifest = self._documents.job(shipment.job).manifest
        self._documents.give_delivery_code(shipment.job)
        return self._open(
            shipment.shipper,
            "platform",
            self._platform,
            "book",
            [address(shipment.id), digest(manifest), some(None)],
            amount=price,
        )

    def confirm(self, shipment_id: str) -> ToSign:
        """Commit the forwarder, paying the bond the fee comes from."""
        shipment, escrow = self._booked(shipment_id)
        price = _agreed_price(shipment)
        forwarder = shipment.forwarder or ""
        terms = self._fee_terms(shipment, forwarder)
        return self._open(
            forwarder,
            "shipment-escrow",
            escrow,
            "confirm",
            [],
            amount=terms.bond(price),
            platform_fee=terms.fee(price),
        )

    def scan_in(self, shipment_id: str, body: NewCheckpoint) -> ToSign:
        """Record the goods arriving at a place, which pays its stage if it is next."""
        shipment, escrow = self._booked(shipment_id)
        self._check_packages(shipment, body)
        evidence = self._store_evidence(shipment, body)
        kind = Literal("ScanIn")
        return self._open(
            body.signer,
            "shipment-escrow",
            escrow,
            "add_checkpoint",
            [body.location, kind, digest(evidence)],
        )

    def deliver(self, shipment_id: str, body: NewDelivery) -> ToSign:
        """Record the delivery. It pays at once only with the code and every package."""
        shipment, escrow = self._booked(shipment_id)
        everything = self._check_packages(shipment, body)
        if body.code is not None:
            # Before then the contract refuses any delivery, so no try is used up.
            if shipment.status not in {"Funded", "InTransit"}:
                raise ApiError("BAD_STATE", 409)
            # A typing mistake shouldn't use up a try. It doesn't stop a stranger, who
            # can name an attestor until there is sign-in (#81).
            if shipment.agreed is None or body.signer not in shipment.agreed.attestors:
                raise ApiError("UNAUTHORIZED", 409)
            self._documents.check_delivery_code(shipment.job, body.code)
        evidence = self._store_evidence(shipment, body)
        return self._open(
            body.signer,
            "shipment-escrow",
            escrow,
            "confirm_delivery",
            [digest(evidence), everything and body.code is not None],
        )

    def goods(self, shipment_id: str) -> Goods:
        """Return what is off-chain, with the delivery code once booked."""
        shipment = self._shipments.find(shipment_id)
        booked = shipment.escrow is not None
        code = self._documents.job(shipment.job).delivery_code if booked else None
        return Goods(**self._manifest(shipment).model_dump(), delivery_code=code)

    def _open(
        self,
        signer: str,
        contract_name: str,
        contract: str,
        function: str,
        args: list[object],
        *,
        amount: int = 0,
        platform_fee: PlatformFee | None = None,
    ) -> ToSign:
        request = self._relay.open(
            signer,
            function,
            lambda: self._tx_builder.build_call(
                contract=contract,
                contract_name=contract_name,
                function=function,
                args=[sophia(arg) for arg in args],
                caller=signer,
                amount=amount,
            ),
        )
        return ToSign(
            id=request.id,
            action=function,
            signer=signer,
            link=self._relay.wallet_url(request),
            amount=amount,
            network_fee=request.unsigned.fee_estimate or 0,
            expires_at=request.unsigned.ttl,
            platform_fee=platform_fee,
        )

    def _job_hash(self, manifest: str) -> str:
        """Hash the goods as the escrow will when it checks them at booking."""
        return self._tx_builder.hash(
            [
                HashPart(
                    contract_name="platform",
                    function="book",
                    argument=argument,
                    value=value,
                )
                for argument, value in (
                    ("manifest", digest(manifest)),
                    ("consignee", some(None)),
                )
            ]
        )

    def _fee_terms(self, shipment: Shipment, caller: str) -> FeeTerms:
        """Read the terms this quote's fee was fixed at."""
        found = self._read(shipment.id, "quote-request", "fees", [], caller)
        return FeeTerms.model_validate(found)

    def _read(
        self, contract: str, name: str, view: str, args: list[object], caller: str
    ) -> object:
        """Read from a contract: a call to a view, built but never signed."""
        read = self._tx_builder.build_call(
            contract=contract,
            contract_name=name,
            function=view,
            args=[sophia(arg) for arg in args],
            caller=caller,
        )
        check_worth_signing(read)
        return read.returned

    def _check_bookable(self, shipment: Shipment, forwarder: str, terms: Terms) -> None:
        """Refuse terms the escrow would refuse at booking (``init_booking``).

        The quote contract doesn't check them, and once accepted they can't be changed.
        """
        reading, _ = self._shipments.latest()
        shares = [stage.pct for stage in terms.schedule]
        places = {stage.location for stage in terms.schedule}
        leaving = terms.replace[0] if terms.replace else None
        if sum(shares) > 100 or min(shares, default=1) < 1 or len(places) < len(shares):
            raise ApiError("BAD_SCHEDULE", 409)
        if terms.deadline <= reading.height:
            raise ApiError("BAD_DEADLINE", 409)
        if forwarder in terms.attestors:
            raise ApiError("CONFLICTED_ATTESTOR", 409)
        if forwarder in shipment.dispute.panel and forwarder != leaving:
            raise ApiError("CONFLICTED_ARBITER", 409)
        if len(terms.attestors) > self._setting("max_attestors", forwarder):
            raise ApiError("BAD_ATTESTORS", 409)
        highest = self._setting("max_price", forwarder)
        if terms.price > highest > 0:  # 0 means no limit
            raise ApiError("OVER_LIMIT", 409)

    def _setting(self, name: str, caller: str) -> int:
        found = self._read(self._platform, "platform", "setting", [name], caller)
        return TypeAdapter(int).validate_python(found)

    def _booked(self, shipment_id: str) -> tuple[Shipment, str]:
        shipment = self._shipments.find(shipment_id)
        if shipment.escrow is None:
            raise ApiError("BAD_STATE", 409)
        return shipment, shipment.escrow

    def _check_packages(self, shipment: Shipment, evidence: Evidence) -> bool:
        """Refuse a label that isn't this shipment's; return whether all are here."""
        expected = {package.id for package in self._manifest(shipment).packages}
        scanned = set(evidence.packages)
        if not scanned <= expected:
            raise ApiError("UNKNOWN_PACKAGE", 400)
        return scanned == expected

    def _manifest(self, shipment: Shipment) -> Manifest:
        document = self._documents.get(self._documents.job(shipment.job).manifest)
        return Manifest.model_validate(document)

    def _store_evidence(self, shipment: Shipment, evidence: Evidence) -> str:
        bundle = evidence.model_dump()
        if isinstance(evidence, NewDelivery):  # never the code itself
            bundle["code"] = "not given" if evidence.code is None else "matched"
        return self._documents.put({"shipment": shipment.id, **bundle})


def _agreed_price(shipment: Shipment) -> int:
    if shipment.agreed is None:
        raise ApiError("NOT_AGREED", 409)
    return shipment.agreed.price
