"""What stays off the chain: goods, evidence and delivery codes (hard rule 4).

The demo keeps them in a folder on this machine. The evidence store (#80) replaces it.
"""

import hashlib
import json
import secrets
import threading
from pathlib import Path

from pydantic import BaseModel

from gajufreight_api.api_docs import Documented
from gajufreight_api.errors import ApiError

MAX_WRONG_CODES = 5  # ADR 0006


class Package(Documented):
    """One package, by the id on its label."""

    id: str
    """Number on its label, such as `P1`."""
    contents: str
    """What is in it."""


class Manifest(Documented):
    """What is being moved, and where to. Only its hash is public."""

    packages: list[Package]
    """Every package in the shipment."""
    deliver_to: str
    """Delivery name and address."""


class Goods(Manifest):
    """The off-chain details of a shipment, with its delivery code once booked."""

    delivery_code: str | None
    """Six digits the customer gives the driver; null until it is booked."""


class Job(BaseModel):
    """The off-chain side of one shipment, found by the job hash its quote carries."""

    manifest: str  # the document's hash
    delivery_code: str | None = None  # from booking on
    wrong_codes: int = 0


class Documents:
    """A folder of write-once documents, each named by the hash that goes on-chain."""

    def __init__(self, folder: Path) -> None:
        """Keep everything under ``folder``, creating it if needed."""
        self._folder = folder
        self._lock = threading.Lock()  # for a job, which changes
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        if folder.stat().st_mode & 0o077:
            raise PermissionError(f"others can open {folder}: chmod 700 it first")
        (folder / "jobs").mkdir(exist_ok=True)

    def put(self, document: dict[str, object]) -> str:
        """Store a document and return its hash.

        The salt stops anyone guessing what is behind a hash they can read on-chain.
        """
        salted = {**document, "salt": secrets.token_hex(16)}
        body = json.dumps(salted, ensure_ascii=False, sort_keys=True).encode()
        found = _hash(body)
        with (self._folder / _name(found)).open("xb") as file:
            file.write(body)
        return found

    def get(self, wanted: str) -> dict[str, object]:
        """Return a document, checked against its hash."""
        try:
            body = (self._folder / _name(wanted)).read_bytes()
        except FileNotFoundError:
            raise ApiError("UNKNOWN_DOCUMENT", 404) from None
        if _hash(body) != wanted:
            raise ApiError("ALTERED_DOCUMENT", 500)
        document: dict[str, object] = json.loads(body)
        return document

    def add_job(self, job_hash: str, manifest: str) -> None:
        """Remember which goods a job hash stands for."""
        with self._lock:
            self._save(job_hash, Job(manifest=manifest))

    def job(self, job_hash: str) -> Job:
        """Return the job behind a hash; one requested elsewhere isn't known here."""
        try:
            return Job.model_validate_json(self._job_file(job_hash).read_bytes())
        except FileNotFoundError:
            raise ApiError("UNKNOWN_DOCUMENT", 404) from None

    def give_delivery_code(self, job_hash: str) -> None:
        """Choose the code the customer gives the driver, once per job."""
        with self._lock:
            job = self.job(job_hash)
            if job.delivery_code is None:
                job.delivery_code = f"{secrets.randbelow(10**6):06}"
                self._save(job_hash, job)

    def check_delivery_code(self, job_hash: str, code: str) -> None:
        """Refuse a wrong code, and any code after five wrong ones."""
        with self._lock:
            job = self.job(job_hash)
            if job.wrong_codes >= MAX_WRONG_CODES:
                raise ApiError("DELIVERY_CODE_LOCKED", 409)
            if job.delivery_code is None or not secrets.compare_digest(
                job.delivery_code, code
            ):
                job.wrong_codes += 1
                self._save(job_hash, job)
                raise ApiError("WRONG_DELIVERY_CODE", 400)

    def _save(self, job_hash: str, job: Job) -> None:
        """Replace a job in one step, so a crash can't leave half of it."""
        file = self._job_file(job_hash)
        draft = file.with_suffix(".new")
        draft.write_text(job.model_dump_json())
        draft.replace(file)

    def _job_file(self, job_hash: str) -> Path:
        return self._folder / "jobs" / _name(job_hash)


def _hash(body: bytes) -> str:
    return "#" + hashlib.blake2b(body, digest_size=32).hexdigest()


def _name(document_hash: str) -> str:
    """Return a file name; only hex gets this far, never a path."""
    return f"{bytes.fromhex(document_hash.removeprefix('#')).hex()}.json"
