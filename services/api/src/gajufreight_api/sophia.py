"""Writes values as Sophia literals, the form the tx-builder takes arguments in.

What people type ends up inside these literals, so text that could close a string and
start something else is refused here, whatever the request models already checked.
"""

import hashlib
import re
from collections.abc import Mapping

ADDRESS = r"^(ak|ct)_[1-9A-HJ-NP-Za-km-z]{30,60}$"
HASH = r"^#[0-9a-f]{64}$"
BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
TEXT = r"^[A-Za-z0-9][A-Za-z0-9 _-]{0,31}$"  # places, stages and codes


class Literal(str):
    """Text that is already a Sophia literal."""

    __slots__ = ()


def address(value: str) -> Literal:
    """Return an ``ak_…`` or ``ct_…`` address as a literal."""
    return _checked(ADDRESS, value)


def is_account(value: str) -> bool:
    """Tell a real account address from a mistyped one, by its checksum."""
    if not (value.startswith("ak_") and re.fullmatch(ADDRESS, value)):
        return False
    number = 0
    for character in value.removeprefix("ak_"):
        number = number * 58 + BASE58.index(character)
    if number >= 1 << 36 * 8:
        return False
    body = number.to_bytes(36)  # the 32-byte key, then 4 bytes of checksum
    checksum = hashlib.sha256(hashlib.sha256(body[:32]).digest()).digest()[:4]
    # Each leading zero byte is written as one "1", so an extra "1" is a mistake too.
    ones = len(value) - len("ak_") - len(value.removeprefix("ak_").lstrip("1"))
    zeros = len(body) - len(body.lstrip(b"\0"))
    return body[32:] == checksum and ones == zeros


def digest(value: str) -> Literal:
    """Return a ``#…`` hash as a literal."""
    return _checked(HASH, value)


def some(value: object) -> Literal:
    """Return an option: ``None``, or ``Some`` of the value."""
    return Literal("None" if value is None else f"Some({sophia(value)})")


def sophia(value: object) -> str:
    """Write records from mappings, and lists, tuples, whole numbers and text."""
    match value:
        case Literal():
            return value
        case bool():
            return str(value).lower()
        case int():
            return str(value)
        case str():
            return f'"{_checked(TEXT, value)}"'
        case Mapping():
            fields = ", ".join(f"{name} = {sophia(v)}" for name, v in value.items())
            return f"{{{fields}}}"
        case list():
            return f"[{', '.join(map(sophia, value))}]"
        case tuple():
            return f"({', '.join(map(sophia, value))})"
    raise TypeError(f"no Sophia literal for {type(value).__name__}")


def _checked(pattern: str, value: str) -> Literal:
    if not re.fullmatch(pattern, value):
        raise ValueError(f"not a Sophia literal: {value!r}")
    return Literal(value)
