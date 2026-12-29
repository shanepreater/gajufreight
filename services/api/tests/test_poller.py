import logging
import threading

import pytest

from gajufreight_api import poller
from gajufreight_api.poller import Poller
from gajufreight_chain.node import NodeError


@pytest.mark.parametrize("error", [NodeError("/status", 0, "down"), KeyError("bug")])
def test_a_failed_step_is_logged_and_tried_again(
    error: Exception, caplog: pytest.LogCaptureFixture
) -> None:
    calls = 0
    recovered = threading.Event()

    def step() -> None:
        nonlocal calls
        calls += 1
        if calls == 1:
            raise error
        recovered.set()

    with caplog.at_level(logging.WARNING), Poller("test", step, 0.001):
        assert recovered.wait(5)
    assert "trying again" in caplog.text


def test_leaving_stops_it() -> None:
    ran = threading.Event()
    with Poller("test-stop", ran.set, 60):
        assert ran.wait(5)
    assert "test-stop" not in {thread.name for thread in threading.enumerate()}


def test_a_step_with_more_to_do_is_followed_at_once_and_can_be_stopped() -> None:
    steps = 0
    several = threading.Event()

    def step() -> bool:
        nonlocal steps
        steps += 1
        if steps == 3:
            several.set()
        return True

    with Poller("test-busy", step, 60):
        assert several.wait(5)


def test_stopping_does_not_wait_for_a_stuck_step(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(poller, "STOP_SECONDS", 0.01)
    started, release = threading.Event(), threading.Event()

    def stuck() -> None:
        started.set()
        release.wait(5)

    with Poller("test-stuck", stuck, 60):
        assert started.wait(5)
    assert "test-stuck" in {thread.name for thread in threading.enumerate()}
    release.set()
