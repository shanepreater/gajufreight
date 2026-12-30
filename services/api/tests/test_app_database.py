"""The migrations and the demo companies, against a real Postgres set up as ours is."""

import json
import re
import subprocess
import sys
import time
from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.exc import IntegrityError, OperationalError

from gajufreight_api import admin
from gajufreight_api.companies import METADATA, Companies, open_database
from gajufreight_api.settings import database_url

pytestmark = pytest.mark.integration
ROOT = Path(__file__).parents[3]
DATASET = ROOT / "demo" / "companies.json"
LOCAL = ROOT / "infra" / "local"


def docker(*arguments: str) -> str:
    run = subprocess.run(  # noqa: S603 (our own arguments)
        ["docker", *arguments],  # noqa: S607
        check=True,
        capture_output=True,
        text=True,
    )
    return run.stdout.strip()


@pytest.fixture(scope="module")
def settings() -> Iterator[dict[str, str]]:
    """Start the local stack's Postgres, with its own roles and schemas."""
    compose = (LOCAL / "compose.yaml").read_text()
    [image] = re.findall(r"image: (postgres:\S+)", compose)
    roles = LOCAL / "postgres" / "init-roles.sh"
    passwords = ["POSTGRES_PASSWORD", "API_DB_PASSWORD", "INDEXER_DB_PASSWORD"]
    container = docker(
        *("run", "--rm", "--detach", "--publish", "127.0.0.1::5432"),
        *("--volume", f"{roles}:/docker-entrypoint-initdb.d/init-roles.sh:ro"),
        *("--env", "POSTGRES_DB=gajufreight"),
        *(part for name in passwords for part in ("--env", f"{name}=test")),
        image,
    )
    try:
        port = docker("port", container, "5432/tcp").rsplit(":", 1)[1]
        settings = {"DB_PORT": port, "DB_PASSWORD": "test"}
        wait_for(create_engine(database_url(settings)))
        yield settings
    finally:
        docker("rm", "--force", container)


def wait_for(engine: Engine) -> None:
    for _ in range(150):
        try:
            with engine.connect():
                break
        except OperationalError:
            time.sleep(0.2)  # a real server starting, not a rule under test
    engine.dispose()


@pytest.fixture
def engine(settings: dict[str, str]) -> Iterator[Engine]:
    engine = create_engine(database_url(settings))
    admin.migrate(engine)
    with engine.begin() as connection:
        connection.execute(text("TRUNCATE app.company"))
    yield engine
    engine.dispose()


def test_the_migrations_match_the_tables_the_code_uses(engine: Engine) -> None:
    admin.migrate(engine)  # again: nothing left to do
    with engine.connect() as connection:
        context = MigrationContext.configure(
            connection,
            opts={
                "include_schemas": True,
                "include_name": lambda name, kind, _: kind != "schema" or name == "app",
                "version_table_schema": "app",
            },
        )
        assert compare_metadata(context, METADATA) == []


def test_loading_the_demo_twice_changes_nothing(
    engine: Engine, settings: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    for name, value in {**settings, "DEMO_MODE": "1"}.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setattr(sys, "argv", ["admin", "load-demo", str(DATASET)])
    monkeypatch.chdir(ROOT)
    admin.main()
    once = Companies(engine).all()
    admin.main()
    assert Companies(engine).all() == once
    assert [str(company.id) for company in once] == [
        row["id"]
        for row in sorted(json.loads(DATASET.read_bytes()), key=lambda row: row["name"])
    ]


def test_two_companies_can_swap_wallets(engine: Engine, tmp_path: Path) -> None:
    companies = Companies(engine)
    companies.load(DATASET)
    rows = json.loads(DATASET.read_bytes())
    rows[0]["wallet"], rows[1]["wallet"] = rows[1]["wallet"], rows[0]["wallet"]
    swapped = tmp_path / "swapped.json"
    swapped.write_text(json.dumps(rows))
    companies.load(swapped)
    found = {str(company.id): company.wallet for company in companies.all()}
    assert found == {row["id"]: row["wallet"] for row in rows}


def test_a_wallet_used_twice_loads_nothing(engine: Engine, tmp_path: Path) -> None:
    companies = Companies(engine)
    companies.load(DATASET)
    before = companies.all()
    rows = json.loads(DATASET.read_bytes())
    rows[0]["name"], rows[0]["wallet"] = "Changed", rows[1]["wallet"]
    clash = tmp_path / "clash.json"
    clash.write_text(json.dumps(rows))
    with pytest.raises(IntegrityError):
        companies.load(clash)
    assert companies.all() == before


def test_a_dropped_connection_is_replaced(
    engine: Engine, settings: dict[str, str]
) -> None:
    ours = open_database(database_url(settings))
    companies = Companies(ours)
    companies.all()
    with engine.connect() as other:
        other.execute(
            text(
                "SELECT pg_terminate_backend(pid) FROM pg_stat_activity"
                " WHERE usename = current_user AND pid <> pg_backend_pid()"
            )
        )
    assert companies.all() == []
    ours.dispose()


def test_an_empty_file_loads_nothing(engine: Engine, tmp_path: Path) -> None:
    empty = tmp_path / "empty.json"
    empty.write_text("[]")
    assert Companies(engine).load(empty) == 0
    assert Companies(engine).all() == []
