"""The relay over HTTP: formats, limits, error codes and the demo switch."""

import json
import threading
from collections.abc import Iterator
from dataclasses import replace
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from gajufreight_api import relay_routes
from gajufreight_api.main import create_app
from gajufreight_api.relay import Relay
from gajufreight_chain.tx_builder import TxBuilderError

from .conftest import ALICE, DEMO, FakeTxBuilder, unsigned


@pytest.fixture
def client(relay: Relay) -> Iterator[TestClient]:
    app: FastAPI = create_app()
    app.include_router(relay_routes.router)
    app.state.relay = relay
    with TestClient(app) as test_client:
        yield test_client


def test_a_wallet_fetches_signs_and_answers(client: TestClient, relay: Relay) -> None:
    request = relay.open(ALICE, "book", unsigned)
    link = f"/grids/{request.token}"

    fetched = client.get(link)
    assert fetched.status_code == 200
    assert fetched.headers["cache-control"] == "no-store"

    answer = {**fetched.json(), "payload": f"signed:{ALICE}:tx_1", "signed": True}
    assert client.post(link, json=answer).json() == {"ok": True}

    status = client.get(f"/signing-requests/{request.id}")
    assert status.json() == {
        "id": request.id,
        "action": "book",
        "signer": ALICE,
        "state": "submitted",
        "tx_hash": f"th_signed:{ALICE}:tx_1",
        "height": None,
        "succeeded": None,
    }
    assert request.token not in status.text

    again = client.post(link, json=answer)
    assert (again.status_code, again.json()) == (409, {"code": "ALREADY_ANSWERED"})


def test_unknown_requests_are_404(client: TestClient) -> None:
    for response in (
        client.get("/grids/nope"),
        client.post("/grids/nope", json={}),
        client.get("/signing-requests/nope"),
    ):
        assert (response.status_code, response.json()) == (
            404,
            {"code": "UNKNOWN_REQUEST"},
        )


@pytest.mark.parametrize(
    "body", [b"", b"{not json", b"[]", b"7", b"\xff\xfe", b"[" * 60_000]
)
def test_answers_that_are_not_an_object_are_refused(
    client: TestClient, relay: Relay, body: bytes
) -> None:
    request = relay.open(ALICE, "book", unsigned)
    response = client.post(f"/grids/{request.token}", content=body)
    assert (response.status_code, response.json()) == (400, {"code": "WRONG_ANSWER"})


@pytest.mark.parametrize("chunked", [False, True])
def test_answers_over_64_kib_are_refused(
    client: TestClient, relay: Relay, chunked: bool
) -> None:
    request = relay.open(ALICE, "book", unsigned)
    largest = json.dumps({"payload": ""}).encode().ljust(relay_routes.MAX_ANSWER)

    def post(body: bytes) -> int:
        content = iter([body[:1000], body[1000:]]) if chunked else body
        return client.post(f"/grids/{request.token}", content=content).status_code

    assert post(largest) == 400  # read, then refused for what it says
    assert post(largest + b" ") == 413


def test_a_tx_builder_that_is_down_is_a_503_and_the_wallet_can_retry(
    client: TestClient,
    relay: Relay,
    tx_builder: FakeTxBuilder,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    request = relay.open(ALICE, "book", unsigned)
    answer = {**request.envelope(), "payload": f"signed:{ALICE}:tx_1"}

    def down(**_: str) -> None:
        raise TxBuilderError("/signed/check", 0, "secret-host refused")

    with monkeypatch.context() as patched:
        patched.setattr(tx_builder, "check_signed", down)
        response = client.post(f"/grids/{request.token}", json=answer)
    assert (response.status_code, response.json()) == (
        503,
        {"code": "CHAIN_UNAVAILABLE"},
    )
    # We can see which service failed and why, but never the wallet's link.
    [logged] = [r.message for r in caplog.records if r.name == "gajufreight_api.main"]
    assert "/signed/check: HTTP 0: secret-host refused" in logged
    assert request.token not in logged
    assert client.post(f"/grids/{request.token}", json=answer).status_code == 200


def test_the_demo_endpoints_exist_only_when_switched_on() -> None:
    assert client_paths(create_app()) == {"/health"}
    assert client_paths(create_app(DEMO)) == {
        "/health",
        "/grids/{token}",
        "/signing-requests/{request_id}",
        "/shipments",
        "/companies",
        "/shipments/{shipment_id}",
        "/shipments/{shipment_id}/quote",
        "/shipments/{shipment_id}/accept",
        "/shipments/{shipment_id}/book",
        "/shipments/{shipment_id}/confirm",
        "/shipments/{shipment_id}/scan-in",
        "/shipments/{shipment_id}/deliver",
        "/shipments/{shipment_id}/goods",
        "/shipments/{shipment_id}/fees",
    }


def test_the_demo_starts_and_stops_its_background_work(tmp_path: Path) -> None:
    def running() -> set[str]:
        return {thread.name for thread in threading.enumerate()}

    with TestClient(
        create_app(replace(DEMO, data_dir=tmp_path)), base_url=DEMO.public_url
    ) as client:
        assert client.get("/grids/nope").json() == {"code": "UNKNOWN_REQUEST"}
        assert {"relay", "reader"} <= running()
    assert not {"relay", "reader"} & running()


def client_paths(app: FastAPI) -> set[str]:
    return set(app.openapi()["paths"])
