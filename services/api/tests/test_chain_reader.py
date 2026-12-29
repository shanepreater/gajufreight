"""The reader, replaying a real shipment recorded on testnet on 2026-12-29.

It was signed through our own relay at height 524736: requested, quoted, accepted,
booked, confirmed, scanned at two ports and delivered.
"""

import copy
import json
from pathlib import Path

import httpx2
import pytest

from gajufreight_api import chain_reader
from gajufreight_api.chain_reader import ChainReader, Reading
from gajufreight_api.shipments import Shipment, shipments_from
from gajufreight_chain.networks import TESTNET
from gajufreight_chain.node import NodeClient, NodeError
from gajufreight_chain.tx_builder import TxBuilderClient, TxBuilderError

PLATFORM = "ct_ffTSGbokg8H6PmX6hTqsp1ESUPDcxGVMcYWZx5SfkibKMW6MP"
QUOTE = "ct_2GMBKj5u5KUkfsgT2CzLFeDnFGJuWCkG7KeH4rTAuphhpYy7SS"
START, MINED = 524735, 524736
RECORDED = json.loads(
    (Path(__file__).parent / "fixtures" / "testnet-shipment.json").read_text()
)


class Replay:
    """Answers as the node and the tx-builder did, for whatever height is set."""

    def __init__(self) -> None:
        self.answers = copy.deepcopy(RECORDED)
        self.top = MINED
        self.requests: list[str] = []

    def __call__(self, request: httpx2.Request) -> httpx2.Response:
        key = request.url.path.removeprefix("/v3")
        if key == "/key-blocks/current":
            block = {
                "hash": "kh_",
                "height": self.top,
                "prev_hash": "",
                "prev_key_hash": "",
                "time": 0,
            }
            return httpx2.Response(200, json=block)
        if request.method == "POST":
            body = json.dumps(json.loads(request.content), sort_keys=True)
            key = f"{key} {body}"
        self.requests.append(key)
        status, answer = self.answers[key]
        if status == 0:
            raise httpx2.ConnectError("down", request=request)
        return httpx2.Response(status, json=answer)

    def reader(self) -> ChainReader:
        http = httpx2.Client(transport=httpx2.MockTransport(self))
        return ChainReader(
            NodeClient(TESTNET, http), TxBuilderClient(http=http), PLATFORM, START
        )

    def calls_to(self, function: str) -> str:
        """Return the key of the recorded answer that decodes a call to ``function``."""
        return next(
            str(key)
            for key, (_, answer) in self.answers.items()
            if key.startswith("/calls/decode") and answer.get("function") == function
        )


@pytest.fixture
def replay() -> Replay:
    return Replay()


def read(reader: ChainReader) -> list[Reading]:
    readings: list[Reading] = []
    while reader.read(readings.append):
        pass
    return readings


def the_shipment(reading: Reading) -> Shipment:
    [shipment] = shipments_from(reading.events, reading.final)
    return shipment


def test_reads_the_whole_shipment_in_order(replay: Replay) -> None:
    replay.top = MINED + 3
    shipment = the_shipment(read(replay.reader())[-1])
    assert [entry.event for entry in shipment.timeline] == [
        "QuoteCreated",
        "Quoted",
        "Accepted",
        "Booked",
        "EscrowBooked",
        "StatusChanged",
        "Confirmed",
        "FeePaid",
        "CheckpointAdded",
        "MilestonePaid",
        "CheckpointAdded",
        "MilestonePaid",
        "CheckpointAdded",
        "StatusChanged",
    ]
    assert (shipment.id, shipment.status, shipment.final) == (QUOTE, "Released", True)
    assert shipment.consignment.origin == "CNYTN"
    assert shipment.agreed is not None
    assert [(m.location, m.pct, m.paid) for m in shipment.agreed.schedule] == [
        ("CNYTN", 20, True),
        ("NLRTM", 30, True),
    ]
    price = 5 * 10**15
    assert shipment.money is not None
    assert (shipment.money.price, shipment.money.paid) == (price, price)
    assert (shipment.money.held, shipment.money.fee) == (0, price // 10)
    assert shipment.settled_money == shipment.money
    booked = shipment.timeline[3]
    assert booked.tx_hash == "th_2rkfQru1K98emWt74ExqbXSXtzipTYdu8GH8mbYU4tCxcnuE1Z"
    assert booked.time == 1798559189497
    assert booked.details["quote"] == QUOTE


def test_nothing_is_final_until_three_key_blocks_deep(replay: Replay) -> None:
    replay.top = MINED + 2
    reader = replay.reader()
    pending = the_shipment(read(reader)[-1])
    assert (pending.status, pending.final) == ("Released", False)
    assert pending.settled_money is None

    replay.top = MINED + 3
    assert the_shipment(read(reader)[-1]).final


def test_a_restart_rebuilds_the_same_result(replay: Replay) -> None:
    following = replay.reader()
    for height in range(MINED, MINED + 4):
        replay.top = height
        followed = read(following)[-1]
    assert read(replay.reader())[-1] == followed


def test_final_blocks_and_known_microblocks_are_not_read_again(replay: Replay) -> None:
    reader = replay.reader()
    read(reader)
    replay.requests.clear()
    read(reader)
    assert all(key.startswith("/generations/") for key in replay.requests)
    replay.top = MINED + 3
    read(reader)
    replay.requests.clear()
    read(reader)
    assert f"/generations/height/{MINED}" not in replay.requests


def test_a_dropped_microblock_takes_its_events_with_it(replay: Replay) -> None:
    reader = replay.reader()
    assert the_shipment(read(reader)[-1]).status == "Released"

    generation = replay.answers[f"/generations/height/{MINED}"][1]
    delivery = the_shipment(read(reader)[-1]).timeline[-1].tx_hash
    [dropped] = [
        block
        for block in generation["micro_blocks"]
        if delivery
        in json.dumps(replay.answers[f"/micro-blocks/hash/{block}/transactions"])
    ]
    generation["micro_blocks"].remove(dropped)
    after = the_shipment(read(reader)[-1])
    assert after.status == "InTransit"
    assert after.money is not None
    assert after.money.held == after.money.price // 2


def test_a_pass_that_mixes_two_forks_is_thrown_away(replay: Replay) -> None:
    """The chain can reorganise while its heights are being read, in parallel."""
    expected = read(replay.reader())[-1]
    replay.top = MINED + 1
    generation = replay.answers[f"/generations/height/{MINED}"][1]
    blocks = list(generation["micro_blocks"])
    reader = replay.reader()
    for stale in (blocks[:-1], [], [*blocks, "mh_other_fork"]):
        generation["micro_blocks"] = stale
        with pytest.raises(NodeError, match="reorganised"):
            read(reader)
    generation["micro_blocks"] = blocks
    assert read(reader)[-1].events == expected.events


def test_a_fork_deeper_than_final_starts_again(
    replay: Replay, caplog: pytest.LogCaptureFixture
) -> None:
    replay.top = MINED + 3
    reader = replay.reader()
    assert the_shipment(read(reader)[-1]).status == "Released"

    # The same heights, on a fork where the shipment never happened.
    key_block = replay.answers[f"/generations/height/{MINED}"][1]["key_block"]
    replay.answers[f"/generations/height/{MINED}"][1]["micro_blocks"] = []
    after = replay.answers[f"/generations/height/{MINED + 1}"][1]["key_block"]
    after["prev_hash"] = key_block["hash"]
    assert read(reader)[-1].events == []
    assert "starting again" in caplog.text


@pytest.mark.parametrize("wrapper", ["PayingForTx", "GAMetaTx"])
def test_a_wrapped_call_is_reported(
    replay: Replay, wrapper: str, caplog: pytest.LogCaptureFixture
) -> None:
    block = next(k for k in replay.answers if k.endswith("/transactions"))
    replay.answers[block][1]["transactions"][0]["tx"] = {"type": wrapper}
    read(replay.reader())
    assert f"what's inside {wrapper}" in caplog.text


def test_catching_up_reports_progress(
    replay: Replay, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(chain_reader, "CATCH_UP_STEP", 1)
    replay.top = MINED + 3
    readings = read(replay.reader())
    assert [(r.read_to, r.height) for r in readings] == [
        (START, MINED + 3),
        (MINED + 3, MINED + 3),
    ]


def test_a_refused_call_changes_nothing(replay: Replay) -> None:
    delivery = the_shipment(read(replay.reader())[-1]).timeline[-1].tx_hash
    info = replay.answers[f"/transactions/{delivery}/info"][1]["call_info"]
    info["return_type"] = "revert"
    assert the_shipment(read(replay.reader())[-1]).status == "InTransit"


def test_a_call_that_cannot_be_decoded_does_not_stop_the_reader(
    replay: Replay, caplog: pytest.LogCaptureFixture
) -> None:
    replay.answers[replay.calls_to("quote")] = [400, {"error": "bad_call_data"}]
    shipment = the_shipment(read(replay.reader())[-1])
    assert shipment.status == "Released"
    assert (shipment.agreed, shipment.money) == (None, None)  # unknown, not guessed
    assert "can't read the call" in caplog.text

    replay.answers[replay.calls_to("new_quote")] = [400, {"error": "bad_call_data"}]
    last = read(replay.reader())[-1]
    assert shipments_from(last.events, last.final) == []


@pytest.mark.parametrize(
    "failure", [[0, None], [500, {"error": "internal error"}], [503, {}], [200, {}]]
)
def test_a_failing_tx_builder_is_retried_not_skipped(
    replay: Replay, failure: list[object]
) -> None:
    key = replay.calls_to("quote")
    good = replay.answers[key]
    replay.answers[key] = failure
    reader = replay.reader()
    with pytest.raises(TxBuilderError):
        read(reader)
    replay.answers[key] = good
    assert the_shipment(read(reader)[-1]).money is not None


def test_an_event_outside_the_interface_waits_for_the_right_tx_builder(
    replay: Replay,
) -> None:
    key = next(k for k, (_, a) in replay.answers.items() if '"Quoted"' in json.dumps(a))
    replay.answers[key][1][0]["event"] = None
    reader = replay.reader()
    with pytest.raises(TxBuilderError, match="its interface doesn't have"):
        read(reader)
    replay.answers[key][1][0]["event"] = "Quoted"
    assert the_shipment(read(reader)[-1]).status == "Released"


def test_other_peoples_transactions_are_passed_over(replay: Replay) -> None:
    expected = read(replay.reader())[-1]
    block = next(k for k in replay.answers if k.endswith("/transactions"))
    mined = replay.answers[block][1]["transactions"]
    foreign = {**mined[0], "hash": "th_foreign"}
    foreign["tx"] = {**mined[0]["tx"], "contract_id": "ct_foreign"}
    mined += [{**mined[0], "hash": "th_spend", "tx": {"type": "SpendTx"}}, foreign]
    info = copy.deepcopy(replay.answers[f"/transactions/{mined[0]['hash']}/info"])
    for entry in info[1]["call_info"]["log"]:
        entry["address"] = "ct_foreign"
    replay.answers["/transactions/th_foreign/info"] = info
    assert read(replay.reader())[-1] == expected


def test_our_contract_called_by_another_one_is_read_without_the_call(
    replay: Replay,
) -> None:
    quoted = the_shipment(read(replay.reader())[-1]).timeline[1].tx_hash
    for key, (_, answer) in replay.answers.items():
        for mined in answer["transactions"] if key.endswith("/transactions") else []:
            if mined["hash"] == quoted:
                mined["tx"]["contract_id"] = "ct_wrapper"
    [offer] = the_shipment(read(replay.reader())[-1]).offers
    assert (offer.terms, offer.terms_hash is not None) == (None, True)
