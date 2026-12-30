"""Read-only shipment endpoints. Everything they return is already public on testnet.

Role filters come with sign-in (#81, #82): until then these exist only in the demo.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel

from gajufreight_api.chain_reader import Reading
from gajufreight_api.errors import ApiError
from gajufreight_api.shipments import Shipment, ShipmentSummary, shipments_from

router = APIRouter(prefix="/shipments", tags=["shipments"])


class ShipmentStore:
    """The latest reading, replaced whole after each pass."""

    def __init__(self) -> None:
        """Start empty; the reader fills it from the chain."""
        self._latest: tuple[Reading, list[Shipment]] | None = None

    def publish(self, reading: Reading) -> None:
        """Replace what is served. One assignment, so readers never see half of it."""
        if self._latest is not None:
            before, shipments = self._latest
            if (before.events, before.final) == (reading.events, reading.final):
                self._latest = (reading, shipments)
                return
        self._latest = (reading, shipments_from(reading.events, reading.final))

    def latest(self) -> tuple[Reading, list[Shipment]]:
        """Return the reading and its shipments, or a 503 before the first pass."""
        if self._latest is None:
            raise ApiError("NOT_READ_YET", 503)
        return self._latest

    def find(self, shipment_id: str) -> Shipment:
        """Return one shipment; while catching up, a missing one may just be unread."""
        reading, shipments = self.latest()
        for shipment in shipments:
            if shipment.id == shipment_id:
                return shipment
        if reading.read_to < reading.height:
            raise ApiError("NOT_READ_YET", 503)
        raise ApiError("UNKNOWN_SHIPMENT", 404)


class ShipmentList(BaseModel):
    """The shipments, and how much of the chain they account for."""

    shipments: list[ShipmentSummary]
    height: int
    read_to: int  # below ``height`` while the reader is catching up


def get_store(request: Request) -> ShipmentStore:
    """Return the app's shipment store."""
    store: ShipmentStore = request.app.state.shipments
    return store


StoreDependency = Annotated[ShipmentStore, Depends(get_store)]


@router.get("")
def list_shipments(store: StoreDependency) -> ShipmentList:
    """List every shipment, newest request first."""
    reading, shipments = store.latest()
    return ShipmentList(
        shipments=[*shipments],
        height=reading.height,
        read_to=reading.read_to,
    )


@router.get("/{shipment_id}")
def get_shipment(shipment_id: str, store: StoreDependency) -> Shipment:
    """Return one shipment with its offers, terms and timeline."""
    return store.find(shipment_id)
