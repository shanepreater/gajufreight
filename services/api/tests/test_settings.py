import pytest

from gajufreight_api.settings import DemoSettings, demo_settings
from gajufreight_chain.networks import TESTNET


@pytest.mark.parametrize("environ", [{}, {"DEMO_MODE": "0"}, {"DEMO_MODE": "true"}])
def test_the_demo_is_off_unless_asked_for(environ: dict[str, str]) -> None:
    assert demo_settings(environ) is None


def test_defaults() -> None:
    assert demo_settings({"DEMO_MODE": "1"}) == DemoSettings()


@pytest.mark.parametrize("node", ["http://n:1", "http://n:1/", "http://n:1/v3"])
def test_reads_the_environment_and_stays_on_testnet(node: str) -> None:
    settings = demo_settings(
        {
            "DEMO_MODE": "1",
            "NODE_URL": node,
            "TX_BUILDER_URL": "http://b:2",
            "PUBLIC_URL": "https://demo.example",
        }
    )
    assert settings is not None
    assert settings.network.node_url == "http://n:1/v3"
    assert settings.network.network_id == TESTNET.network_id
    assert settings.tx_builder_url == "http://b:2"
    assert settings.public_url == "https://demo.example"


@pytest.mark.parametrize(
    "url",
    [
        "http://demo.example",
        "http://192.168.1.5:8000",
        "ftp://localhost",
        "x",
        "https://",
    ],
)
def test_wallet_links_need_https_except_on_this_machine(url: str) -> None:
    with pytest.raises(ValueError, match="PUBLIC_URL"):
        DemoSettings(public_url=url)
