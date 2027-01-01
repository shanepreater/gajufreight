"""Read-only shipment endpoints. Everything they return is already public on testnet.

Role filters come with sign-in (#81, #82): until then these exist only in the demo.
"""

from time import monotonic
from typing import Annotated

from fastapi import APIRouter, Depends, Path, Request

from gajufreight_api.api_docs import INVALID, Documented, refusals
from gajufreight_api.chain_reader import Reading
from gajufreight_api.errors import ApiError
from gajufreight_api.shipments import Shipment, ShipmentSummary, shipments_from

ShipmentId = Annotated[str, Path(description="The quote request's `ct_…` address")]
CATCHING_UP = {503: "`NOT_READ_YET`: still reading the chain, so try again shortly"}
UNKNOWN = {404: "`UNKNOWN_SHIPMENT`"}

router = APIRouter(prefix="/shipments", tags=["shipments"])


class ShipmentStore:
    """The latest reading, replaced whole after each pass."""

    def __init__(self) -> None:
        """Start empty; the reader fills it from the chain."""
        self._latest: tuple[Reading, list[Shipment]] | None = None
        self._read_at = 0.0

    def publish(self, reading: Reading) -> None:
        """Replace what is served. One assignment, so readers never see half a list."""
        before = self._latest
        if before is not None and (before[0].events, before[0].final) == (
            reading.events,
            reading.final,
        ):
            shipments = before[1]
        else:
            shipments = shipments_from(reading.events, reading.final)
        self._latest = (reading, shipments)
        self._read_at = monotonic()  # only now: a list that fails to build isn't read

    def latest(self) -> tuple[Reading, list[Shipment]]:
        """Return the reading and its shipments, or a 503 before the first pass."""
        if self._latest is None:
            raise ApiError("NOT_READ_YET", 503)
        return self._latest

    def seconds_since_read(self) -> int:
        """Say how old the latest reading is: the reader publishes every pass."""
        return int(monotonic() - self._read_at)

    def find(self, shipment_id: str) -> Shipment:
        """Return one shipment; while catching up, a missing one may just be unread."""
        reading, shipments = self.latest()
        for shipment in shipments:
            if shipment.id == shipment_id:
                return shipment
        if reading.read_to < reading.height:
            raise ApiError("NOT_READ_YET", 503)
        raise ApiError("UNKNOWN_SHIPMENT", 404)


class ShipmentList(Documented):
    """The shipments, and how much of the chain they account for."""

    shipments: list[ShipmentSummary]
    """Newest request first."""
    height: int
    """Chain's key-block height."""
    read_to: int
    """Height read so far; below `height` while catching up."""
    seconds_since_read: int
    """How long ago the chain was last read: normally a few seconds."""


def get_store(request: Request) -> ShipmentStore:
    """Return the app's shipment store."""
    store: ShipmentStore = request.app.state.shipments
    return store


StoreDependency = Annotated[ShipmentStore, Depends(get_store)]


@router.get("", responses=refusals(CATCHING_UP))
def list_shipments(store: StoreDependency) -> ShipmentList:
    """List every shipment, newest request first."""
    reading, shipments = store.latest()
    return ShipmentList(
        shipments=[*shipments],
        height=reading.height,
        read_to=reading.read_to,
        seconds_since_read=store.seconds_since_read(),
    )


@router.get("/{shipment_id}", responses=refusals(UNKNOWN | INVALID | CATCHING_UP))
def get_shipment(shipment_id: ShipmentId, store: StoreDependency) -> Shipment:
    """Return one shipment with its offers, terms and timeline."""
    return store.find(shipment_id)
