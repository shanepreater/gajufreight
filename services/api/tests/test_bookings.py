"""Each booking step: what it asks the wallet to sign, and what it refuses."""

import hashlib
import json
from collections.abc import Iterator
from copy import deepcopy
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from gajufreight_api import booking_routes
from gajufreight_api.bookings import Bookings, FeeTerms
from gajufreight_api.chain_reader import ChainEvent, Reading
from gajufreight_api.documents import Documents
from gajufreight_api.main import create_app
from gajufreight_api.relay import Relay
from gajufreight_api.shipment_routes import ShipmentStore
from gajufreight_api.shipments import Milestone

from . import test_shipments as chain
from .conftest import FakeTxBuilder

GAJU = 10**18


def account(letter: str) -> str:
    """Make a valid address: 32 bytes and a checksum, in base 58."""
    key = letter.encode() * 32
    checksum = hashlib.sha256(hashlib.sha256(key).digest()).digest()[:4]
    number, text = int.from_bytes(key + checksum), ""
    while number:
        number, digit = divmod(number, 58)
        text = (
            "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"[digit] + text
        )
    return f"ak_{text}"


SHIPPER, FORWARDER, PORT, DRIVER = map(account, "SFPD")
ARBITERS = [account(letter) for letter in "ABC"]
QUOTE, ESCROW, PLATFORM = "ct_" + "Q" * 40, "ct_" + "E" * 40, "ct_" + "G" * 40
REQUEST = {
    "signer": SHIPPER,
    "invited": [FORWARDER],
    "consignment": {
        "units": [
            {
                "count": 3,
                "length_mm": 1200,
                "width_mm": 800,
                "height_mm": 1500,
                "weight_g": 450_000,
            }
        ],
        "origin": "CNYTN",
        "destination": "NLTLB",
        "incoterm": "FCA",
        "deliver_by": 900,
    },
    "dispute": {
        "panel": ARBITERS,
        "quorum": 2,
        "window": 1440,
        "fallback": 50,
        "challenge": 480,
    },
    "goods": {
        "packages": ["Table lamps", "Kitchenware", "Textiles"],
        "deliver_to": "Lindqvist DC, Tilburg",
    },
}
OFFER = {
    "signer": FORWARDER,
    "price": str(3 * GAJU),
    "schedule": [{"location": "CNYTN", "pct": 20}, {"location": "NLRTM", "pct": 30}],
    "deadline": 1000,
    "attestors": [PORT, DRIVER],
    "valid_until": 800,
}
ALL = ["P1", "P2", "P3"]


class World:
    """The API with a pretend chain: ``go_to`` puts a shipment at a stage."""

    def __init__(self, client: TestClient, tx: FakeTxBuilder, folder: Path) -> None:
        self.client = client
        self.tx = tx
        self.folder = folder
        self.job = ""

    def post(self, path: str, body: object = None) -> tuple[int, dict[str, object]]:
        response = self.client.post(f"/shipments{path}", json=body)
        if response.status_code == 200:
            assert response.headers["cache-control"] == "no-store"
        return response.status_code, response.json()

    def last_args(self) -> list[str]:
        """Return the arguments of the last call put to the chain."""
        args = self.tx.calls[-1]["args"]
        assert isinstance(args, list)
        return args

    def code(self) -> str | None:
        """Look up the delivery code, whether or not the API shows it yet."""
        return Documents(self.folder).job(self.job).delivery_code

    def refused(self, path: str, body: object = None) -> tuple[int, object]:
        status, answer = self.post(path, body)
        return status, answer["code"]

    def go_to(self, stage: str, height: int = 9) -> None:
        """Publish the events of a shipment, first requested through the API."""
        if not self.job:
            assert self.post("", REQUEST)[0] == 200
            self.job = self.last_args()[1]
        names = {
            "ak_q": QUOTE.replace("ct_", "ak_"),
            "ak_e": ESCROW.replace("ct_", "ak_"),
            "ct_q": QUOTE,
            "ct_e": ESCROW,
            "ct_p": PLATFORM,
            "ak_shipper": SHIPPER,
            "ak_forwarder": FORWARDER,
            "ak_port": PORT,
            "ak_a": ARBITERS[0],
            "#00": self.job,
        }
        events = {
            "requested": chain.AGREED[:1],
            "quoted": chain.AGREED[:2],
            "agreed": chain.AGREED,
            "booked": chain.BOOKED,
            "confirmed": chain.CONFIRMED,
        }[stage]
        real = [renamed(event, names) for event in events]
        store: ShipmentStore = self.client.app.state.shipments  # type: ignore[attr-defined]
        store.publish(Reading(real, len(real), height, height))
        self.tx.calls.clear()

    def stored(self, on_chain: object) -> dict[str, object]:
        """Read back the document behind a hash sent to a contract."""
        file = self.folder / f"{str(on_chain).removeprefix('#')}.json"
        document: dict[str, object] = json.loads(file.read_text())
        return document


def renamed(event: ChainEvent, names: dict[str, str]) -> ChainEvent:
    """Give the short names other tests use the form of real addresses."""

    def swap(value: object) -> object:
        if isinstance(value, str):
            return names.get(value, value)
        if isinstance(value, list):
            return [swap(item) for item in value]
        if isinstance(value, dict):
            return {key: swap(item) for key, item in value.items()}
        return value

    call = event.call and event.call.model_copy(update={"args": swap(event.call.args)})
    fields = [swap(field) for field in event.fields]
    contract = names[event.contract]
    return ChainEvent(
        **{**vars(event), "contract": contract, "fields": fields, "call": call}
    )


@pytest.fixture
def world(relay: Relay, tx_builder: FakeTxBuilder, tmp_path: Path) -> Iterator[World]:
    app = create_app()
    app.include_router(booking_routes.router)
    app.state.shipments = store = ShipmentStore()
    documents = Documents(tmp_path)
    app.state.bookings = Bookings(relay, tx_builder, store, documents, PLATFORM)
    store.publish(Reading([], 0, 9, 9))
    tx_builder.fee_terms = {
        "fee_bps": 100,
        "min_fee": GAJU,
        "bond_bps": 0,
        "confirm_window": 480,
    }
    with TestClient(app, headers={"content-type": "application/json"}) as client:
        yield World(client, tx_builder, tmp_path)


def test_a_request_is_sent_to_the_platform_with_the_goods_kept_back(
    world: World,
) -> None:
    status, to_sign = world.post("", REQUEST)
    assert status == 200
    [call] = world.tx.calls
    invited, job, consignment, dispute, parent = world.last_args()
    assert call == {
        "args": world.last_args(),
        "contract": PLATFORM,
        "contract_name": "platform",
        "function": "new_quote",
        "caller": SHIPPER,
        "amount": 0,
    }
    assert (invited, parent) == (f"[{FORWARDER}]", "None")
    assert consignment == (
        "{units = [{count = 3, length_mm = 1200, width_mm = 800, height_mm = 1500, "
        'weight_g = 450000}], origin = "CNYTN", destination = "NLTLB", '
        'incoterm = "FCA", deliver_by = Some(900)}'
    )
    assert dispute == (
        f"{{panel = [{', '.join(ARBITERS)}], quorum = 2, window = 1440, "
        "fallback = 50, challenge = 480}"
    )
    [manifest, consignee] = world.tx.hashed[-1]
    assert (manifest.argument, consignee.argument) == ("manifest", "consignee")
    assert consignee.value == "None"
    goods = world.stored(manifest.value)
    assert goods["deliver_to"] == "Lindqvist DC, Tilburg"
    assert goods["packages"] == [
        {"id": "P1", "contents": "Table lamps"},
        {"id": "P2", "contents": "Kitchenware"},
        {"id": "P3", "contents": "Textiles"},
    ]
    assert job == world.tx.hash(world.tx.hashed[-1])

    link = str(to_sign.pop("link"))
    assert link.startswith("grid://localhost:8000/1/d/grids/")
    assert to_sign.pop("id")
    assert to_sign == {
        "action": "new_quote",
        "signer": SHIPPER,
        "amount": "0",
        "network_fee": "1",
        "expires_at": 120,
        "platform_fee": None,
    }


@pytest.mark.parametrize(
    ("path", "value"),
    [
        ("signer", 'ak_x", "'),
        ("signer", SHIPPER[:-1] + ("2" if SHIPPER[-1] == "1" else "1")),
        ("signer", SHIPPER.replace("ak_", "ct_")),
        ("invited", []),
        ("invited", [FORWARDER] * 21),
        ("consignment.units", []),
        ("consignment.units.0.count", 0),
        ("consignment.units.0.weight_g", 1.5),
        ("consignment.origin", 'CNYTN", destination = "'),
        ("consignment.deliver_by", 0),
        ("dispute.panel", ["ct_"]),
        ("dispute.fallback", -1),
        ("dispute.fallback", 101),
        ("goods.deliver_to", ""),
        ("surprise", 1),
        ("consignment.surprise", 1),
    ],
)
def test_a_malformed_request_names_the_field(
    world: World, path: str, value: object
) -> None:
    body: dict[str, object] = dict(deepcopy(REQUEST))
    target = body
    *parents, last = path.split(".")
    for name in parents:
        target = target[int(name) if name.isdigit() else name]  # type: ignore[index, assignment]
    target[last] = value
    status, answer = world.post("", body)
    assert (status, answer["code"]) == (422, "BAD_REQUEST")
    assert isinstance(answer["fields"], list)
    [field] = answer["fields"]
    assert field.startswith(path)
    assert world.tx.calls == []


def test_every_package_must_be_described(world: World) -> None:
    body = deepcopy(REQUEST)
    body["goods"]["packages"] = ["Table lamps"]  # type: ignore[index]
    assert world.refused("", body) == (400, "WRONG_PACKAGE_COUNT")


@pytest.mark.parametrize("path", ["", f"/{QUOTE}/book", f"/{QUOTE}/confirm"])
@pytest.mark.parametrize("sent_as", ["text/plain", ""])
def test_a_web_page_cannot_post_without_asking(
    world: World, path: str, sent_as: str
) -> None:
    # Browsers send these across sites with no permission check. The last two steps
    # have no body, so nothing else would notice.
    world.go_to("booked")
    response = world.client.post(
        f"/shipments{path}",
        content=json.dumps(REQUEST),
        headers={"content-type": sent_as},
    )
    assert (response.status_code, response.json()) == (415, {"code": "JSON_ONLY"})
    assert world.tx.calls == []


@pytest.mark.parametrize(
    ("change", "code"),
    [
        ({"schedule": [("CNYTN", 60), ("NLRTM", 41)]}, "BAD_SCHEDULE"),
        ({"schedule": [("CNYTN", 20), ("CNYTN", 30)]}, "BAD_SCHEDULE"),
        ({"deadline": 9}, "BAD_DEADLINE"),
        ({"attestors": [PORT, FORWARDER]}, "CONFLICTED_ATTESTOR"),
        ({"signer": ARBITERS[0]}, "CONFLICTED_ARBITER"),
    ],
)
def test_an_offer_that_could_never_be_booked_is_refused(
    world: World, change: dict[str, object], code: str
) -> None:
    # The quote contract takes these; the escrow would refuse them after acceptance.
    world.go_to("requested")
    assert world.refused(f"/{QUOTE}/quote", offer(change)) == (409, code)
    assert world.tx.calls == []


@pytest.mark.parametrize(
    ("setting", "limit", "code"),
    [("max_price", 3 * GAJU - 1, "OVER_LIMIT"), ("max_attestors", 1, "BAD_ATTESTORS")],
)
def test_an_offer_keeps_to_the_platforms_limits(
    world: World, setting: str, limit: int, code: str
) -> None:
    world.go_to("requested")
    world.tx.settings[f'"{setting}"'] = limit
    assert world.refused(f"/{QUOTE}/quote", OFFER) == (409, code)
    world.tx.settings[f'"{setting}"'] = limit + 1
    assert world.post(f"/{QUOTE}/quote", OFFER)[0] == 200


@pytest.mark.parametrize(
    ("height", "expected"), [(8, (200, None)), (9, (409, "BAD_DEADLINE"))]
)
def test_an_offer_is_checked_again_when_accepted(
    world: World, height: int, expected: tuple[int, str | None]
) -> None:
    # Time has passed, and an offer needn't have been made through this API.
    world.go_to("quoted", height=height)
    body = {"forwarder": FORWARDER, "terms_hash": "#" + "a" * 64}
    status, answer = world.post(f"/{QUOTE}/accept", body)
    assert (status, answer.get("code")) == expected


@pytest.mark.parametrize(
    "change",
    [
        {"schedule": []},
        {"schedule": [("CNYTN", 60), ("NLRTM", 40)]},
        {"deadline": 10},
        {"attestors": [account(letter) for letter in "GHIJKLMNOP"]},
    ],
)
def test_offers_at_the_limits_are_taken(
    world: World, change: dict[str, object]
) -> None:
    world.go_to("requested")
    assert world.post(f"/{QUOTE}/quote", offer(change))[0] == 200


@pytest.mark.parametrize(
    ("change", "panel", "expected"),
    [
        ({}, ARBITERS, (200, None)),
        (
            {"schedule": [Milestone(location="CNYTN", pct=10)] * 2},
            ARBITERS,
            (409, "BAD_SCHEDULE"),
        ),
        ({"attestors": [FORWARDER]}, ARBITERS, (409, "CONFLICTED_ATTESTOR")),
        ({}, [FORWARDER], (409, "CONFLICTED_ARBITER")),
        # A forwarder on the panel may offer to be swapped out of it.
        ({"replace": (FORWARDER, ARBITERS[1])}, [FORWARDER], (200, None)),
    ],
)
def test_an_offer_made_elsewhere_is_checked_before_it_is_accepted(
    world: World,
    change: dict[str, object],
    panel: list[str],
    expected: tuple[int, str | None],
) -> None:
    world.go_to("quoted", height=8)
    store: ShipmentStore = world.client.app.state.shipments  # type: ignore[attr-defined]
    shipment = store.find(QUOTE)
    shipment.dispute.panel = panel
    [made] = [offer for offer in shipment.offers if offer.forwarder == FORWARDER]
    assert made.terms is not None
    made.terms = made.terms.model_copy(update=change)
    body = {"forwarder": FORWARDER, "terms_hash": "#" + "a" * 64}
    status, answer = world.post(f"/{QUOTE}/accept", body)
    assert (status, answer.get("code")) == expected


def test_an_offer_that_cannot_be_read_is_not_accepted(world: World) -> None:
    world.go_to("quoted", height=8)
    store: ShipmentStore = world.client.app.state.shipments  # type: ignore[attr-defined]
    for made in store.find(QUOTE).offers:
        made.terms = None
    body = {"forwarder": FORWARDER, "terms_hash": "#" + "a" * 64}
    status, answer = world.post(f"/{QUOTE}/accept", body)
    assert (status, answer["code"]) == (409, "NO_OFFER")


def test_fees_are_read_as_whoever_will_pay_them(world: World) -> None:
    # A read needs a wallet that could pay for it: the shipper's may be nearly empty
    # once its price is locked, and that mustn't stop the forwarder confirming.
    world.go_to("booked")
    assert world.client.get(f"/shipments/{QUOTE}/fees").status_code == 200
    assert world.tx.reads[-1]["caller"] == FORWARDER


def offer(change: dict[str, object]) -> dict[str, object]:
    body = {**OFFER, **change}
    if "schedule" in change:
        stages = change["schedule"]
        assert isinstance(stages, list)
        body["schedule"] = [{"location": at, "pct": pct} for at, pct in stages]
    return body


def test_an_offer_carries_its_terms_and_the_fee_it_will_cost(world: World) -> None:
    world.go_to("requested")
    status, to_sign = world.post(f"/{QUOTE}/quote", OFFER)
    assert status == 200
    [call] = world.tx.calls
    fees = world.tx.reads[-1]
    assert (fees["function"], fees["contract"]) == ("fees", QUOTE)
    assert (call["function"], call["contract"]) == ("quote", QUOTE)
    assert call["args"] == [
        '{price = 3000000000000000000, schedule = [("CNYTN", 20), ("NLRTM", 30)], '
        f"deadline = 1000, attestors = [{PORT}, {DRIVER}], replace = None}}",
        "800",
    ]
    assert to_sign["platform_fee"] == {
        "amount": str(3 * GAJU // 10),
        "rate_bps": 100,
        "minimum": str(GAJU),
    }


@pytest.mark.parametrize("price", ["0", "-1", "1.5", "1e18", "", 5, "9" * 31])
def test_a_price_is_a_whole_number_of_puck_as_text(world: World, price: object) -> None:
    world.go_to("requested")
    status, answer = world.post(f"/{QUOTE}/quote", {**OFFER, "price": price})
    assert (status, answer["fields"]) == (422, ["price"])


def test_accepting_names_the_exact_terms(world: World) -> None:
    world.go_to("quoted", height=8)
    body = {"forwarder": FORWARDER, "terms_hash": "#" + "a" * 64}
    status, to_sign = world.post(f"/{QUOTE}/accept", body)
    assert (status, to_sign["signer"]) == (200, SHIPPER)
    assert world.tx.calls[0]["args"] == [FORWARDER, "#" + "a" * 64]


def test_booking_sends_exactly_the_agreed_price(world: World) -> None:
    world.go_to("agreed")
    assert goods(world)["delivery_code"] is None
    status, to_sign = world.post(f"/{QUOTE}/book")
    assert (status, to_sign["signer"]) == (200, SHIPPER)
    [call] = world.tx.calls
    assert (call["function"], call["amount"]) == ("book", chain.PRICE)
    quote, manifest, consignee = world.last_args()
    assert (quote, consignee) == (QUOTE, "None")
    assert world.stored(manifest)["deliver_to"] == "Lindqvist DC, Tilburg"
    # Not shown until the booking is on the chain, and the same however often we ask.
    assert goods(world)["delivery_code"] is None
    code = world.code()
    world.post(f"/{QUOTE}/book")
    world.go_to("booked")
    assert goods(world)["delivery_code"] == code


def goods(world: World) -> dict[str, object]:
    response = world.client.get(f"/shipments/{QUOTE}/goods")
    assert response.headers["cache-control"] == "no-store"
    found: dict[str, object] = response.json()
    return found


def test_steps_wait_for_the_one_before(world: World) -> None:
    world.go_to("requested")
    evidence = {"signer": PORT, "packages": ALL}
    assert world.refused(f"/{QUOTE}/book") == (409, "NOT_AGREED")
    assert world.refused(f"/{QUOTE}/confirm") == (409, "BAD_STATE")
    scan = {**evidence, "location": "CNYTN"}
    assert world.refused(f"/{QUOTE}/scan-in", scan) == (409, "BAD_STATE")
    assert world.refused(f"/{QUOTE}/deliver", evidence) == (409, "BAD_STATE")
    assert world.refused(f"/{ESCROW}/book") == (404, "UNKNOWN_SHIPMENT")
    assert world.tx.calls == []


def test_the_forwarder_confirms_with_the_bond(world: World) -> None:
    world.go_to("booked")
    world.tx.fee_terms |= {"min_fee": 20, "bond_bps": 500}
    status, to_sign = world.post(f"/{QUOTE}/confirm")
    assert (status, to_sign["signer"], to_sign["amount"]) == (200, FORWARDER, "50")
    assert to_sign["platform_fee"] == {"amount": "20", "rate_bps": 100, "minimum": "20"}
    assert world.tx.calls[-1]["amount"] == 50
    assert world.tx.calls[-1]["contract"] == ESCROW


@pytest.mark.parametrize(
    ("price", "fee"),
    [
        (0, 0),
        (9, 0),  # the 10% limit rounds down to nothing
        (10, 1),
        (10 * GAJU - 1, GAJU - 1),  # just under where the minimum fits the limit
        (10 * GAJU, GAJU),
        (100 * GAJU, GAJU),
        (100 * GAJU + 100, GAJU + 1),  # past here 1% is more than the minimum
        (3000 * GAJU, 30 * GAJU),
    ],
)
def test_the_fee_is_worked_out_as_the_contract_does(price: int, fee: int) -> None:
    terms = FeeTerms(fee_bps=100, min_fee=GAJU, bond_bps=0, confirm_window=480)
    assert (terms.fee(price).amount, terms.bond(price)) == (fee, fee)


def test_the_fees_terms_can_be_read_before_a_price_is_offered(world: World) -> None:
    world.go_to("requested")
    response = world.client.get(f"/shipments/{QUOTE}/fees")
    assert (response.status_code, response.json()) == (
        200,
        {
            "fee_bps": 100,
            "min_fee": str(GAJU),
            "cap_bps": 1000,
            "bond_bps": 0,
            "confirm_window": 480,
        },
    )
    assert world.tx.reads[-1]["contract"] == QUOTE
    assert world.tx.calls == []  # nothing to sign
    missing = world.client.get(f"/shipments/{ESCROW}/fees")
    assert (missing.status_code, missing.json()["code"]) == (404, "UNKNOWN_SHIPMENT")


def test_a_scan_in_puts_only_the_evidence_hash_on_the_chain(world: World) -> None:
    world.go_to("booked")
    body = {"signer": PORT, "location": "NLRTM", "packages": ["P1"], "note": "Dented"}
    assert world.post(f"/{QUOTE}/scan-in", body)[0] == 200
    [call] = world.tx.calls
    assert (call["function"], call["caller"]) == ("add_checkpoint", PORT)
    location, kind, evidence = world.last_args()
    assert (location, kind) == ('"NLRTM"', "ScanIn")
    bundle = world.stored(evidence)
    assert bundle.pop("salt")
    assert bundle == {**body, "shipment": QUOTE}


def test_someone_elses_package_is_refused(world: World) -> None:
    world.go_to("booked")
    body = {"signer": PORT, "location": "NLRTM", "packages": ["P1", "P4"]}
    assert world.refused(f"/{QUOTE}/scan-in", body) == (400, "UNKNOWN_PACKAGE")


@pytest.mark.parametrize(
    ("packages", "with_code", "pays_now"),
    [(ALL, True, "true"), (ALL, False, "false"), (ALL[:2], True, "false")],
)
def test_a_delivery_pays_at_once_only_with_the_code_and_everything(
    world: World, packages: list[str], with_code: bool, pays_now: str
) -> None:
    world.go_to("agreed")
    world.post(f"/{QUOTE}/book")
    code = world.code()
    world.go_to("confirmed")
    body = {"signer": PORT, "packages": packages, "code": code if with_code else None}
    assert world.post(f"/{QUOTE}/deliver", body)[0] == 200
    evidence, code_checked = world.last_args()
    assert code_checked == pays_now
    bundle = world.stored(evidence)
    assert bundle["code"] == ("matched" if with_code else "not given")
    del bundle["salt"]  # random, so it could hold the same digits
    assert str(code) not in json.dumps(bundle)


def test_a_wrong_code_counts_only_once_delivery_is_possible(world: World) -> None:
    world.go_to("booked")  # but the forwarder hasn't confirmed
    body = {"signer": PORT, "packages": ALL, "code": "000000"}
    for _ in range(6):
        assert world.refused(f"/{QUOTE}/deliver", body) == (409, "BAD_STATE")
    world.go_to("confirmed")
    assert world.refused(f"/{QUOTE}/deliver", body) == (400, "WRONG_DELIVERY_CODE")


def test_only_an_attestors_address_can_try_the_code(world: World) -> None:
    world.go_to("confirmed")
    body = {"signer": SHIPPER, "packages": ALL, "code": "000000"}
    for _ in range(6):
        assert world.refused(f"/{QUOTE}/deliver", body) == (409, "UNAUTHORIZED")
    body["signer"] = PORT
    assert world.refused(f"/{QUOTE}/deliver", body) == (400, "WRONG_DELIVERY_CODE")


@pytest.mark.parametrize(
    ("refusal", "status", "code"),
    [
        ("NOT_YOUR_TURN", 409, "NOT_YOUR_TURN"),
        ("insufficient_funds", 409, "INSUFFICIENT_FUNDS"),
        ("account_not_found", 409, "INSUFFICIENT_FUNDS"),
        ("Out of gas", 409, "CALL_REFUSED"),
    ],
)
def test_a_call_the_chain_would_refuse_never_reaches_a_wallet(
    world: World, relay: Relay, refusal: str, status: int, code: str
) -> None:
    world.tx.refusal = refusal
    assert world.refused("", REQUEST) == (status, code)
    assert relay._requests == {}


def test_a_call_that_could_not_be_tried_is_not_offered(
    world: World, relay: Relay
) -> None:
    world.tx.untried = True
    assert world.refused("", REQUEST) == (503, "CHAIN_UNAVAILABLE")
    assert relay._requests == {}
