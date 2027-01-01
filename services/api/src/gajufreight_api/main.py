"""FastAPI application for the GajuFreight API.

The API builds unsigned transactions and ingests evidence. It never holds or
uses user keys (AGENTS.md, hard rule 1). Beyond health, only the testnet demo's
endpoints exist so far, and only when the demo is switched on.
"""

import logging
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import OperationalError
from starlette.middleware.trustedhost import TrustedHostMiddleware

from gajufreight_api import (
    __version__,
    booking_routes,
    company_routes,
    relay_routes,
    shipment_routes,
)
from gajufreight_api.api_docs import DESCRIPTION, TAGS, Documented
from gajufreight_api.bookings import Bookings
from gajufreight_api.chain_reader import ChainReader
from gajufreight_api.companies import Companies, open_database
from gajufreight_api.documents import Documents
from gajufreight_api.errors import ApiError
from gajufreight_api.poller import Poller
from gajufreight_api.relay import Relay
from gajufreight_api.settings import DemoSettings, demo_settings
from gajufreight_api.shipment_routes import ShipmentStore
from gajufreight_chain.http import ServiceError
from gajufreight_chain.node import NodeClient
from gajufreight_chain.tx_builder import TxBuilderClient

logger = logging.getLogger(__name__)

POLL_SECONDS = 3.0  # about a microblock


class Health(Documented):
    """Liveness response."""

    status: Literal["ok"]
    """Always `ok`."""
    version: str
    """API's version."""


def create_app(demo: DemoSettings | None = None) -> FastAPI:
    """Build the application. Use this in tests to get a fresh instance."""
    app = FastAPI(
        title="GajuFreight API",
        version=__version__,
        description=DESCRIPTION,
        openapi_tags=TAGS,
    )

    @app.get("/health", tags=["ops"])
    def health() -> Health:
        """Report that the service is running."""
        return Health(status="ok", version=__version__)

    @app.exception_handler(ApiError)
    def refused(_request: Request, error: ApiError) -> JSONResponse:
        return JSONResponse({"code": error.code}, status_code=error.status)

    @app.exception_handler(ServiceError)
    def unavailable(_request: Request, error: ServiceError) -> JSONResponse:
        # Which service, and why, is for our logs only. Never log the request's own
        # address: it can hold a wallet's link.
        logger.warning("chain unavailable: %s", error)
        return JSONResponse({"code": "CHAIN_UNAVAILABLE"}, status_code=503)

    @app.exception_handler(OperationalError)
    def no_database(_request: Request, error: OperationalError) -> JSONResponse:
        logger.warning("database unavailable: %s", error.orig)
        return JSONResponse({"code": "DATABASE_UNAVAILABLE"}, status_code=503)

    @app.exception_handler(RequestValidationError)
    def invalid(_request: Request, error: RequestValidationError) -> JSONResponse:
        # Where the mistakes are, so a form can point at them.
        fields = [".".join(map(str, e["loc"][1:])) for e in error.errors()]
        return JSONResponse({"code": "BAD_REQUEST", "fields": fields}, status_code=422)

    if demo is not None:
        _add_demo(app, demo)
    return app


def _add_demo(app: FastAPI, demo: DemoSettings) -> None:
    """Add the testnet demo's endpoints and the background work behind them."""

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        with (
            NodeClient(demo.network) as node,
            TxBuilderClient(demo.tx_builder_url) as tx_builder,
        ):
            relay = Relay(node, tx_builder, demo.public_url)
            app.state.relay = relay
            engine = open_database(demo.database)
            app.state.companies = Companies(engine)
            store = ShipmentStore()
            app.state.shipments = store
            platform = demo.deployment
            documents = Documents(demo.data_dir)
            app.state.bookings = Bookings(
                relay, tx_builder, store, documents, platform.platform
            )
            reader = ChainReader(node, tx_builder, platform.platform, platform.height)
            with (
                Poller("relay", relay.track, POLL_SECONDS),
                Poller("reader", lambda: reader.read(store.publish), POLL_SECONDS),
            ):
                yield
            engine.dispose()

    app.router.lifespan_context = lifespan
    # There is no sign-in, so a website that points its own name at this machine (DNS
    # rebinding) must not be able to call us from someone's browser.
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=demo.allowed_hosts)
    app.include_router(relay_routes.router)
    app.include_router(shipment_routes.router)
    app.include_router(booking_routes.router)
    app.include_router(company_routes.router)


# uvicorn sets up only its own logs. Other libraries keep to warnings: the HTTP client
# would log every request.
logging.basicConfig(format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logging.getLogger("gajufreight_api").setLevel(logging.INFO)

app = create_app(demo_settings(os.environ))
