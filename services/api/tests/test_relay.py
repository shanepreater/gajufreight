"""The relay's rules: what it submits, what it refuses, and how it follows the chain."""

import logging
from collections.abc import Callable

import pytest

from gajufreight_api.errors import ApiError
from gajufreight_api.relay import MAX_REFUSALS, Relay, SigningRequest, SigningState
from gajufreight_chain.node import NodeError
from gajufreight_chain.tx_builder import UnsignedTx

from .conftest import ALICE, BOB, FakeNode, FakeTxBuilder, hash_of, unsigned

S = SigningState


def opened(relay: Relay, signer: str = ALICE, tx: str = "tx_1") -> SigningRequest:
    return relay.open(signer, "book", lambda: unsigned(tx))


def answer_to(request: SigningRequest, by: str | None = None) -> dict[str, object]:
    signed = f"signed:{by or request.signer}:{request.unsigned.tx}"
    return {**request.envelope(), "payload": signed, "signed": True}


def signed(relay: Relay, signer: str = ALICE, tx: str = "tx_1") -> SigningRequest:
    request = opened(relay, signer, tx)
    relay.answer(request.token, answer_to(request))
    return request


def state(request: SigningRequest) -> S:
    """Read the state afresh: mypy would otherwise assume it hasn't changed."""
    return request.state


def code(call: Callable[[], object]) -> str:
    with pytest.raises(ApiError) as raised:
        call()
    return raised.value.code


def test_the_wallet_gets_the_unsigned_transaction_in_grids_format(relay: Relay) -> None:
    request = opened(relay)
    assert relay.fetch(request.token) == {
        "grids": 1,
        "chain": "gajumaru",
        "network_id": "groot.testnet",
        "type": "tx",
        "public_id": ALICE,
        "payload": "tx_1",
    }


def test_links_are_unguessable_and_differ_from_the_public_id(relay: Relay) -> None:
    requests = [opened(relay, f"ak_{n}") for n in range(50)]
    assert len({r.token for r in requests} | {r.id for r in requests}) == 100
    assert all(len(bytes.fromhex(r.token)) == 16 for r in requests)


@pytest.mark.parametrize(
    ("public_url", "link"),
    [
        ("http://localhost:8000", "grid://localhost:8000/1/d/grids/{}"),
        ("https://example.org/", "grids://example.org/1/d/grids/{}"),
        ("https://example.org/api", "grids://example.org/1/d/api/grids/{}"),
    ],
)
def test_wallet_link(
    node: FakeNode, tx_builder: FakeTxBuilder, public_url: str, link: str
) -> None:
    relay = Relay(node, tx_builder, public_url)
    request = opened(relay)
    assert relay.wallet_url(request) == link.format(request.token)


def test_a_signed_request_is_submitted_included_then_final(
    relay: Relay, node: FakeNode, tx_builder: FakeTxBuilder
) -> None:
    request = signed(relay)
    assert (request.state, node.posted) == (S.SUBMITTED, [f"signed:{ALICE}:tx_1"])
    assert tx_builder.networks == ["groot.testnet"]

    relay.track()
    assert state(request) is S.SUBMITTED  # in the node's pool, not in a block

    node.known[hash_of(f"signed:{ALICE}:tx_1")] = 101
    node.height = 103
    relay.track()
    assert (request.state, request.height, request.succeeded) == (S.INCLUDED, 101, True)

    node.height = 104  # three key blocks deep
    relay.track()
    assert state(request) is S.FINAL
    assert len(node.posted) == 1


@pytest.mark.parametrize("outcome", ["revert", "error"])
def test_a_call_the_contract_refused_is_reported_as_failed(
    relay: Relay, node: FakeNode, outcome: str
) -> None:
    request = signed(relay)
    node.known[str(request.tx_hash)] = 101
    node.outcome = outcome
    relay.track()
    assert (request.state, request.succeeded) == (S.INCLUDED, False)


def test_refused_answers_are_never_submitted_and_leave_the_request_open(
    relay: Relay, node: FakeNode
) -> None:
    request = opened(relay)
    good = answer_to(request)
    refusals = {
        "BAD_SIGNATURE": [answer_to(request, by=BOB)],
        "TX_CHANGED": [{**good, "payload": f"signed:{ALICE}:tx_other"}],
        "WRONG_ANSWER": [
            {},
            {**good, "public_id": BOB},
            {**good, "network_id": "groot.mainnet"},
            {**good, "type": "message"},
            {**good, "chain": "other"},
            {**good, "payload": None},
            {**good, "payload": ["x"]},
            {**good, "payload": "\ud800"},  # valid JSON, but not text
        ],
    }
    for expected, answers in refusals.items():
        for bad in answers:
            assert code(lambda bad=bad: relay.answer(request.token, bad)) == expected  # type: ignore[misc]
    assert node.posted == []

    relay.answer(request.token, good)
    assert state(request) is S.SUBMITTED


def test_one_answer_only(relay: Relay, node: FakeNode) -> None:
    request = signed(relay)
    again = answer_to(request)
    assert code(lambda: relay.answer(request.token, again)) == "ALREADY_ANSWERED"
    assert code(lambda: relay.fetch(request.token)) == "ALREADY_ANSWERED"
    assert len(node.posted) == 1


def test_only_the_first_of_two_simultaneous_answers_is_submitted(
    relay: Relay, node: FakeNode, tx_builder: FakeTxBuilder
) -> None:
    request = opened(relay)
    answer = answer_to(request)
    check = tx_builder.check_signed

    def overtaken(**given: str) -> object:
        """A second answer completes while the first is still being checked."""
        tx_builder.check_signed = check  # type: ignore[method-assign]
        relay.answer(request.token, answer)
        return check(**given)

    tx_builder.check_signed = overtaken  # type: ignore[method-assign, assignment]
    assert code(lambda: relay.answer(request.token, answer)) == "ALREADY_ANSWERED"
    assert len(node.posted) == 1


def test_unknown_links_and_ids(relay: Relay) -> None:
    request = opened(relay)
    assert code(lambda: relay.fetch("0" * 32)) == "UNKNOWN_REQUEST"
    assert code(lambda: relay.answer("0" * 32, {})) == "UNKNOWN_REQUEST"
    assert code(lambda: relay.request("0" * 32)) == "UNKNOWN_REQUEST"
    # The id a screen holds can't be used as the wallet's link, or the other way round.
    assert code(lambda: relay.fetch(request.id)) == "UNKNOWN_REQUEST"
    assert code(lambda: relay.request(request.token)) == "UNKNOWN_REQUEST"


def test_an_abandoned_request_is_replaced_at_once(relay: Relay, node: FakeNode) -> None:
    abandoned, other = opened(relay), opened(relay, BOB)
    current = opened(relay, tx="tx_2")
    assert (abandoned.state, other.state) == (S.REPLACED, S.WAITING)
    late = answer_to(abandoned)
    assert code(lambda: relay.answer(abandoned.token, late)) == "REQUEST_CLOSED"
    assert node.posted == []
    relay.answer(current.token, answer_to(current))
    assert current.state is S.SUBMITTED


def test_a_submitted_transaction_must_be_mined_before_the_next_request(
    relay: Relay, node: FakeNode
) -> None:
    first = signed(relay)
    assert code(lambda: opened(relay, tx="tx_2")) == "TRANSACTION_IN_PROGRESS"
    assert opened(relay, BOB).state is S.WAITING

    node.known[str(first.tx_hash)] = 101
    relay.track()
    assert opened(relay, tx="tx_2").state is S.WAITING


def test_a_request_built_while_another_is_submitted_is_refused(relay: Relay) -> None:
    waiting = opened(relay)

    def overtaken() -> UnsignedTx:
        relay.answer(waiting.token, answer_to(waiting))
        return unsigned("tx_2")

    call = lambda: relay.open(ALICE, "book", overtaken)  # noqa: E731
    assert code(call) == "TRANSACTION_IN_PROGRESS"


def test_a_request_built_before_another_was_mined_is_refused(
    relay: Relay, node: FakeNode
) -> None:
    waiting = opened(relay)

    def overtaken() -> UnsignedTx:
        """The earlier one goes all the way while this one, now stale, is built."""
        stale = unsigned("tx_2")
        relay.answer(waiting.token, answer_to(waiting))
        node.known[str(waiting.tx_hash)] = 101
        relay.track()
        return stale

    call = lambda: relay.open(ALICE, "book", overtaken)  # noqa: E731
    assert code(call) == "TRANSACTION_IN_PROGRESS"


def test_an_unsigned_request_expires_after_its_last_block(
    relay: Relay, node: FakeNode
) -> None:
    request = opened(relay)
    node.height = 120
    relay.track()
    assert state(request) is S.WAITING
    node.height = 121
    relay.track()
    assert state(request) is S.EXPIRED
    late = answer_to(request)
    assert code(lambda: relay.answer(request.token, late)) == "REQUEST_CLOSED"


def test_a_dropped_transaction_is_posted_again_unchanged(
    relay: Relay, node: FakeNode
) -> None:
    request = signed(relay)
    node.known[str(request.tx_hash)] = 101
    relay.track()
    del node.known[str(request.tx_hash)]  # its microblock lost a fork
    relay.track()
    assert (request.state, request.height, request.succeeded) == (
        S.SUBMITTED,
        None,
        None,
    )
    assert node.posted == [request.signed, request.signed]


def test_a_dropped_transaction_back_in_the_pool_is_waited_for(
    relay: Relay, node: FakeNode
) -> None:
    request = signed(relay)
    node.known[str(request.tx_hash)] = 101
    relay.track()
    node.known[str(request.tx_hash)] = -1
    relay.track()
    assert (state(request), request.height) == (S.SUBMITTED, None)
    assert len(node.posted) == 1


def test_one_still_in_the_pool_after_its_last_block_expires(
    relay: Relay, node: FakeNode
) -> None:
    request = signed(relay)
    node.height = 121
    relay.track()
    assert state(request) is S.EXPIRED
    assert opened(relay, tx="tx_2").state is S.WAITING


def test_a_dropped_transaction_past_its_last_block_expires(
    relay: Relay, node: FakeNode
) -> None:
    request = signed(relay)
    node.known.clear()
    node.height = 121
    relay.track()
    assert state(request) is S.EXPIRED
    assert len(node.posted) == 1
    assert opened(relay, tx="tx_2").state is S.WAITING  # the account isn't stuck


def test_one_mined_in_its_last_block_is_not_taken_for_expired(
    relay: Relay, node: FakeNode
) -> None:
    request = signed(relay)
    node.known[str(request.tx_hash)] = 120
    node.height = 121
    relay.track()
    assert state(request) is S.INCLUDED


@pytest.mark.parametrize("status", [0, 404, 429, 500, 503])
def test_a_node_that_is_down_delays_the_transaction_only(
    relay: Relay, node: FakeNode, status: int
) -> None:
    node.refusal = NodeError("/transactions", status, "down")
    request = signed(relay)
    for _ in range(MAX_REFUSALS + 1):
        relay.track()
    assert state(request) is S.SUBMITTED
    node.refusal = None
    relay.track()
    assert str(request.tx_hash) in node.known


def test_a_passing_refusal_does_not_reject_a_valid_transaction(
    relay: Relay, node: FakeNode
) -> None:
    # Testnet does this for a few seconds after the account's last transaction.
    node.refusal = NodeError("/transactions", 400, "Invalid tx")
    request = signed(relay)
    relay.track()
    assert state(request) is S.SUBMITTED
    node.refusal = None
    relay.track()
    node.known[str(request.tx_hash)] = 101
    relay.track()
    assert state(request) is S.INCLUDED


def test_a_transaction_the_node_keeps_refusing_is_rejected(
    relay: Relay, node: FakeNode
) -> None:
    node.refusal = NodeError("/transactions", 400, "Invalid tx")
    request = signed(relay)  # the first refusal
    for _ in range(MAX_REFUSALS - 2):
        relay.track()
    assert state(request) is S.SUBMITTED
    relay.track()
    assert state(request) is S.REJECTED
    relay.track()
    assert len(node.posted) == MAX_REFUSALS


def test_a_finished_request_never_comes_back(
    relay: Relay, node: FakeNode, monkeypatch: pytest.MonkeyPatch
) -> None:
    request = signed(relay)

    def finished_meanwhile(_tx_hash: str) -> None:
        request.state = S.REJECTED

    monkeypatch.setattr(node, "transaction", finished_meanwhile)
    relay.track()
    assert state(request) is S.REJECTED
    assert len(node.posted) == 1


def test_a_copy_the_node_already_has_is_not_a_rejection(
    relay: Relay, node: FakeNode
) -> None:
    node.known[hash_of(f"signed:{ALICE}:tx_1")] = -1
    node.refusal = NodeError("/transactions", 400, "Invalid tx")
    assert signed(relay).state is S.SUBMITTED


def test_one_failing_request_does_not_stop_the_others(
    relay: Relay, node: FakeNode, monkeypatch: pytest.MonkeyPatch
) -> None:
    broken, fine = signed(relay), signed(relay, BOB)
    node.known[str(fine.tx_hash)] = 101
    look_up = node.transaction

    def flaky(tx_hash: str) -> object:
        if tx_hash == broken.tx_hash:
            raise NodeError("/transactions", 0, "timed out")
        return look_up(tx_hash)

    monkeypatch.setattr(node, "transaction", flaky)
    relay.track()
    assert (broken.state, fine.state) == (S.SUBMITTED, S.INCLUDED)


def test_logs_follow_a_request_to_its_transaction_without_its_link(
    relay: Relay, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.INFO):
        request = signed(relay)
    assert f"{request.id} is submitted, tx {request.tx_hash}" in caplog.text
    assert request.token not in caplog.text
