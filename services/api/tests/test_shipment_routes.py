from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from gajufreight_api import shipment_routes
from gajufreight_api.chain_reader import Reading
from gajufreight_api.main import create_app
from gajufreight_api.shipment_routes import ShipmentStore

from .test_shipments import CONFIRMED, MOVING, PRICE


@pytest.fixture
def store() -> ShipmentStore:
    return ShipmentStore()


@pytest.fixture
def client(store: ShipmentStore) -> Iterator[TestClient]:
    app = create_app()
    app.include_router(shipment_routes.router)
    app.state.shipments = store
    with TestClient(app) as test_client:
        yield test_client


def test_not_ready_until_the_first_reading(client: TestClient) -> None:
    for path in ("/shipments", "/shipments/ct_q"):
        response = client.get(path)
        assert (response.status_code, response.json()) == (
            503,
            {"code": "NOT_READ_YET"},
        )


def test_lists_and_details(client: TestClient, store: ShipmentStore) -> None:
    store.publish(Reading(MOVING, len(CONFIRMED), height=9, read_to=8))
    body = client.get("/shipments").json()
    assert (body["height"], body["read_to"]) == (9, 8)
    [summary] = body["shipments"]
    assert (summary["id"], summary["money"]["held"]) == ("ct_q", str(PRICE - 200))
    assert not {"timeline", "job", "dispute"} & summary.keys()
    assert summary["code"] == "GF-CT_Q"

    shipment = client.get("/shipments/ct_q").json()
    assert shipment.items() >= summary.items()
    assert shipment["timeline"][-1]["event"] == "MilestonePaid"
    assert shipment["timeline"][-1] == summary["latest"]


def test_says_how_long_ago_the_chain_was_read(
    client: TestClient, store: ShipmentStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    now = 1000.0
    monkeypatch.setattr(shipment_routes, "monotonic", lambda: now)
    for _ in range(2):  # an unchanged chain counts as read too
        store.publish(Reading([], 0, height=9, read_to=9))
        assert client.get("/shipments").json()["seconds_since_read"] == 0
        now += 75.9
        assert client.get("/shipments").json()["seconds_since_read"] == 75


def test_a_reading_that_could_not_be_worked_out_does_not_count(
    store: ShipmentStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    now = 1000.0
    monkeypatch.setattr(shipment_routes, "monotonic", lambda: now)
    store.publish(Reading([], 0, height=9, read_to=9))

    def broken(*_: object) -> None:
        raise KeyError("bug")

    monkeypatch.setattr(shipment_routes, "shipments_from", broken)
    now += 120
    with pytest.raises(KeyError):
        store.publish(Reading(MOVING, 0, height=10, read_to=10))
    assert store.seconds_since_read() == 120


def test_an_unchanged_chain_is_not_worked_out_again(
    store: ShipmentStore,
) -> None:
    store.publish(Reading(MOVING, final=0, height=9, read_to=9))
    _, before = store.latest()
    store.publish(Reading([*MOVING], final=0, height=10, read_to=10))
    reading, after = store.latest()
    assert reading.height == 10
    assert after is before
    store.publish(Reading([*MOVING], final=1, height=11, read_to=11))
    assert store.latest()[1] is not before


def test_an_unknown_shipment_is_404(client: TestClient, store: ShipmentStore) -> None:
    # While catching up, a shipment not found may only be one not read yet.
    store.publish(Reading([], 0, height=9, read_to=8))
    response = client.get("/shipments/ct_nope")
    assert (response.status_code, response.json()) == (503, {"code": "NOT_READ_YET"})

    store.publish(Reading([], 0, height=9, read_to=9))
    assert client.get("/shipments").json()["shipments"] == []
    response = client.get("/shipments/ct_nope")
    assert (response.status_code, response.json()) == (
        404,
        {"code": "UNKNOWN_SHIPMENT"},
    )
