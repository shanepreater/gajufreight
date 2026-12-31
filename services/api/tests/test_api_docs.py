"""The documentation at /docs: complete, and true to what the API does."""

import re
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from gajufreight_api import booking_models, relay_routes
from gajufreight_api.main import create_app
from gajufreight_api.settings import DemoSettings, Deployment

SOURCE = Path(__file__).parents[1] / "src" / "gajufreight_api"
SPEC = create_app(DemoSettings(deployment=Deployment("ct_x", 1))).openapi()
SCHEMAS = SPEC["components"]["schemas"]


OPERATIONS = {
    f"{method.upper()} {path}": operation
    for path, methods in SPEC["paths"].items()
    for method, operation in methods.items()
}
# What each endpoint can answer besides 200. A new endpoint must be added here.
STEP = {404, 409, 415, 422, 503}
REFUSALS = {
    "GET /health": set(),
    "GET /grids/{token}": {404, 409, 410, 422, 503},
    "POST /grids/{token}": {400, 404, 409, 410, 413, 422, 503},
    "GET /signing-requests/{request_id}": {404, 422},
    "GET /shipments": {503},
    "GET /companies": {503},
    "GET /shipments/{shipment_id}": {404, 422, 503},
    "POST /shipments": {400, 409, 415, 422, 503},
    "POST /shipments/{shipment_id}/quote": STEP,
    "POST /shipments/{shipment_id}/accept": STEP,
    "POST /shipments/{shipment_id}/book": STEP,
    "POST /shipments/{shipment_id}/confirm": STEP,
    "POST /shipments/{shipment_id}/scan-in": STEP | {400, 500},
    "POST /shipments/{shipment_id}/deliver": STEP | {400, 500},
    "GET /shipments/{shipment_id}/goods": {404, 422, 500, 503},
    "GET /shipments/{shipment_id}/fees": {404, 409, 422, 503},
}
POSTS = [name for name in OPERATIONS if name.startswith("POST")]


def content(described: dict[str, Any]) -> dict[str, Any]:
    found: dict[str, Any] = described["content"]["application/json"]
    return found


def test_the_page_and_its_spec_are_served() -> None:
    with TestClient(create_app()) as client:
        assert "swagger-ui" in client.get("/docs").text
        assert client.get("/openapi.json").status_code == 200


@pytest.mark.parametrize("name", OPERATIONS)
def test_every_endpoint_is_documented(name: str) -> None:
    operation = OPERATIONS[name]
    assert operation["description"]
    assert operation["tags"][0] in {tag["name"] for tag in SPEC["tags"]}
    for parameter in operation.get("parameters", []):
        assert parameter["description"], parameter["name"]
    for status, response in operation["responses"].items():
        if status != "200":
            model = "InvalidRequest" if status == "422" else "Refusal"
            schema = content(response)["schema"]
            assert schema == {"$ref": f"#/components/schemas/{model}"}


@pytest.mark.parametrize("name", SCHEMAS)
def test_every_field_is_documented(name: str) -> None:
    schema = SCHEMAS[name]
    assert schema["description"]
    fields = schema.get("properties", {}).items()
    assert [field for field, about in fields if "description" not in about] == []


@pytest.mark.parametrize("post", POSTS)
def test_every_post_can_be_tried_with_its_example(post: str) -> None:
    # Swagger sends JSON, which every booking step insists on, only if a body is shown.
    body = content(OPERATIONS[post]["requestBody"])
    if "$ref" not in body["schema"]:
        assert body["example"] == {}  # a step with nothing to send
        return
    name = body["schema"]["$ref"].rsplit("/", 1)[1]
    [example] = SCHEMAS[name]["examples"]
    models = {**vars(booking_models), **vars(relay_routes)}
    models[name].model_validate(example)


def test_every_endpoint_lists_the_statuses_it_can_answer() -> None:
    listed = {
        name: {int(status) for status in operation["responses"]} - {200}
        for name, operation in OPERATIONS.items()
    }
    assert listed == REFUSALS


def test_every_refusal_code_is_explained_somewhere() -> None:
    source = "".join(file.read_text() for file in SOURCE.glob("*.py"))
    raised = set(
        re.findall(r'(?:ApiError\(|_refuse\([^"()]*|"code": )"([A-Z_]+)"', source)
    )
    assert {"NOT_AGREED", "WRONG_ANSWER", "BAD_REQUEST", "CHAIN_UNAVAILABLE"} <= raised
    listed = " ".join(
        response["description"]
        for operation in OPERATIONS.values()
        for response in operation["responses"].values()
    )
    assert {code for code in raised if f"`{code}`" not in listed} == set()
