"""The documentation at /docs: complete, and true to what the API does."""

import re
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from gajufreight_api import booking_models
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
    assert operation["summary"]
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
        assert "example" in body
        return
    name = body["schema"]["$ref"].rsplit("/", 1)[1]
    [example] = SCHEMAS[name]["examples"]
    getattr(booking_models, name).model_validate(example)


def test_every_refusal_is_listed() -> None:
    source = "".join(file.read_text() for file in SOURCE.glob("*.py"))
    raised = set(re.findall(r'(?:ApiError|_refuse)\([^"()]*"([A-Z_]+)"', source))
    assert {"NOT_AGREED", "BAD_SCHEDULE", "WRONG_ANSWER"} <= raised
    listed = " ".join(
        response["description"]
        for operation in OPERATIONS.values()
        for response in operation["responses"].values()
    )
    assert {code for code in raised if f"`{code}`" not in listed} == set()
