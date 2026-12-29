"""The one way the API refuses a request: a stable code and an HTTP status."""


class ApiError(Exception):
    """A refusal; callers match on ``code``, so it never changes."""

    def __init__(self, code: str, status: int) -> None:
        """Record the refusal's code and the HTTP status that suits it."""
        super().__init__(code)
        self.code = code
        self.status = status
