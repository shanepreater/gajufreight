"""The booking steps over HTTP. Each returns a link to sign, never a signed transaction.

There is no sign-in yet (#81, #82), so these exist only in the demo: anyone who can
reach them can ask, but only the named wallet can sign.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response

from gajufreight_api.api_docs import INVALID, NO_BODY, refusals
from gajufreight_api.booking_models import (
    Acceptance,
    NewCheckpoint,
    NewDelivery,
    NewQuote,
    NewRequest,
    ToSign,
)
from gajufreight_api.bookings import Bookings, FeeTerms
from gajufreight_api.documents import Goods
from gajufreight_api.errors import ApiError
from gajufreight_api.shipment_routes import UNKNOWN, ShipmentId


def no_store(response: Response) -> None:
    """Keep links and private details out of caches."""
    response.headers["Cache-Control"] = "no-store"


def json_only(request: Request) -> None:
    """Refuse what another website could send from someone's browser unasked."""
    sent_as = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if request.method == "POST" and sent_as != "application/json":
        raise ApiError("JSON_ONLY", 415)


router = APIRouter(
    prefix="/shipments",
    tags=["booking"],
    dependencies=[Depends(json_only), Depends(no_store)],
)


def get_bookings(request: Request) -> Bookings:
    """Return the app's booking steps."""
    bookings: Bookings = request.app.state.bookings
    return bookings


REFUSED = {
    409: "The chain would refuse it: the contract's own code, such as `BAD_STATE` or "
    "`UNAUTHORIZED`; `INSUFFICIENT_FUNDS`; or `CALL_REFUSED` if it gave no code. Or "
    "`TRANSACTION_IN_PROGRESS`: the signer's last transaction isn't in a block yet",
    415: "`JSON_ONLY`: not sent as `application/json`",
    503: "`CHAIN_UNAVAILABLE` or `NOT_READ_YET`: try again shortly",
}
STEP = REFUSED | UNKNOWN | INVALID
NO_GOODS = {404: "`UNKNOWN_SHIPMENT`, or `UNKNOWN_DOCUMENT` if not requested here"}
UNAGREED = {
    409: f"`NOT_AGREED`: no offer has been accepted, or its terms can't be read. "
    f"{REFUSED[409]}"
}
UNBOOKABLE = {
    409: "Terms that could never be booked: `BAD_SCHEDULE` (stages above 100%, or a "
    "place twice), `BAD_DEADLINE` (already past), `CONFLICTED_ATTESTOR` or "
    "`CONFLICTED_ARBITER` (the forwarder is also one), or `BAD_ATTESTORS` or "
    f"`OVER_LIMIT` (more than the platform allows). {REFUSED[409]}"
}
NO_OFFER = {
    409: "`NO_OFFER`: it has made none, or no escrow could take its terms. "
    f"{UNBOOKABLE[409]}"
}
ALTERED = {500: "`ALTERED_DOCUMENT`: a stored document no longer matches its hash"}
BookingsDependency = Annotated[Bookings, Depends(get_bookings)]


@router.post(
    "",
    responses=refusals(
        REFUSED
        | INVALID
        | {
            400: "`WRONG_PACKAGE_COUNT`: describe one package for each unit",
            503: "`CHAIN_UNAVAILABLE`: try again shortly",
        }
    ),
)
def request_quotes(body: NewRequest, bookings: BookingsDependency) -> ToSign:
    """Ask forwarders for quotes (the shipper signs)."""
    return bookings.request_quotes(body)


@router.post(
    "/{shipment_id}/quote",
    responses=refusals(STEP | UNBOOKABLE),
)
def quote(
    shipment_id: ShipmentId, body: NewQuote, bookings: BookingsDependency
) -> ToSign:
    """Offer a price (an invited forwarder signs)."""
    return bookings.quote(shipment_id, body)


@router.post("/{shipment_id}/accept", responses=refusals(STEP | NO_OFFER))
def accept(
    shipment_id: ShipmentId, body: Acceptance, bookings: BookingsDependency
) -> ToSign:
    """Accept an offer (the shipper signs)."""
    return bookings.accept(shipment_id, body)


@router.post(
    "/{shipment_id}/book",
    responses=refusals(STEP | NO_GOODS | UNAGREED),
    openapi_extra=NO_BODY,
)
def book(shipment_id: ShipmentId, bookings: BookingsDependency) -> ToSign:
    """Book and lock the price (the shipper signs)."""
    return bookings.book(shipment_id)


@router.post(
    "/{shipment_id}/confirm", responses=refusals(STEP | UNAGREED), openapi_extra=NO_BODY
)
def confirm(shipment_id: ShipmentId, bookings: BookingsDependency) -> ToSign:
    """Commit to the job and pay the bond (the forwarder signs)."""
    return bookings.confirm(shipment_id)


@router.post(
    "/{shipment_id}/scan-in",
    responses=refusals(
        STEP
        | NO_GOODS
        | ALTERED
        | {400: "`UNKNOWN_PACKAGE`: not this shipment's label"}
    ),
)
def scan_in(
    shipment_id: ShipmentId, body: NewCheckpoint, bookings: BookingsDependency
) -> ToSign:
    """Record an arrival (an agreed port or carrier signs)."""
    return bookings.scan_in(shipment_id, body)


@router.post(
    "/{shipment_id}/deliver",
    responses=refusals(
        STEP
        | NO_GOODS
        | ALTERED
        | {
            400: "`UNKNOWN_PACKAGE`: not this shipment's label. `WRONG_DELIVERY_CODE`",
            409: f"`DELIVERY_CODE_LOCKED`: five wrong codes. {REFUSED[409]}",
        }
    ),
)
def deliver(
    shipment_id: ShipmentId, body: NewDelivery, bookings: BookingsDependency
) -> ToSign:
    """Record the delivery (the delivery company signs)."""
    return bookings.deliver(shipment_id, body)


@router.get(
    "/{shipment_id}/goods",
    responses=refusals(
        NO_GOODS | ALTERED | INVALID | {503: "`NOT_READ_YET`: try again shortly"}
    ),
)
def goods(shipment_id: ShipmentId, bookings: BookingsDependency) -> Goods:
    """Return what is kept off the chain, for the parties only once there is sign-in."""
    return bookings.goods(shipment_id)


@router.get(
    "/{shipment_id}/fees",
    responses=refusals(
        UNKNOWN
        | INVALID
        | {
            409: "`CALL_REFUSED`, or the contract's own code",
            503: "`CHAIN_UNAVAILABLE` or `NOT_READ_YET`: try again shortly",
        }
    ),
)
def fees(shipment_id: ShipmentId, bookings: BookingsDependency) -> FeeTerms:
    """Return the fee's terms, so an app can show the fee as a price is typed."""
    return bookings.fees(shipment_id)
