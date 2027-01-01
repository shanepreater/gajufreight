"""The JSON-over-HTTP plumbing the node and tx-builder clients share.

One place decides how a request fails: a timeout or refused connection, a body that
isn't JSON, an error status, or an unexpected shape all raise the client's own error,
so callers never handle ``httpx2`` or ``pydantic`` exceptions themselves.
"""

from types import TracebackType
from typing import Self

import httpx2
from pydantic import BaseModel, ValidationError

MAX_DIGITS = 80  # a 256-bit number has up to 78, and maybe a sign


class ServiceError(Exception):
    """A service refused a request or answered with something unusable.

    ``status_code`` is 0 when the request never got an answer.
    """

    service = "service"

    def __init__(self, path: str, status_code: int, reason: str) -> None:
        """Record which request failed and why."""
        super().__init__(f"{self.service} {path}: HTTP {status_code}: {reason}")
        self.path = path
        self.status_code = status_code
        self.reason = reason


class JsonClient:
    """Sends JSON requests to one service; subclasses name their ``error`` type."""

    error: type[ServiceError] = ServiceError

    def __init__(
        self, base_url: str, http: httpx2.Client | None, timeout: float
    ) -> None:
        """Talk to ``base_url``; pass ``http`` to supply a transport."""
        self._base_url = base_url.rstrip("/")
        self._http = http or httpx2.Client(timeout=timeout)

    def __enter__(self) -> Self:
        """Use the client as a context manager so connections are closed."""
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        """Close the underlying connections."""
        self.close()

    def close(self) -> None:
        """Close the underlying connections."""
        self._http.close()

    def _request(
        self, method: str, path: str, body: object = None
    ) -> tuple[int, object]:
        """Send a request; return its status and decoded JSON body."""
        try:
            response = self._http.request(method, f"{self._base_url}{path}", json=body)
        except httpx2.RequestError as error:
            raise self.error(path, 0, str(error) or type(error).__name__) from error
        status = response.status_code
        try:
            payload = response.json(parse_int=_whole_number)
        except (ValueError, RecursionError) as error:
            raise self.error(path, status, "response is not JSON") from error
        if status >= 400:
            raise self.error(path, status, _reason(payload))
        return status, payload

    def _object(
        self, method: str, path: str, body: object = None
    ) -> tuple[int, dict[str, object]]:
        """Send a request whose answer must be a JSON object."""
        status, payload = self._request(method, path, body)
        if not isinstance(payload, dict):
            raise self.error(path, status, "unexpected response")
        return status, payload

    def _model[M: BaseModel](
        self, model: type[M], method: str, path: str, body: object = None
    ) -> M:
        """Send a request and validate its JSON object as ``model``."""
        status, payload = self._object(method, path, body)
        return self._validate(model, payload, path, status)

    def _validate[M: BaseModel](
        self, model: type[M], payload: object, path: str, status: int
    ) -> M:
        """Validate one decoded value as ``model``, or raise this client's error."""
        try:
            return model.model_validate(payload)
        except ValidationError as error:
            # The body may be large or hostile: report only how many fields failed.
            reason = f"unexpected response shape ({error.error_count()} field errors)"
            raise self.error(path, status, reason) from None


def _whole_number(digits: str) -> int | str:
    """Read an integer, leaving one no amount or height could reach as text.

    Python refuses to parse more than 4,300 digits, and anyone can put one in a
    transaction: it must not make the whole answer unreadable.
    """
    return int(digits) if len(digits) <= MAX_DIGITS else digits


def _reason(payload: object) -> str:
    """Return why, on one short line: it goes in our logs, and we didn't write it.

    The node says ``reason``; the tx-builder says ``error``.
    """
    if isinstance(payload, dict):
        for key in ("reason", "error"):
            if key in payload:
                words = " ".join(str(payload[key])[:200].split())
                return "".join(c for c in words if c.isprintable())
    return "unexpected response"
