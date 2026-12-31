"""What callers send to the booking steps, and what they get back."""

from typing import Annotated

from pydantic import AfterValidator, ConfigDict, Field, JsonValue

from gajufreight_api.api_docs import Documented
from gajufreight_api.shipments import CargoLine, Consignment, Dispute, Puck
from gajufreight_api.sophia import HASH, TEXT, is_account


def _account(value: str) -> str:
    if not is_account(value):
        raise ValueError("not an account address")
    return value


Address = Annotated[str, AfterValidator(_account)]
Hash = Annotated[str, Field(pattern=HASH)]
Label = Annotated[str, Field(pattern=TEXT)]
Height = Annotated[int, Field(gt=0, lt=2**53)]
Count = Annotated[int, Field(gt=0, lt=10**9)]
# Text, because JavaScript would round a number this large.
PuckText = Annotated[str, Field(pattern=r"^[1-9][0-9]{0,29}$")]


# Test accounts, for the examples at /docs.
SHIPPER = "ak_c5v6XFnf7useDs5TRTtpoJjdQPGoDuitMAE9RyPHA75scCoK"
FORWARDER = "ak_jP77nvvVHSygH6wZUAsx5KfTBtqfwXJxi2StyngRhW8Zi6J2t"
PORT = "ak_Q51URDz2GGqfbHaoRhuEycRQxFjkiXuTRxqKWwy2aMDJs1Vi8"
ARBITERS: list[JsonValue] = [
    "ak_2LiU64nBQ41aUKdnRMKgCFgYKxouKwptyuP6Pnrp2vyfZjjzbq",
    "ak_2Gy254HSp588dQ9o3PT3J3DaUgBpQqBCg4KKB7joeeV9B7AxTi",
    "ak_2DGQEZ99jkDXYMCfJuBkgymofMztLaqcRWPmyWCyhjR1rRm6Q6",
]


def _example(**fields: JsonValue) -> ConfigDict:
    """Show a whole body that Swagger's "Try it out" starts from."""
    return ConfigDict(json_schema_extra={"examples": [fields]})


class Body(Documented):
    """A request body: anything it doesn't name is refused."""

    model_config = ConfigDict(extra="forbid")


class NewLine(Body, CargoLine):
    """Identical units, in millimetres and grams."""

    count: Annotated[int, Field(gt=0, le=1000)]
    """How many units."""
    length_mm: Count
    """Length of one unit, in millimetres."""
    width_mm: Count
    """Width of one unit, in millimetres."""
    height_mm: Count
    """Height of one unit, in millimetres."""
    weight_g: Count
    """Weight of one unit, in grams."""


class NewConsignment(Body, Consignment):
    """What forwarders price. All of it is public."""

    units: list[NewLine] = Field(min_length=1, max_length=20)  # type: ignore[assignment]
    """Goods, one line for each kind of unit."""
    origin: Label
    """Where it leaves from, as a UN/LOCODE."""
    destination: Label
    """Where it goes, as a UN/LOCODE."""
    incoterm: Label
    """Agreed Incoterm, such as `FCA`."""
    deliver_by: Height | None = None
    """Latest delivery deadline an offer may have, as a key-block height."""


class NewDispute(Body, Dispute):
    """Who settles a dispute, and how."""

    panel: list[Address] = Field(min_length=1, max_length=20)
    """Verified arbiters' accounts."""
    quorum: Count
    """How many arbiters must vote the same way."""
    window: Count
    """Key blocks the arbiters have to decide."""
    fallback: Annotated[int, Field(ge=0, le=100)]
    """Percentage paid to the forwarder if they don't decide."""
    challenge: Count
    """Key blocks in which a delivery can be challenged."""


class NewGoods(Body):
    """What only the parties see: what is in each package, and where it goes."""

    packages: list[Annotated[str, Field(min_length=1, max_length=200)]] = Field(
        min_length=1, max_length=1000
    )
    """What is in each package, one for each unit in the consignment."""
    deliver_to: str = Field(min_length=1, max_length=500)
    """Delivery name and address."""


class NewRequest(Body):
    """A shipper's request for quotes."""

    model_config = _example(
        signer=SHIPPER,
        invited=[FORWARDER],
        consignment={
            "units": [
                {
                    "count": 2,
                    "length_mm": 1200,
                    "width_mm": 800,
                    "height_mm": 1500,
                    "weight_g": 450_000,
                }
            ],
            "origin": "CNYTN",
            "destination": "NLTLB",
            "incoterm": "FCA",
        },
        dispute={
            "panel": ARBITERS,
            "quorum": 2,
            "window": 1440,
            "fallback": 50,
            "challenge": 480,
        },
        goods={
            "packages": ["Table lamps", "Kitchenware"],
            "deliver_to": "Lindqvist DC, Tilburg",
        },
    )

    signer: Address
    """Shipper's account."""
    invited: list[Address] = Field(min_length=1, max_length=20)
    """Forwarders asked for a price."""
    consignment: NewConsignment
    """What forwarders price. Public."""
    dispute: NewDispute
    """Who settles a dispute, and how. Public."""
    goods: NewGoods
    """Kept off-chain. Only a hash is public."""


class Stage(Body):
    """Part of the price, paid when the goods are scanned in at this place."""

    location: Label
    """Place whose scan-in pays this stage."""
    pct: Annotated[int, Field(ge=1, le=100)]
    """Share of the price, in percent."""


class NewQuote(Body):
    """A forwarder's offer. What the stages leave is paid on delivery."""

    model_config = _example(
        signer=FORWARDER,
        price="3000000000000000000",
        schedule=[{"location": "CNYTN", "pct": 20}, {"location": "NLRTM", "pct": 30}],
        deadline=600_000,
        attestors=[PORT],
        valid_until=590_000,
    )

    signer: Address
    """Forwarder's account."""
    price: PuckText
    """Whole price, in puck, as text."""
    schedule: list[Stage] = Field(max_length=100)
    """Stages paid on the way, in order, 100% at most."""
    deadline: Height
    """Key-block height after which the shipper can claim a refund."""
    attestors: list[Address] = Field(min_length=1, max_length=20)
    """Accounts that may record scans and the delivery. Never the forwarder."""
    valid_until: Height
    """Last key-block height at which it can be accepted."""


class Acceptance(Body):
    """The offer the shipper saw: the contract refuses it if it has changed since."""

    model_config = _example(forwarder=FORWARDER, terms_hash="#" + "0" * 64)

    forwarder: Address
    """Forwarder whose offer is accepted."""
    terms_hash: Hash
    """Offer's `terms_hash`, as the shipper saw it."""


class Evidence(Body):
    """What was found at a scan."""

    signer: Address
    """Account recording it: an agreed attestor. The forwarder can also scan in,
    but that pays nothing."""
    packages: list[Label] = Field(min_length=1, max_length=1000)
    """Labels scanned, such as `P1`."""
    note: str = Field(default="", max_length=500)
    """Anything worth recording. Kept off-chain."""


class NewCheckpoint(Evidence):
    """A scan-in at a place on the way."""

    model_config = _example(
        signer=PORT, location="CNYTN", packages=["P1", "P2"], note=""
    )

    location: Label
    """Where it was scanned."""


class NewDelivery(Evidence):
    """A delivery; without the customer's code the last payment waits."""

    model_config = _example(signer=PORT, packages=["P1", "P2"], note="", code="123456")

    code: Annotated[str, Field(pattern=r"^[0-9]{6}$")] | None = None
    """Customer's six digits. Without them, the last payment waits."""


class PlatformFee(Documented):
    """GajuFreight's fee for one shipment, and the terms it comes from."""

    amount: Puck
    """Fee, in puck."""
    rate_bps: int
    """Rate, in hundredths of a percent."""
    minimum: Puck
    """Lowest fee, in puck. It never takes the fee above 10% of the price."""


class ToSign(Documented):
    """A transaction waiting for a wallet, and what signing it costs."""

    id: str
    """Follow it at `/signing-requests/{id}`."""
    action: str
    """Contract function being signed."""
    signer: str
    """Account that must sign."""
    link: str
    """Opens the wallet. A secret: whoever has it can answer the request."""
    amount: Puck
    """Puck sent with the call."""
    network_fee: Puck
    """Estimated network fee, in puck."""
    expires_at: int
    """Key-block height after which it can't be mined."""
    platform_fee: PlatformFee | None = None
    """GajuFreight's fee, on the forwarder's own steps."""
