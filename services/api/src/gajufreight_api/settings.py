"""What the testnet demo needs from the environment.

The demo has no sign-in yet, so its endpoints exist only when ``DEMO_MODE=1`` and only
ever talk to testnet: a deployment that doesn't ask for them doesn't get them.
"""

import json
from collections.abc import Mapping
from dataclasses import dataclass, replace
from pathlib import Path
from urllib.parse import urlsplit

from sqlalchemy import URL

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


def database_url(environ: Mapping[str, str]) -> URL:
    """Return where the app database is. The local stack sets all of these."""
    return URL.create(
        "postgresql+psycopg",
        host=environ.get("DB_HOST", "127.0.0.1"),
        port=int(environ.get("DB_PORT", "5432")),
        database=environ.get("DB_NAME", "gajufreight"),
        username=environ.get("DB_USER", "gf_api"),
        password=environ.get("DB_PASSWORD"),
    )


@dataclass(frozen=True)
class DemoSettings:
    """Where the demo's node and tx-builder are, and the address wallets reach us at."""

    deployment: Deployment
    database: URL = database_url({})  # noqa: RUF009 (immutable)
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

    @property
    def allowed_hosts(self) -> list[str]:
        """The names a request may use for us: this machine's, and the public one."""
        return sorted(LOCAL_HOSTS | {str(urlsplit(self.public_url).hostname)})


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
        database=database_url(environ),
        network=network,
        tx_builder_url=environ.get("TX_BUILDER_URL", DemoSettings.tx_builder_url),
        public_url=environ.get("PUBLIC_URL", DemoSettings.public_url),
        data_dir=Path(environ.get("DATA_DIR", DemoSettings.data_dir)),
    )
