"""The companies endpoint and the demo's own dataset, without a database."""

import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from pydantic import TypeAdapter, ValidationError
from sqlalchemy import create_engine

from gajufreight_api import admin
from gajufreight_api.companies import Companies, Company
from gajufreight_api.main import create_app
from gajufreight_api.settings import database_url
from gajufreight_api.sophia import is_account

from .conftest import DEMO

DATASET = Path(__file__).parents[3] / "demo" / "companies.json"
COMPANIES = TypeAdapter(list[Company]).validate_json(DATASET.read_bytes())


class FakeCompanies(Companies):
    def __init__(self) -> None:
        """Need no database."""

    def all(self) -> list[Company]:
        return COMPANIES


def test_lists_the_companies() -> None:
    app = create_app(DEMO)
    with TestClient(app, base_url=DEMO.public_url) as client:
        app.state.companies = FakeCompanies()
        listed = client.get("/companies").json()
    assert listed[0]["name"] == "Aroha Home Goods"
    assert len(listed) == len(COMPANIES)


def test_says_so_when_the_database_is_down() -> None:
    app = create_app(DEMO)
    with TestClient(app, base_url=DEMO.public_url) as client:
        down = database_url({"DB_PORT": "9"})
        app.state.companies = Companies(create_engine(down))
        answer = client.get("/companies")
    assert (answer.status_code, answer.json()) == (
        503,
        {"code": "DATABASE_UNAVAILABLE"},
    )


def test_the_dataset_has_real_wallets_each_used_once() -> None:
    wallets = [company.wallet for company in COMPANIES if company.wallet]
    assert [wallet for wallet in wallets if not is_account(wallet)] == []
    assert len(set(wallets)) == len(wallets)
    assert len({company.id for company in COMPANIES}) == len(COMPANIES)


def test_the_dataset_covers_everyone_a_shipment_needs() -> None:
    can_sign = [
        kind for company in COMPANIES if company.wallet for kind in company.kinds
    ]
    assert {"shipper", "forwarder", "delivery"} <= set(can_sign)
    assert (can_sign.count("port"), can_sign.count("arbiter")) == (2, 3)


def test_refuses_a_file_with_an_unknown_kind(tmp_path: Path) -> None:
    file = tmp_path / "bad.json"
    file.write_text(DATASET.read_text().replace('"shipper"', '"pirate"'))
    with pytest.raises(ValidationError, match="kinds"):
        Companies(create_engine(database_url({}))).load(file)


@pytest.mark.parametrize("mode", ["", "0"])
def test_demo_companies_are_refused_outside_the_demo(
    mode: str, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("DEMO_MODE", mode)
    monkeypatch.setattr(sys, "argv", ["admin", "load-demo", str(DATASET)])
    with pytest.raises(SystemExit) as stopped:
        admin.main()
    assert stopped.value.code == 2
    assert "needs DEMO_MODE=1" in capsys.readouterr().err
