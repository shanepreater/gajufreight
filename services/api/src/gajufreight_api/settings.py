"""What the testnet demo needs from the environment.

The demo has no sign-in yet, so its endpoints exist only when ``DEMO_MODE=1`` and only
ever talk to testnet: a deployment that doesn't ask for them doesn't get them.
"""

from collections.abc import Mapping
from dataclasses import dataclass, replace
from urllib.parse import urlsplit

from gajufreight_chain.networks import TESTNET, Network
from gajufreight_chain.tx_builder import DEFAULT_URL

LOCAL_HOSTS = {"localhost", "127.0.0.1"}


@dataclass(frozen=True)
class DemoSettings:
    """Where the demo's node and tx-builder are, and the address wallets reach us at."""

    network: Network = TESTNET
    tx_builder_url: str = DEFAULT_URL
    public_url: str = "http://localhost:8000"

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
    defaults = DemoSettings()
    node_url = environ.get("NODE_URL")
    network = (
        replace(TESTNET, node_url=f"{node_url.rstrip('/').removesuffix('/v3')}/v3")
        if node_url
        else TESTNET
    )
    return DemoSettings(
        network=network,
        tx_builder_url=environ.get("TX_BUILDER_URL", defaults.tx_builder_url),
        public_url=environ.get("PUBLIC_URL", defaults.public_url),
    )
