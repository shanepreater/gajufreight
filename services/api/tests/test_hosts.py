"""The demo has no sign-in, so it answers only to its own names (DNS rebinding)."""

from dataclasses import replace

import pytest
from fastapi.testclient import TestClient

from gajufreight_api.main import create_app

from .conftest import DEMO

PUBLIC = replace(DEMO, public_url="https://demo.example")


@pytest.mark.parametrize(
    ("host", "status"),
    [
        ("localhost:3000", 200),  # through the dashboard's proxy
        ("127.0.0.1:8000", 200),
        ("demo.example", 200),
        ("evil.example", 400),
        ("localhost.evil.example", 400),
        ("", 400),
    ],
)
def test_answers_only_to_its_own_names(host: str, status: int) -> None:
    client = TestClient(create_app(PUBLIC))
    assert client.get("/health", headers={"host": host}).status_code == status
