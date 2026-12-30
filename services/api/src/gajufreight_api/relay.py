"""The GRIDS relay: hands unsigned transactions to wallets and submits their answers.

Each request lives at an unguessable address the wallet fetches and answers once. An
answer is submitted only if it is exactly the transaction we built, signed by the
account we asked (ADR 0012, threat model T2). Requests are kept in memory for the demo,
so a restart forgets them; durable storage is #77.
"""

import logging
import re
import secrets
import threading
from collections.abc import Callable
from dataclasses import dataclass, field
from enum import StrEnum
from typing import NoReturn, TypeIs
from urllib.parse import urlsplit, urlunsplit

from gajufreight_api.errors import ApiError
from gajufreight_chain.finality import is_final
from gajufreight_chain.models import MinedTransaction
from gajufreight_chain.node import NodeClient, NodeError
from gajufreight_chain.tx_builder import TxBuilderClient, UnsignedTx

logger = logging.getLogger(__name__)

# Testnet refuses a valid transaction as "Invalid tx" for a few seconds after the
# account's last one is mined (contracts/tools/chain_tx.erl), so only a refusal that
# lasts about a minute, at one attempt every few seconds, counts. Even then it counts
# only if no attempt could have reached the network, where others might still mine it.
MAX_REFUSALS = 20


class SigningState(StrEnum):
    """Where a signing request is. The last four never change again."""

    WAITING = "waiting"  # for the wallet
    SUBMITTED = "submitted"  # signed and sent, not in a block yet
    INCLUDED = "included"  # in a block that could still be dropped
    FINAL = "final"
    REPLACED = "replaced"  # by a newer request from the same account
    EXPIRED = "expired"  # too late to be mined, signed or not
    REJECTED = "rejected"  # the node refused it


ACTIVE = {SigningState.WAITING, SigningState.SUBMITTED, SigningState.INCLUDED}


@dataclass
class SigningRequest:
    """One transaction for one account to sign.

    ``token`` is the wallet's address for it and is a secret. ``id`` is what a screen
    follows it by, and the correlation id in our logs: it can't be used to answer.
    """

    id: str
    token: str = field(repr=False)  # so that logging a request can't leak it
    action: str
    signer: str
    network_id: str
    unsigned: UnsignedTx
    state: SigningState = SigningState.WAITING
    signed: str | None = None
    tx_hash: str | None = None
    height: int | None = None
    broadcast: bool = False  # the network has it, or might
    refusals: int = 0
    succeeded: bool | None = None  # once mined: False if the contract refused the call

    def envelope(self) -> dict[str, object]:
        """Return the GRIDS message a wallet fetches (spike E9)."""
        return {**self._asked(), "payload": self.unsigned.tx}

    def is_answered_by(self, answer: dict[str, object]) -> bool:
        """Return whether an answer names this request's signer, network and type."""
        return all(answer.get(key) == value for key, value in self._asked().items())

    def _asked(self) -> dict[str, object]:
        return {
            "grids": 1,
            "chain": "gajumaru",
            "network_id": self.network_id,
            "type": "tx",
            "public_id": self.signer,
        }


def check_worth_signing(tx: UnsignedTx) -> None:
    """Refuse a transaction the chain would refuse: signing it only burns the fee.

    The code is the contract's own (docs/contract-interface.md) where it gave one.
    """
    if tx.refusal in {"insufficient_funds", "account_not_found"}:
        raise ApiError("INSUFFICIENT_FUNDS", 409)
    if tx.refusal is not None:
        logger.info("the chain would refuse this: %s", tx.refusal)
        is_code = re.fullmatch(r"[A-Z][A-Z_]+", tx.refusal)
        raise ApiError(tx.refusal if is_code else "CALL_REFUSED", 409)
    if tx.fee_estimate is None:
        raise ApiError("CHAIN_UNAVAILABLE", 503)  # it couldn't be tried


class Relay:
    """Opens signing requests, takes wallets' answers, and follows them to finality."""

    def __init__(
        self, node: NodeClient, tx_builder: TxBuilderClient, public_url: str
    ) -> None:
        """Use ``node`` and ``tx_builder``; wallets reach us at ``public_url``."""
        self._node = node
        self._tx_builder = tx_builder
        self._public_url = public_url.rstrip("/")
        self._requests: dict[str, SigningRequest] = {}  # by id
        self._ids: dict[str, str] = {}  # id by token
        self._lock = threading.Lock()  # held only for bookkeeping, never for I/O

    def open(
        self, signer: str, action: str, build: Callable[[], UnsignedTx]
    ) -> SigningRequest:
        """Ask ``signer`` to sign what ``build`` returns.

        An unsigned request from the same account is replaced: both carry the same
        nonce, so at most one could ever be mined. One already submitted must be mined
        first, or the new nonce would be wrong (ADR 0012, decision 3).
        """
        with self._lock:
            self._refuse_if_submitted(signer)
        request = SigningRequest(
            id=secrets.token_hex(16),
            token=secrets.token_hex(16),
            action=action,
            signer=signer,
            network_id=self._node.network.network_id,
            unsigned=build(),
        )
        check_worth_signing(request.unsigned)
        with self._lock:
            # Much can happen during a build: another request signed, or a fork.
            self._refuse_if_submitted(signer)
            self._refuse_if_spent(signer, request.unsigned.nonce)
            for other in self._requests.values():
                if other.signer == signer and other.state is SigningState.WAITING:
                    self._move(other, SigningState.REPLACED)
            self._requests[request.id] = request
            self._ids[request.token] = request.id
        logger.info("signing request %s opened: %s", request.id, action)
        return request

    def wallet_url(self, request: SigningRequest) -> str:
        """Return the ``grid(s)://`` link that opens ``request`` in a wallet."""
        url = urlsplit(self._public_url)
        scheme = "grids" if url.scheme == "https" else "grid"
        path = f"/1/d{url.path}/grids/{request.token}"
        return urlunsplit((scheme, url.netloc, path, "", ""))

    def request(self, request_id: str) -> SigningRequest:
        """Return a request by the id a screen follows it by."""
        with self._lock:
            found = self._requests.get(request_id)
        if found is None:
            raise ApiError("UNKNOWN_REQUEST", 404)
        return found

    def fetch(self, token: str) -> dict[str, object]:
        """Return the message to sign, for the wallet holding ``token``."""
        return self._current(token).envelope()

    def answer(self, token: str, answer: dict[str, object]) -> None:
        """Take a wallet's answer, and submit it if it is exactly what we asked for.

        A refused answer leaves the request open, so a stranger's junk can't use it up.
        """
        request = self._current(token)
        signed = answer.get("payload")
        if not request.is_answered_by(answer) or not _is_ascii(signed):
            self._refuse(request, "WRONG_ANSWER")
        check = self._tx_builder.check_signed(
            unsigned=request.unsigned.tx,
            signed=signed,
            signer=request.signer,
            network_id=request.network_id,
        )
        if not check.valid or check.tx_hash is None:
            self._refuse(request, check.reason or "WRONG_ANSWER")
        with self._lock:
            self._waiting(token)  # the first valid answer wins
            # A fork may have dropped the one before: this can't be mined until it is.
            self._refuse_if_submitted(request.signer)
            request.signed = signed
            request.tx_hash = check.tx_hash
            self._move(request, SigningState.SUBMITTED)
        try:
            self._post(request)
        except NodeError as error:
            # It's signed and ours to deliver now: the next track() posts it again.
            logger.warning("signing request %s not posted yet: %s", request.id, error)

    def track(self) -> None:
        """Bring every active request up to date with the chain."""
        with self._lock:
            active = [r for r in self._requests.values() if r.state in ACTIVE]
        if not active:
            return
        # Read before looking for transactions: one mined between the two reads is then
        # found, not taken for expired.
        top = self._node.current_key_block().height
        for request in active:
            try:
                self._track(request, top)
            except NodeError as error:
                logger.warning("signing request %s: %s", request.id, error)

    def _track(self, request: SigningRequest, top: int) -> None:
        self._expire_if_unsigned(request, top)
        if request.tx_hash is None:
            return
        mined = self._node.transaction(request.tx_hash)
        if mined is not None and mined.block_height >= 0:
            self._include(request, mined, top)
        elif top > request.unsigned.ttl:
            self._set(request, SigningState.EXPIRED)
        elif self._set(request, SigningState.SUBMITTED) and mined is None:
            self._post(request)

    def _include(
        self, request: SigningRequest, mined: MinedTransaction, top: int
    ) -> None:
        info = self._node.transaction_info(mined.hash).call_info
        final = is_final(
            self._node.network, mined.block_height, top, self._node.status()
        )
        state = SigningState.FINAL if final else SigningState.INCLUDED
        self._set(request, state, mined.block_height, info.return_type == "ok")

    def _post(self, request: SigningRequest) -> None:
        """Send a signed transaction, or send it again if the chain has lost it."""
        if request.signed is None or request.tx_hash is None:
            return
        try:
            self._node.post_transaction(request.signed)
            request.broadcast = True
        except NodeError as error:
            if error.status_code != 400:
                request.broadcast = True  # it may have arrived all the same
                raise
            # The node also refuses a copy of one it already has.
            if self._node.transaction(request.tx_hash) is not None:
                request.broadcast = True
                return
            request.refusals += 1
            logger.warning("signing request %s refused: %s", request.id, error)
            if request.refusals >= MAX_REFUSALS and not request.broadcast:
                self._set(request, SigningState.REJECTED)

    def _set(
        self,
        request: SigningRequest,
        state: SigningState,
        height: int | None = None,
        succeeded: bool | None = None,
    ) -> bool:
        """Update a request unless it has finished; return whether it was updated."""
        with self._lock:
            if request.state not in ACTIVE:
                return False
            request.height = height
            request.succeeded = succeeded
            if request.state is not state:
                self._move(request, state)
            return True

    def _move(self, request: SigningRequest, state: SigningState) -> None:
        """Change a request's state; the caller holds the lock."""
        request.state = state
        logger.info(
            "signing request %s is %s, tx %s", request.id, state, request.tx_hash
        )

    def _current(self, token: str) -> SigningRequest:
        """Return the open request at ``token``, checking it can still be mined.

        track() closes late ones too, but only every few seconds.
        """
        with self._lock:
            request = self._waiting(token)
        self._expire_if_unsigned(request, self._node.current_key_block().height)
        with self._lock:
            return self._waiting(token)

    def _expire_if_unsigned(self, request: SigningRequest, top: int) -> None:
        """Close a request nobody signed by its last block."""
        with self._lock:
            if request.state is SigningState.WAITING and top > request.unsigned.ttl:
                self._move(request, SigningState.EXPIRED)

    def _waiting(self, token: str) -> SigningRequest:
        """Return the open request at ``token``; the caller holds the lock."""
        request_id = self._ids.get(token)
        if request_id is None:
            raise ApiError("UNKNOWN_REQUEST", 404)
        request = self._requests[request_id]
        if request.state in {SigningState.REPLACED, SigningState.EXPIRED}:
            raise ApiError("REQUEST_CLOSED", 410)
        if request.state is not SigningState.WAITING:
            raise ApiError("ALREADY_ANSWERED", 409)
        return request

    def _refuse_if_submitted(self, signer: str) -> None:
        """Refuse while ``signer`` has one not mined yet; the caller holds the lock."""
        if any(
            r.signer == signer and r.state is SigningState.SUBMITTED
            for r in self._requests.values()
        ):
            raise ApiError("TRANSACTION_IN_PROGRESS", 409)

    def _refuse_if_spent(self, signer: str, nonce: int) -> None:
        """Refuse a nonce ``signer`` has already used; the caller holds the lock.

        The tx-builder read it from the chain, which may have moved on or lost a block
        since: either way, one we've already submitted has it.
        """
        sent = {SigningState.SUBMITTED, SigningState.INCLUDED, SigningState.FINAL}
        if any(
            r.signer == signer and r.state in sent and r.unsigned.nonce >= nonce
            for r in self._requests.values()
        ):
            raise ApiError("TRANSACTION_IN_PROGRESS", 409)

    def _refuse(self, request: SigningRequest, reason: str) -> NoReturn:
        logger.warning("signing request %s: answer refused, %s", request.id, reason)
        raise ApiError(reason, 400)


def _is_ascii(payload: object) -> TypeIs[str]:
    """Return whether a payload could be an encoded transaction at all."""
    return isinstance(payload, str) and payload.isascii()
