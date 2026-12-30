from pathlib import Path

import pytest

from gajufreight_api.settings import DemoSettings, Deployment, demo_settings
from gajufreight_chain.networks import TESTNET

MANIFEST = Path(__file__).parents[3] / "contracts" / "deployments" / "testnet.json"
ON = {"DEMO_MODE": "1", "DEPLOYMENT_FILE": str(MANIFEST)}
PLATFORM = Deployment("ct_ffTSGbokg8H6PmX6hTqsp1ESUPDcxGVMcYWZx5SfkibKMW6MP", 524718)


@pytest.mark.parametrize("environ", [{}, {"DEMO_MODE": "0"}, {"DEMO_MODE": "true"}])
def test_the_demo_is_off_unless_asked_for(environ: dict[str, str]) -> None:
    assert demo_settings(environ) is None


def test_defaults() -> None:
    settings = demo_settings({**ON})
    assert settings == DemoSettings(deployment=PLATFORM)


@pytest.mark.parametrize("node", ["http://n:1", "http://n:1/", "http://n:1/v3"])
def test_reads_the_environment_and_stays_on_testnet(node: str) -> None:
    settings = demo_settings(
        {
            **ON,
            "NODE_URL": node,
            "TX_BUILDER_URL": "http://b:2",
            "PUBLIC_URL": "https://demo.example",
            "DATA_DIR": "/data",
        }
    )
    assert settings is not None
    assert settings.network.node_url == "http://n:1/v3"
    assert settings.network.network_id == TESTNET.network_id
    assert settings.tx_builder_url == "http://b:2"
    assert settings.public_url == "https://demo.example"
    assert settings.data_dir == Path("/data")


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
        DemoSettings(deployment=PLATFORM, public_url=url)


def test_a_deployment_for_another_network_is_refused(tmp_path: Path) -> None:
    manifest = tmp_path / "mainnet.json"
    manifest.write_text('{"network_id": "groot.mainnet", "contracts": {}}')
    with pytest.raises(ValueError, match=r"not a groot\.testnet deployment"):
        demo_settings({**ON, "DEPLOYMENT_FILE": str(manifest)})
