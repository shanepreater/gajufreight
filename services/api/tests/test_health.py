"""Tests for the health endpoint and how the service starts."""

import subprocess
import sys

from fastapi.testclient import TestClient

from gajufreight_api import __version__
from gajufreight_api.main import create_app


def test_health_reports_ok_and_version() -> None:
    client = TestClient(create_app())

    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok", "version": __version__}


def test_unknown_route_returns_404() -> None:
    client = TestClient(create_app())

    assert client.get("/nope").status_code == 404


def test_health_rejects_non_get_methods() -> None:
    client = TestClient(create_app())

    assert client.post("/health").status_code == 405


def test_our_own_log_lines_are_kept_and_dated() -> None:
    # In a process of its own: pytest sets up logging first, as uvicorn doesn't.
    script = (
        "import logging, gajufreight_api.main\n"
        "logging.getLogger('gajufreight_api.relay').info('opened')\n"
        "logging.getLogger('httpx2').info('every request')\n"
    )
    done = subprocess.run(  # noqa: S603 (our own interpreter and script)
        [sys.executable, "-c", script],
        capture_output=True,
        text=True,
        check=True,
        env={},
    )
    assert "INFO gajufreight_api.relay: opened" in done.stderr
    assert done.stderr[:2] == "20"
    assert "every request" not in done.stderr
