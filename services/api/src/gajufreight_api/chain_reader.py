"""Follows one Platform on the chain and lists what its contracts have done.

The reader keeps no state worth saving: from the platform's creation height it can
always rebuild the same list (hard rule 3). Final blocks are read once. Everything newer
is read again on each pass, so a transaction the chain drops isn't there next time.
"""

import logging
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass

from gajufreight_chain.models import Event, Generation, MinedTransaction
from gajufreight_chain.node import NodeClient
from gajufreight_chain.tx_builder import (
    DecodedCall,
    DecodedEvent,
    TxBuilderClient,
    TxBuilderError,
)

logger = logging.getLogger(__name__)

PARALLEL_READS = 8  # about 100 heights a second from the public node
CATCH_UP_STEP = 400  # heights read in one go
CALL_TYPES = {"ContractCallTx", "ContractCreateTx"}  # the ones that can log events
# Platform events whose first field is a new contract of ours, and which one it is.
CREATED = {"QuoteCreated": "quote-request", "EscrowBooked": "shipment-escrow"}


@dataclass(frozen=True)
class ChainEvent:
    """One event one of our contracts logged, with the call that caused it."""

    contract: str  # ct_…
    contract_name: str
    name: str
    fields: list[object]
    tx_hash: str
    height: int
    time: int  # Unix milliseconds
    caller: str
    call: DecodedCall | None  # None if another contract made the call


@dataclass(frozen=True)
class Reading:
    """What the reader knows after a pass. The first ``final`` events can't change."""

    events: list[ChainEvent]
    final: int
    height: int  # the chain's top key block
    read_to: int  # below ``height`` while catching up


def contract_address(address: object) -> str:
    """Return a logged address as a contract's: ``ak_x`` and ``ct_x`` are one key."""
    return "ct_" + str(address).split("_", 1)[1]


class ChainReader:
    """Reads our contracts' events, block by block, oldest first."""

    def __init__(
        self,
        node: NodeClient,
        tx_builder: TxBuilderClient,
        platform: str,
        start_height: int,
    ) -> None:
        """Follow ``platform``, created at ``start_height``."""
        self._node = node
        self._tx_builder = tx_builder
        self._contracts = {platform: "platform"}  # ours so far, by address
        self._final: list[ChainEvent] = []
        self._next = start_height  # the first height not read as final
        self._recent: dict[str, list[ChainEvent]] = {}  # by microblock, since final

    def read(self, publish: Callable[[Reading], None]) -> bool:
        """Read on and publish the result; return whether there is more to catch up.

        One call reads a few seconds' worth, so the API can stop between calls.
        """
        top = self._node.current_key_block().height
        # The network's depth rule (is_final): this deep, a block can't be dropped.
        last_final = top - self._node.network.final_depth
        end = min(self._next + CATCH_UP_STEP - 1, last_final)
        self._final += [
            e for _, events in self._blocks(self._next, end) for e in events
        ]
        self._next = max(self._next, end + 1)
        if end < last_final:
            self._publish(publish, [], top, end)
            return True
        self._recent = dict(self._blocks(self._next, top))
        recent = [event for events in self._recent.values() for event in events]
        self._publish(publish, recent, top, top)
        return False

    def _publish(
        self,
        publish: Callable[[Reading], None],
        recent: list[ChainEvent],
        top: int,
        read_to: int,
    ) -> None:
        publish(Reading([*self._final, *recent], len(self._final), top, read_to))

    def _blocks(self, start: int, end: int) -> Iterator[tuple[str, list[ChainEvent]]]:
        """Yield each microblock from ``start`` to ``end`` with its events, in order."""
        for generation in self._generations(start, end):
            for micro_block in generation.micro_blocks:
                events = self._recent.get(micro_block)
                if events is None:
                    events = self._micro_block(micro_block)
                yield micro_block, events

    def _generations(self, start: int, end: int) -> list[Generation]:
        with ThreadPoolExecutor(PARALLEL_READS) as pool:
            return list(pool.map(self._node.generation, range(start, end + 1)))

    def _micro_block(self, micro_block: str) -> list[ChainEvent]:
        mined = self._node.micro_block_transactions(micro_block).transactions
        calls = [m for m in mined if m.tx.get("type") in CALL_TYPES]
        if not calls:
            return []
        time = self._node.micro_block(micro_block).time
        return [event for call in calls for event in self._events(call, time)]

    def _events(self, mined: MinedTransaction, time: int) -> list[ChainEvent]:
        """Return what one transaction logged from our contracts, in logged order."""
        info = self._node.transaction_info(mined.hash).call_info
        if info.return_type != "ok":
            return []
        log = list(reversed(info.log))  # the node lists the newest first
        decoded = self._decode(log, "platform")
        for event in decoded.values():
            if event.event in CREATED:
                new = contract_address(event.fields[0])
                self._contracts[new] = CREATED[event.event]
        for name in CREATED.values():
            decoded |= self._decode(log, name)
        if not decoded:
            return []
        call = self._call(mined)
        return [
            ChainEvent(
                contract=log[index].address,
                contract_name=self._contracts[log[index].address],
                name=event.event,
                fields=event.fields,
                tx_hash=mined.hash,
                height=mined.block_height,
                time=time,
                caller=info.caller_id,
                call=call,
            )
            for index, event in sorted(decoded.items())
            if event.event is not None
        ]

    def _decode(self, log: list[Event], name: str) -> dict[int, DecodedEvent]:
        """Decode the entries logged by our contracts called ``name``, by position."""
        entries = {
            index: entry
            for index, entry in enumerate(log)
            if self._contracts.get(entry.address) == name
        }
        if not entries:
            return {}
        raw = [entry.model_dump() for entry in entries.values()]
        decoded = dict(
            zip(entries, self._tx_builder.decode_events(name, raw), strict=True)
        )
        if any(event.event is None for event in decoded.values()):
            # The tx-builder was built for other contracts than the ones deployed.
            logger.error("a %s logged an event its interface doesn't have", name)
        return decoded

    def _call(self, mined: MinedTransaction) -> DecodedCall | None:
        name = self._contracts.get(str(mined.tx.get("contract_id")))
        if name is None:
            return None
        try:
            return self._tx_builder.decode_call(name, str(mined.tx["call_data"]))
        except TxBuilderError as error:
            if error.status_code == 0:
                raise  # unreachable: try this block again
            # Anyone can call a contract with something absurd. It must not stop the
            # reader, so the event stands without its call's details.
            logger.warning("can't read the call in %s: %s", mined.hash, error)
            return None
