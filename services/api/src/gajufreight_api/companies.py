"""Companies: who is behind each wallet (ADR 0009). The chain only knows addresses.

This is the start of the organisations feature (#83): sign-up, members and verification
add to this table. The demo's companies are ordinary rows in it.
"""

from pathlib import Path
from typing import Literal
from uuid import UUID

from pydantic import ConfigDict, TypeAdapter
from sqlalchemy import (
    ARRAY,
    URL,
    Column,
    Engine,
    MetaData,
    Table,
    Text,
    Uuid,
    create_engine,
    delete,
    insert,
    select,
)

from gajufreight_api.api_docs import Documented

# Every table the API owns. The indexer owns the ``read`` schema (ADR 0013).
METADATA = MetaData(schema="app")
COMPANY = Table(
    "company",
    METADATA,
    Column("id", Uuid, primary_key=True),
    Column("name", Text, nullable=False),
    Column("country", Text, nullable=False),
    Column("kinds", ARRAY(Text), nullable=False),
    Column("place", Text),
    Column("address", Text),
    Column("wallet", Text, unique=True),
)


def open_database(url: URL) -> Engine:
    """Return a pool that replaces dropped connections and gives up after 3 seconds."""
    return create_engine(url, pool_pre_ping=True, connect_args={"connect_timeout": 3})


class Company(Documented):
    """A company that can take part in a shipment."""

    model_config = ConfigDict(extra="forbid", from_attributes=True)

    id: UUID
    """Company's id."""
    name: str
    """Name to show."""
    country: str
    """Country, as two letters (ISO 3166)."""
    kinds: list[
        Literal["shipper", "forwarder", "port", "delivery", "consignee", "arbiter"]
    ]
    """What it does."""
    place: str | None
    """Where it works, as a UN/LOCODE, if it is tied to one place."""
    address: str | None
    """Where goods for it are delivered."""
    wallet: str | None
    """Account it signs with. Null if it can't be asked to sign."""


class Companies:
    """The companies in the app database."""

    def __init__(self, engine: Engine) -> None:
        """Use ``engine``, which connects only when first asked for something."""
        self._engine = engine

    def all(self) -> list[Company]:
        """Return every company, by name."""
        with self._engine.connect() as connection:
            rows = connection.execute(select(COMPANY).order_by(COMPANY.c.name))
            return [Company.model_validate(row) for row in rows]

    def load(self, file: Path) -> int:
        """Put a file's companies in place of the same ones here, all or none."""
        companies = TypeAdapter(list[Company]).validate_json(file.read_bytes())
        rows = [company.model_dump() for company in companies]
        with self._engine.begin() as connection:
            # Replaced, not updated one by one: two may have swapped wallets.
            ids = [row["id"] for row in rows]
            connection.execute(delete(COMPANY).where(COMPANY.c.id.in_(ids)))
            if rows:  # given none, SQLAlchemy would insert one blank row
                connection.execute(insert(COMPANY), rows)
        return len(rows)
