"""The relay's endpoints: two for the wallet, one for the screen that is waiting.

There is deliberately no endpoint that opens a request: the booking steps do that, and
decide who may ask for what.
"""

import json
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Path, Request, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import ConfigDict

from gajufreight_api.api_docs import INVALID, Documented, refusals
from gajufreight_api.errors import ApiError
from gajufreight_api.relay import Relay, SigningRequest, SigningState

MAX_ANSWER = 64 * 1024  # bytes: a signed booking is a few KiB (threat model T4)

# The body is read by hand, to stop at the size limit, so its schema is named here.
WALLET_ANSWER: dict[str, Any] = {
    "requestBody": {
        "required": True,
        "content": {
            "application/json": {
                "schema": {"$ref": "#/components/schemas/GridsMessage"}
            }
        },
    }
}
Token = Annotated[str, Path(description="The secret at the end of the wallet's link")]
RequestId = Annotated[str, Path(description="The `id` a booking step returned")]
CLOSED = {
    404: "`UNKNOWN_REQUEST`: never made, or made before the API restarted",
    409: "`ALREADY_ANSWERED`",
    410: "`REQUEST_CLOSED`: replaced by a newer request, or expired",
}

router = APIRouter(tags=["signing"])


def get_relay(request: Request) -> Relay:
    """Return the app's relay."""
    relay: Relay = request.app.state.relay
    return relay


RelayDependency = Annotated[Relay, Depends(get_relay)]


class GridsMessage(Documented):
    """What a wallet is asked to sign, and, with ``payload`` signed, its answer."""

    model_config = ConfigDict(
        json_schema_extra={
            "examples": [
                {
                    "grids": 1,
                    "chain": "gajumaru",
                    "network_id": "groot.testnet",
                    "type": "tx",
                    "public_id": "ak_c5v6XFnf7useDs5TRTtpoJjdQPGoDuitMAE9RyPHA75scCoK",
                    "payload": "tx_…",
                }
            ]
        }
    )

    grids: Literal[1]
    """Version of the GRIDS protocol."""
    chain: Literal["gajumaru"]
    """Always `gajumaru`."""
    network_id: str
    """Network it is for. A signature for one network is no use on another."""
    type: Literal["tx"]
    """Always `tx`: a transaction."""
    public_id: str
    """Account that must sign."""
    payload: str
    """Transaction as `tx_…`: unsigned when fetched, signed in the answer."""


class Accepted(Documented):
    """What the wallet is told once its answer is checked."""

    ok: Literal[True] = True
    """Always true."""


class SigningStatus(Documented):
    """How far a signing request has got. It never carries the wallet's link."""

    id: str
    """Request's id."""
    action: str
    """Contract function being signed."""
    signer: str
    """Account that must sign."""
    state: SigningState
    """Moves from `waiting` to `submitted`, `included` and `final`, or back
    to `submitted` if its block is dropped. It can also end as `replaced` by a newer
    request, `expired`, or `rejected` by the node."""
    tx_hash: str | None
    """Transaction, once signed."""
    height: int | None
    """Key-block height, once in a block."""
    succeeded: bool | None
    """Whether the contract accepted the call, once in a block."""

    @classmethod
    def of(cls, request: SigningRequest) -> SigningStatus:
        """Copy the fields a screen may see."""
        return cls.model_validate(request, from_attributes=True)


@router.get(
    "/grids/{token}",
    summary="Fetch for a wallet",
    responses=refusals(CLOSED | INVALID | {503: "`CHAIN_UNAVAILABLE`"}),
)
def fetch(token: Token, relay: RelayDependency, response: Response) -> GridsMessage:
    """Give a wallet the transaction to sign."""
    response.headers["Cache-Control"] = "no-store"
    return GridsMessage.model_validate(relay.fetch(token))


@router.post(
    "/grids/{token}",
    summary="Answer from a wallet",
    responses=refusals(
        CLOSED
        | INVALID
        | {
            400: "`WRONG_ANSWER`, `MALFORMED`, `TX_CHANGED` or `BAD_SIGNATURE`: not "
            "exactly our transaction, signed by the right account for this network",
            409: f"{CLOSED[409]}. Or `TRANSACTION_IN_PROGRESS`: the signer's last "
            "transaction isn't in a block yet, so answer again shortly",
            413: "`ANSWER_TOO_LARGE`: over 64 KiB",
            503: "`CHAIN_UNAVAILABLE`",
        }
    ),
    openapi_extra=WALLET_ANSWER,
)
async def answer(token: Token, relay: RelayDependency, request: Request) -> Accepted:
    """Take a wallet's signed answer."""
    body = _json_object(await _limited_body(request))
    await run_in_threadpool(relay.answer, token, body)
    return Accepted()


@router.get(
    "/signing-requests/{request_id}",
    summary="Follow a signing request",
    responses=refusals({404: CLOSED[404]} | INVALID),
)
def status(
    request_id: RequestId, relay: RelayDependency, response: Response
) -> SigningStatus:
    """Report how far a request has got."""
    response.headers["Cache-Control"] = "no-store"
    return SigningStatus.of(relay.request(request_id))


async def _limited_body(request: Request) -> bytes:
    """Read the body, stopping at the limit whatever length the sender declared."""
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_ANSWER:
            raise ApiError("ANSWER_TOO_LARGE", 413)
    return bytes(body)


def _json_object(body: bytes) -> dict[str, object]:
    try:
        answer = json.loads(body)
    except ValueError, RecursionError:
        answer = None
    if not isinstance(answer, dict):
        raise ApiError("WRONG_ANSWER", 400)
    return answer
