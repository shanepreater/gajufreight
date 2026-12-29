"""What the testnet demo needs from the environment.

The demo has no sign-in yet, so its endpoints exist only when ``DEMO_MODE=1`` and only
ever talk to testnet: a deployment that doesn't ask for them doesn't get them.
"""

import json
from collections.abc import Mapping
from dataclasses import dataclass, replace
from pathlib import Path
from urllib.parse import urlsplit

from gajufreight_chain.networks import TESTNET, Network
from gajufreight_chain.tx_builder import DEFAULT_URL

LOCAL_HOSTS = {"localhost", "127.0.0.1"}
DEPLOYMENT_FILE = "contracts/deployments/testnet.json"  # from the repo root


@dataclass(frozen=True)
class Deployment:
    """The platform to follow, and the height it was created at."""

    platform: str
    height: int

    @classmethod
    def read(cls, path: Path, network: Network) -> Deployment:
        """Read a deployment manifest, refusing one for another network."""
        manifest = json.loads(path.read_text())
        if manifest["network_id"] != network.network_id:
            raise ValueError(f"{path} is not a {network.network_id} deployment")
        platform = manifest["contracts"]["platform"]
        return cls(platform=platform["address"], height=platform["height"])


@dataclass(frozen=True)
class DemoSettings:
    """Where the demo's node and tx-builder are, and the address wallets reach us at."""

    deployment: Deployment
    network: Network = TESTNET
    tx_builder_url: str = DEFAULT_URL
    public_url: str = "http://localhost:8000"
    data_dir: Path = Path(".data")  # goods, evidence and delivery codes

    def __post_init__(self) -> None:
        """Refuse plain HTTP except on this machine (threat model T5)."""
        url = urlsplit(self.public_url)
        local = url.scheme == "http" and url.hostname in LOCAL_HOSTS
        if not url.hostname or not (url.scheme == "https" or local):
            raise ValueError("PUBLIC_URL must be https://<host>, or http on localhost")


def demo_settings(environ: Mapping[str, str]) -> DemoSettings | None:
    """Read the demo's settings, or None when the demo is off."""
    if environ.get("DEMO_MODE") != "1":
        return None
    network = TESTNET
    if node_url := environ.get("NODE_URL"):
        base = node_url.rstrip("/").removesuffix("/v3")
        network = replace(TESTNET, node_url=f"{base}/v3")
    manifest = Path(environ.get("DEPLOYMENT_FILE", DEPLOYMENT_FILE))
    return DemoSettings(
        deployment=Deployment.read(manifest, network),
        network=network,
        tx_builder_url=environ.get("TX_BUILDER_URL", DemoSettings.tx_builder_url),
        public_url=environ.get("PUBLIC_URL", DemoSettings.public_url),
        data_dir=Path(environ.get("DATA_DIR", DemoSettings.data_dir)),
    )
