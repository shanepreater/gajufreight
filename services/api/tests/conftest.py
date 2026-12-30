"""A pretend chain and tx-builder, so the relay's rules are tested without a network."""

import hashlib
from collections.abc import Iterator
from dataclasses import replace

import pytest

from gajufreight_api.relay import Relay
from gajufreight_api.settings import DemoSettings, Deployment
from gajufreight_chain.models import (
    CallInfo,
    KeyBlock,
    MinedTransaction,
    Status,
    TransactionInfo,
)
from gajufreight_chain.networks import TESTNET
from gajufreight_chain.node import NodeClient, NodeError
from gajufreight_chain.tx_builder import (
    HashPart,
    SignedCheck,
    TxBuilderClient,
    UnsignedTx,
)

# Nothing listens on these ports: a unit test never reaches a real chain.
DEMO = DemoSettings(
    deployment=Deployment("ct_platform", height=100),
    network=replace(TESTNET, node_url="http://127.0.0.1:9/v3"),
    tx_builder_url="http://127.0.0.1:9",
)
ALICE = "ak_alice"
BOB = "ak_bob"


class FakeNode(NodeClient):
    """A chain whose height, blocks and mempool the test controls."""

    def __init__(self) -> None:
        super().__init__(TESTNET)
        self.height = 100
        self.posted: list[str] = []
        self.known: dict[str, int] = {}  # tx hash → height, or -1 while waiting
        self.refusal: NodeError | None = None
        self.outcome = "ok"

    def current_key_block(self) -> KeyBlock:
        return KeyBlock(
            hash="kh_1",
            height=self.height,
            prev_hash="kh_0",
            prev_key_hash="kh_0",
            time=0,
        )

    def status(self) -> Status:
        return Status(
            network_id="groot.testnet", node_version="1", top_key_block_hash="kh_1"
        )

    def post_transaction(self, signed_tx: str) -> str:
        self.posted.append(signed_tx)
        if self.refusal is not None:
            raise self.refusal
        tx_hash = hash_of(signed_tx)
        self.known[tx_hash] = -1
        return tx_hash

    def transaction(self, tx_hash: str) -> MinedTransaction | None:
        if tx_hash not in self.known:
            return None
        height = self.known[tx_hash]
        return MinedTransaction(
            hash=tx_hash, block_hash="mh_1", block_height=height, tx={}
        )

    def transaction_info(self, tx_hash: str) -> TransactionInfo:
        info = CallInfo.model_validate(
            {
                "caller_id": ALICE,
                "contract_id": "ct_1",
                "height": self.known[tx_hash],
                "gas_used": 1,
                "gas_price": 1,
                "return_type": self.outcome,
                "return_value": "cb_",
                "log": [],
            }
        )
        return TransactionInfo(call_info=info)


class FakeTxBuilder(TxBuilderClient):
    """Accepts ``signed:<signer>:<tx>`` as that account's signature on that transaction.

    The real check is the tx-builder's own, tested in tx_builder_tests.erl.
    """

    def __init__(self) -> None:
        super().__init__("http://tx-builder")
        self.networks: list[str] = []
        self.calls: list[dict[str, object]] = []
        self.hashed: list[list[HashPart]] = []
        self.reads: list[dict[str, object]] = []  # views, which are never signed
        self.fee_terms: dict[str, int] = {}
        self.settings = {'"max_price"': 0, '"max_attestors"': 10}
        self.refusal: str | None = None
        self.untried = False

    def build_call(self, **call: object) -> UnsignedTx:
        tx = unsigned()
        if call["function"] in {"fees", "setting"}:
            self.reads.append(call)
            args = call["args"]
            assert isinstance(args, list)
            found = self.settings[args[0]] if args else self.fee_terms
            return tx.model_copy(update={"returned": found})
        self.calls.append(call)
        if self.untried:
            return tx.model_copy(update={"fee_estimate": None})
        return tx.model_copy(update={"refusal": self.refusal})

    def hash(self, parts: list[HashPart]) -> str:
        self.hashed.append(parts)
        body = repr(parts).encode()
        return "#" + hashlib.blake2b(body, digest_size=32).hexdigest()

    def check_signed(
        self, *, unsigned: str, signed: str, signer: str, network_id: str
    ) -> SignedCheck:
        self.networks.append(network_id)
        _, by, tx = signed.split(":")
        if tx != unsigned:
            return SignedCheck(valid=False, reason="TX_CHANGED")
        if by != signer:
            return SignedCheck(valid=False, reason="BAD_SIGNATURE")
        return SignedCheck(valid=True, tx_hash=hash_of(signed))


def hash_of(signed: str) -> str:
    return f"th_{signed}"


def unsigned(tx: str = "tx_1", ttl: int = 120) -> UnsignedTx:
    """Build ``tx_<nonce>``."""
    nonce = int(tx.removeprefix("tx_"))
    return UnsignedTx(tx=tx, nonce=nonce, ttl=ttl, dry_run_gas=1, fee_estimate=1)


@pytest.fixture
def node() -> Iterator[FakeNode]:
    with FakeNode() as fake:
        yield fake


@pytest.fixture
def tx_builder() -> Iterator[FakeTxBuilder]:
    with FakeTxBuilder() as fake:
        yield fake


@pytest.fixture
def relay(node: FakeNode, tx_builder: FakeTxBuilder) -> Relay:
    return Relay(node, tx_builder, "http://localhost:8000")
