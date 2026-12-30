"""What callers send to the booking steps, and what they get back."""

from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

from gajufreight_api.shipments import CargoLine, Consignment, Dispute, Puck
from gajufreight_api.sophia import HASH, TEXT, is_account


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
    attestors: list[Address] = Field(min_length=1, max_length=10)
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
