"""Prepares the app database: ``python -m gajufreight_api.admin migrate``.

``load-demo <file>`` then adds the demo's fictional companies. It refuses unless the
testnet demo is switched on, so they can't reach a live system by mistake.
"""

import argparse
import os
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import Engine, create_engine

from gajufreight_api.companies import Companies
from gajufreight_api.settings import database_url, demo_settings


def migrate(engine: Engine) -> None:
    """Bring the ``app`` schema up to date."""
    config = Config()
    config.set_main_option("script_location", "gajufreight_api:migrations")
    with engine.begin() as connection:
        config.attributes["connection"] = connection
        command.upgrade(config, "head")


def main() -> None:
    """Run one command."""
    parser = argparse.ArgumentParser(prog="gajufreight_api.admin", description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("migrate", help="create or update the tables")
    load = commands.add_parser("load-demo", help="add the demo's companies")
    load.add_argument("file", type=Path)
    arguments = parser.parse_args()

    if arguments.command == "load-demo" and demo_settings(os.environ) is None:
        parser.error("load-demo needs DEMO_MODE=1: these companies are fictional")
    engine = create_engine(database_url(os.environ))
    if arguments.command == "migrate":
        migrate(engine)
        print("app database is up to date")
    else:
        print(f"loaded {Companies(engine).load(arguments.file)} demo companies")
    engine.dispose()


if __name__ == "__main__":
    main()
