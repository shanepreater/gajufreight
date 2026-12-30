"""The booking steps over HTTP. Each returns a link to sign, never a signed transaction.

There is no sign-in yet (#81, #82), so these exist only in the demo: anyone who can
reach them can ask, but only the named wallet can sign.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response

from gajufreight_api.booking_models import (
    Acceptance,
    NewCheckpoint,
    NewDelivery,
    NewQuote,
    NewRequest,
    ToSign,
)
from gajufreight_api.bookings import Bookings
from gajufreight_api.documents import Goods
from gajufreight_api.errors import ApiError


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


BookingsDependency = Annotated[Bookings, Depends(get_bookings)]


@router.post("")
def request_quotes(body: NewRequest, bookings: BookingsDependency) -> ToSign:
    """Ask forwarders for quotes (the shipper signs)."""
    return bookings.request_quotes(body)


@router.post("/{shipment_id}/quote")
def quote(shipment_id: str, body: NewQuote, bookings: BookingsDependency) -> ToSign:
    """Offer a price (an invited forwarder signs)."""
    return bookings.quote(shipment_id, body)


@router.post("/{shipment_id}/accept")
def accept(shipment_id: str, body: Acceptance, bookings: BookingsDependency) -> ToSign:
    """Accept an offer (the shipper signs)."""
    return bookings.accept(shipment_id, body)


@router.post("/{shipment_id}/book")
def book(shipment_id: str, bookings: BookingsDependency) -> ToSign:
    """Book and lock the price (the shipper signs)."""
    return bookings.book(shipment_id)


@router.post("/{shipment_id}/confirm")
def confirm(shipment_id: str, bookings: BookingsDependency) -> ToSign:
    """Commit to the job and pay the bond (the forwarder signs)."""
    return bookings.confirm(shipment_id)


@router.post("/{shipment_id}/scan-in")
def scan_in(
    shipment_id: str, body: NewCheckpoint, bookings: BookingsDependency
) -> ToSign:
    """Record an arrival (an agreed port or carrier signs)."""
    return bookings.scan_in(shipment_id, body)


@router.post("/{shipment_id}/deliver")
def deliver(
    shipment_id: str, body: NewDelivery, bookings: BookingsDependency
) -> ToSign:
    """Record the delivery (the delivery company signs)."""
    return bookings.deliver(shipment_id, body)


@router.get("/{shipment_id}/goods")
def goods(shipment_id: str, bookings: BookingsDependency) -> Goods:
    """Return what is kept off the chain, for the parties only once there is sign-in."""
    return bookings.goods(shipment_id)
