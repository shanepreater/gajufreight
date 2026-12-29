"""Runs a step every few seconds in the background, for as long as the API runs."""

import logging
import threading
from collections.abc import Callable
from types import TracebackType
from typing import Self

from gajufreight_chain.http import ServiceError

logger = logging.getLogger(__name__)


class Poller:
    """Repeats ``step`` until closed. A failed step is logged and tried again.

    A step that returns True has more to do, so the next one follows at once.
    """

    def __init__(
        self, name: str, step: Callable[[], bool | None], seconds: float
    ) -> None:
        """Prepare to run ``step`` every ``seconds``; nothing runs until entered."""
        self._name = name
        self._step = step
        self._seconds = seconds
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, name=name, daemon=True)

    def __enter__(self) -> Self:
        """Start repeating the step."""
        self._thread.start()
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        """Stop, waiting for a step in progress to finish."""
        self._stop.set()
        self._thread.join()

    def _run(self) -> None:
        while not self._stop.is_set():
            try:
                if self._step():
                    continue
            except ServiceError as error:
                logger.warning("%s: %s; trying again", self._name, error)
            except Exception:
                # A fault in one pass must not silently end the tracking.
                logger.exception("%s failed; trying again", self._name)
            self._stop.wait(self._seconds)
