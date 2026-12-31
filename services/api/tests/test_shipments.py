"""Statuses and money for every way a shipment can go, from the events alone."""

import re
from pathlib import Path
from typing import cast

import pytest

from gajufreight_api.chain_reader import ChainEvent
from gajufreight_api.shipments import (
    CHARGE_KINDS,
    CHECKPOINT_KINDS,
    EVENT_FIELDS,
    Money,
    Shipment,
    _apply_to_escrow,
    project,
    shipments_from,
)
from gajufreight_chain.tx_builder import DecodedCall

CONTRACTS = Path(__file__).parents[3] / "contracts" / "src"
SHIPPER, FORWARDER, RIVAL, PORT = "ak_shipper", "ak_forwarder", "ak_rival", "ak_port"
PRICE = 1000
NAMES = {"ct_p": "platform", "ct_q": "quote-request", "ct_e": "shipment-escrow"}


def event(
    contract: str, name: str, *fields: object, call: DecodedCall | None = None
) -> ChainEvent:
    return ChainEvent(
        contract=contract,
        contract_name=NAMES[contract],
        name=name,
        fields=list(fields),
        tx_hash=f"th_{name}",
        height=1,
        time=1,
        caller=SHIPPER,
        call=call,
    )


def requested(parent: str | None = None) -> ChainEvent:
    args: dict[str, object] = {
        "invited": [FORWARDER, RIVAL, FORWARDER],
        "job": "#00",
        "consignment": {
            "units": [],
            "origin": "CNYTN",
            "destination": "NLRTM",
            "incoterm": "DAP",
            "deliver_by": None,
        },
        "dispute": {
            "panel": ["ak_a"],
            "quorum": 1,
            "window": 1,
            "fallback": 50,
            "challenge": 1,
        },
        "parent": parent,
    }
    call = DecodedCall(function="new_quote", args=args)
    return event("ct_p", "QuoteCreated", "ak_q", SHIPPER, call=call)


def quoted(
    by: str = FORWARDER, price: int = PRICE, replace: list[str] | None = None
) -> ChainEvent:
    terms = {
        "price": price,
        "schedule": [["CNYTN", 20], ["NLRTM", 30]],
        "deadline": 9,
        "attestors": [PORT],
        "replace": replace,
    }
    call = DecodedCall(function="quote", args={"t": terms, "valid_until": 5})
    return event("ct_q", "Quoted", by, "#aa", 1, call=call)


def escrow(name: str, *fields: object) -> ChainEvent:
    return event("ct_e", name, *fields)


AGREED = [requested(), quoted(), event("ct_q", "Accepted", FORWARDER, "#aa")]
BOOKED = [
    *AGREED,
    escrow("Booked", "ak_q", FORWARDER, "#bb"),
    event("ct_p", "EscrowBooked", "ak_e", "ak_q", SHIPPER),
]
CONFIRMED = [*BOOKED, escrow("StatusChanged", "Funded"), escrow("Confirmed", 100, 10)]
MOVING = [
    *CONFIRMED,
    escrow("CheckpointAdded", PORT, 1, "#cc", "CNYTN"),
    escrow("MilestonePaid", "CNYTN", 200),
]
DISPUTED = [
    *MOVING,
    escrow("StatusChanged", "Disputed"),
    escrow("DisputeRaised", SHIPPER, 50),
]


def one(events: list[ChainEvent]) -> Shipment:
    [shipment] = project(events)
    return shipment


def money(events: list[ChainEvent]) -> Money:
    found = one(events).money
    assert found is not None
    return found


@pytest.mark.parametrize(
    ("events", "status"),
    [
        ([requested()], "Requested"),
        ([requested(), quoted()], "Quoted"),
        ([requested(), event("ct_q", "RequestWithdrawn")], "Withdrawn"),
        (AGREED, "Agreed"),
        (BOOKED, "Unconfirmed"),
        (CONFIRMED, "Funded"),
        (MOVING, "InTransit"),
        (DISPUTED, "Disputed"),
    ],
)
def test_status(events: list[ChainEvent], status: str) -> None:
    assert one(events).status == status


def test_a_delivery_checkpoint_does_not_set_the_status_itself() -> None:
    held = [
        *MOVING,
        escrow("StatusChanged", "Delivered"),
        escrow("CheckpointAdded", PORT, 3, "#dd", "DELIVERED"),
    ]
    assert one(held).status == "Delivered"


def test_each_forwarder_has_its_own_offer() -> None:
    shipment = one(
        [
            requested(),
            quoted(),
            quoted(RIVAL, 1200),
            event("ct_q", "Countered", FORWARDER, 900),
            event("ct_q", "Declined", RIVAL),
        ]
    )
    first, second = shipment.offers  # an account invited twice has one offer
    assert (first.forwarder, first.countered_price, first.declined) == (
        FORWARDER,
        900,
        False,
    )
    assert second.terms is not None
    assert (second.terms.price, second.declined) == (1200, True)

    answered = one(
        [
            requested(),
            quoted(),
            event("ct_q", "Countered", FORWARDER, 900),
            quoted(price=950),
        ]
    )
    assert answered.offers[0].countered_price is None
    assert answered.offers[0].terms is not None
    assert answered.offers[0].terms.price == 950


def test_an_arbiter_swap_is_shown_and_takes_effect_once_agreed() -> None:
    offered = [requested(), quoted(replace=["ak_a", "ak_new"])]
    shipment = one(offered)
    assert shipment.offers[0].terms is not None
    assert shipment.offers[0].terms.replace == ("ak_a", "ak_new")
    assert shipment.dispute.panel == ["ak_a"]
    agreed = one([*offered, event("ct_q", "Accepted", FORWARDER, "#aa")])
    assert agreed.dispute.panel == ["ak_new"]


@pytest.mark.parametrize(
    "change",
    [
        {"price": 0},
        {"price": -1},
        {"price": 10**30},
        {"deadline": 2**53},
        {"schedule": [["CNYTN", 200], ["NLRTM", -100]]},
        {"schedule": [["CNYTN", 60], ["NLRTM", 60]]},
        {"attestors": []},
    ],
)
def test_an_offer_no_escrow_could_take_is_unreadable(change: dict[str, object]) -> None:
    # The quote contract takes any of these from a stranger; one mustn't break the list.
    offered = quoted()
    assert offered.call is not None
    offered.call.args["t"] = {
        **cast("dict[str, object]", offered.call.args["t"]),
        **change,
    }
    [mine, _] = one([requested(), offered]).offers
    assert (mine.terms, mine.valid_until) == (None, None)


def test_an_offer_valid_for_ever_is_unreadable() -> None:
    offered = quoted()
    assert offered.call is not None
    offered.call.args["valid_until"] = 10**30
    [mine, _] = one([requested(), offered]).offers
    assert (mine.terms, mine.valid_until) == (None, None)


@pytest.mark.parametrize("part", ["consignment", "dispute"])
def test_a_request_with_absurd_numbers_is_left_out(part: str) -> None:
    asked = requested()
    assert asked.call is not None
    absurd = {"consignment": {"deliver_by": 2**53}, "dispute": {"window": 2**53}}[part]
    given = cast("dict[str, object]", asked.call.args[part])
    asked.call.args[part] = {**given, **absurd}
    assert project([asked, quoted()]) == []


def test_declining_answers_the_counter() -> None:
    countered = [requested(), quoted(), event("ct_q", "Countered", FORWARDER, 900)]
    [offer, _] = one([*countered, event("ct_q", "Declined", FORWARDER)]).offers
    assert (offer.declined, offer.countered_price) == (True, None)


def test_a_flag_that_lapses_returns_to_where_it_was() -> None:
    flagged = [
        *MOVING,
        escrow("Flagged", PORT, "#ee"),
        escrow("StatusChanged", "DisputeFlagged"),
    ]
    assert one(flagged).status == "DisputeFlagged"
    lapsed = [*flagged, escrow("DisputeLapsed"), escrow("StatusChanged", "InTransit")]
    assert one(lapsed).status == "InTransit"
    assert money(lapsed) == money(MOVING)


def test_a_paid_milestone_does_not_change_the_offer_it_came_from() -> None:
    shipment = one(MOVING)
    assert shipment.agreed is not None
    assert shipment.offers[0].terms is not None
    assert [m.paid for m in shipment.agreed.schedule] == [True, False]
    assert [m.paid for m in shipment.offers[0].terms.schedule] == [False, False]


# Each ending as the contract logs it, and where the 1,000 must have gone.
ENDINGS = {
    "delivered": (
        [*MOVING, escrow("StatusChanged", "Released"), escrow("BondReleased", 90, 0)],
        {"paid": 1000, "fee": 10},
    ),
    "cancelled before confirming": (
        [
            *BOOKED,
            escrow("Cancelled", SHIPPER),
            escrow("StatusChanged", "Refunded"),
            escrow("RefundPaid", 1000),
        ],
        {"refunded": 1000},
    ),
    "refunded after the deadline": (
        [
            *MOVING,
            escrow("StatusChanged", "Refunded"),
            escrow("RefundPaid", 800),
            escrow("BondReleased", 0, 90),
        ],
        {"paid": 200, "refunded": 800, "fee": 10},
    ),
    "split by the arbiters": (
        [
            *DISPUTED,
            escrow("Voted", "ak_a", 50),
            escrow("StatusChanged", "Resolved"),
            escrow("Settled", 375, 375),
            escrow("ArbiterPaid", "ak_a", 50),
            escrow("DepositReturned", SHIPPER, 50),
            escrow("BondReleased", 45, 45),
        ],
        {"paid": 575, "refunded": 375, "arbiters": 50, "fee": 10},
    ),
    "split by the fallback, with no votes": (
        [
            *DISPUTED,
            escrow("StatusChanged", "Resolved"),
            escrow("Settled", 800, 0),
            escrow("DepositForfeited", FORWARDER, 50),
            escrow("BondReleased", 90, 0),
        ],
        {"paid": 1000, "fee": 10},
    ),
}


@pytest.mark.parametrize("name", ENDINGS)
def test_every_ending_empties_the_escrow(name: str) -> None:
    events, expected = ENDINGS[name]
    assert money(events) == Money.model_validate(
        {"price": PRICE, "held": 0, **expected}
    )


@pytest.mark.parametrize("name", ENDINGS)
def test_the_price_is_always_accounted_for(name: str) -> None:
    events, _ = ENDINGS[name]
    for end in range(len(BOOKED), len(events) + 1):
        now = money(events[:end])
        assert now.paid + now.refunded + now.arbiters + now.held == now.price
        assert min(now.held, now.bond_held, now.deposit_held) >= 0


def test_the_bond_and_deposit_are_held_apart_from_the_price() -> None:
    now = money(DISPUTED)
    assert (now.held, now.bond_held, now.deposit_held) == (800, 90, 50)


def test_an_accepted_charge_is_paid_on_top_of_the_price() -> None:
    proposed = [*MOVING, *(escrow("ChargeProposed", n, 2, 70) for n in range(3))]
    before = money(proposed)
    after = money(
        [
            *proposed,
            escrow("ChargeAccepted", 0, 70),
            escrow("ChargeDeclined", 1),
            escrow("ChargeAccepted", 2, 70),
        ]
    )
    assert (before.charges, after.charges) == (0, 140)
    assert after == before.model_copy(update={"charges": 140})


def test_a_payment_marks_only_the_next_milestone() -> None:
    # Two different places can read the same here: text "#ff", and a byte shown as hex.
    shipment = one(CONFIRMED)
    assert shipment.agreed is not None
    for milestone in shipment.agreed.schedule:
        milestone.location = "#ff"
    _apply_to_escrow(shipment, escrow("MilestonePaid", "#ff", 200))
    paid = [milestone.paid for milestone in shipment.agreed.schedule]
    assert paid == [True] + [False] * (len(paid) - 1)
    assert len(paid) > 1


def test_only_final_payments_count_as_settled() -> None:
    [shipment] = shipments_from(MOVING, final=len(CONFIRMED))
    assert shipment.money is not None
    assert shipment.settled_money is not None
    assert (shipment.money.paid, shipment.settled_money.paid) == (200, 0)
    assert not shipment.final
    assert [e.final for e in shipment.timeline][-3:] == [True, False, False]


def test_a_leg_names_its_parent_and_the_timeline_names_kinds() -> None:
    events = [
        requested(parent="ak_main"),
        *MOVING[1:],
        escrow("ChargeProposed", 0, 2, 70),
        event("ct_p", "LegReleased", "ak_e", 0),
        event("ct_p", "Applied", 3),
    ]
    [shipment] = shipments_from(events, final=0)
    assert shipment.parent == "ct_main"
    details = {entry.event: entry.details for entry in shipment.timeline}
    assert details["CheckpointAdded"]["kind"] == "ScanIn"
    assert details["ChargeProposed"] == {"id": "0", "kind": "Waiting", "amount": "70"}
    assert details["LegReleased"]["leg"] == "ct_e"
    assert "Applied" not in details  # the platform's own business


def test_events_from_unknown_shipments_are_ignored() -> None:
    assert project(BOOKED[1:]) == []


def test_amounts_leave_as_strings() -> None:
    # 5 Gaju in puck is past 2^53, where JavaScript starts rounding.
    huge = Money(price=5 * 10**18 + 1, held=0)
    assert huge.model_dump(mode="json")["price"] == "5000000000000000001"


def test_event_fields_match_the_contracts() -> None:
    declared: dict[str, int] = {}
    for name in ("platform", "quote-request", "shipment-escrow"):
        source = (CONTRACTS / f"{name}.aes").read_text()
        source = re.sub(r"//.*", "", source)
        block = re.search(r"datatype event =(.*?)\n\s*\n", source, re.DOTALL)
        assert block is not None
        for constructor in block[1].split("|"):
            found = re.fullmatch(r"(\w+)(?:\((.*)\))?", constructor.strip())
            assert found is not None, constructor
            declared[found[1]] = len(found[2].split(",")) if found[2] else 0
    platform_only = {"Proposed", "Applied", "Verified", "Revoked"}
    assert {name: len(fields) for name, fields in EVENT_FIELDS.items()} == {
        name: count for name, count in declared.items() if name not in platform_only
    }


@pytest.mark.parametrize(
    ("function", "kinds"),
    [("kind_code", CHECKPOINT_KINDS), ("charge_code", CHARGE_KINDS)],
)
def test_kind_codes_match_the_contract(function: str, kinds: tuple[str, ...]) -> None:
    source = (CONTRACTS / "shipment-escrow.aes").read_text()
    body = source.split(f"function {function}", 1)[1].split("\n\n", 1)[0]
    assert re.findall(r"(\w+)\s+=> (\d)", body) == [
        (kind, str(code)) for code, kind in enumerate(kinds)
    ]
