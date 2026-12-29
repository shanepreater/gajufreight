"""The relay's endpoints: two for the wallet, one for the screen that is waiting.

There is deliberately no endpoint that opens a request: that comes with the booking
actions (#186), which decide who may ask for what.
"""

import json
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Request, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel

from gajufreight_api.errors import ApiError
from gajufreight_api.relay import Relay, SigningRequest, SigningState

MAX_ANSWER = 64 * 1024  # bytes: a signed booking is a few KiB (threat model T4)

router = APIRouter(tags=["signing"])


def get_relay(request: Request) -> Relay:
    """Return the app's relay."""
    relay: Relay = request.app.state.relay
    return relay


RelayDependency = Annotated[Relay, Depends(get_relay)]


class Accepted(BaseModel):
    """What the wallet is told once its answer is checked."""

    ok: Literal[True] = True


class SigningStatus(BaseModel):
    """How far a signing request has got. It never carries the wallet's link."""

    id: str
    action: str
    signer: str
    state: SigningState
    tx_hash: str | None
    height: int | None
    succeeded: bool | None

    @classmethod
    def of(cls, request: SigningRequest) -> SigningStatus:
        """Copy the fields a screen may see."""
        return cls.model_validate(request, from_attributes=True)


@router.get("/grids/{token}")
def fetch(token: str, relay: RelayDependency, response: Response) -> dict[str, object]:
    """Give a wallet the transaction to sign."""
    response.headers["Cache-Control"] = "no-store"
    return relay.fetch(token)


@router.post("/grids/{token}")
async def answer(token: str, relay: RelayDependency, request: Request) -> Accepted:
    """Take a wallet's signed answer."""
    body = _json_object(await _limited_body(request))
    await run_in_threadpool(relay.answer, token, body)
    return Accepted()


@router.get("/signing-requests/{request_id}")
def status(
    request_id: str, relay: RelayDependency, response: Response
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
