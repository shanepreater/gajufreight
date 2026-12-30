"""What the API's documentation at /docs needs beyond the endpoints themselves."""

from typing import Any

from pydantic import BaseModel, ConfigDict

DESCRIPTION = """
Builds each step of a shipment as an unsigned transaction. A wallet signs it; this API
never holds a key.

**How a step works:** post to it, open the `link` in the answer with a wallet, and
follow `/signing-requests/{id}` until it is `final`, `replaced`, `expired` or
`rejected`. Only `final` with `succeeded: true` means it worked; `succeeded: false`
means the contract refused it.

- **Amounts** are puck, as text: 1 Gaju is 1000000000000000000 (10^18) puck.
- **Deadlines** are key-block heights. A key block takes about 3 minutes.
- **Refusals** are `{"code": "…"}`. Codes are stable; apps put them into words.
"""
TAGS = [
    {"name": "booking", "description": "The steps from quote to delivery."},
    {"name": "signing", "description": "Hands transactions to wallets, one at a time."},
    {"name": "shipments", "description": "Every shipment, as the chain records it."},
    {"name": "companies", "description": "Who is behind each account."},
    {"name": "ops", "description": "Whether the service is running."},
]


INVALID = {422: "`BAD_REQUEST`: a value is missing or wrong"}
# Shown so that Swagger's "Try it out" sends JSON, which every booking step insists on.
NO_BODY: dict[str, Any] = {
    "requestBody": {
        "content": {"application/json": {"schema": {"type": "object"}, "example": {}}}
    }
}


class Documented(BaseModel):
    """A model whose fields are described by the text under each one."""

    model_config = ConfigDict(use_attribute_docstrings=True)


class Refusal(Documented):
    """Why the API said no."""

    code: str
    """A stable code, listed with the response that returns it."""


class InvalidRequest(Refusal):
    """A body the API can't use."""

    fields: list[str]
    """Where the mistakes are, such as `consignment.units.0.count`."""


def refusals(reasons: dict[int, str]) -> dict[int | str, dict[str, Any]]:
    """Describe an endpoint's refusals by HTTP status."""
    return {
        status: {
            "model": InvalidRequest if status == 422 else Refusal,
            "description": reason,
        }
        for status, reason in reasons.items()
    }
