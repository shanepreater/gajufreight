import pytest

from gajufreight_api.sophia import Literal, address, digest, is_account, some, sophia

ACCOUNT = "ak_YpyBQTAAj5jh7ZVZJkhK57XRTr4nLVXSJfAbWN4RoNsSibu3L"


@pytest.mark.parametrize(
    ("value", "literal"),
    [
        (0, "0"),
        (10**30, "1" + "0" * 30),
        (True, "true"),
        (False, "false"),
        ("CNYTN", '"CNYTN"'),
        ("On board", '"On board"'),
        ([], "[]"),
        ([("CNYTN", 20), ("NLRTM", 30)], '[("CNYTN", 20), ("NLRTM", 30)]'),
        ({"price": 5, "at": [1, 2]}, "{price = 5, at = [1, 2]}"),
        (some(None), "None"),
        (some(7), "Some(7)"),
        (address(ACCOUNT), ACCOUNT),
        (digest("#" + "a" * 64), "#" + "a" * 64),
        (Literal("ScanIn"), "ScanIn"),
    ],
)
def test_values_become_sophia_literals(value: object, literal: str) -> None:
    assert sophia(value) == literal


@pytest.mark.parametrize(
    "text",
    ['X", 100), ("Y', "a\\", "a\nb", "NLRTM\n", "", " x", "{", "é", "x" * 33],
)
def test_text_that_could_change_a_call_is_refused(text: str) -> None:
    with pytest.raises(ValueError, match="not a Sophia literal"):
        sophia(text)


@pytest.mark.parametrize(
    "text", ["", "ak_", ACCOUNT + ", " + ACCOUNT, ACCOUNT + "\n", "ak_0OIl" + "1" * 30]
)
def test_only_addresses_pass_as_addresses(text: str) -> None:
    with pytest.raises(ValueError, match="not a Sophia literal"):
        address(text)


def test_only_hashes_pass_as_hashes() -> None:
    for text in ("#" + "a" * 63, "#" + "A" * 64, "a" * 64):
        with pytest.raises(ValueError, match="not a Sophia literal"):
            digest(text)


@pytest.mark.parametrize("value", [None, 1.5, b"x"])
def test_anything_else_is_a_mistake_of_ours(value: object) -> None:
    with pytest.raises(TypeError):
        sophia(value)


@pytest.mark.parametrize(
    ("value", "real"),
    [
        (ACCOUNT, True),
        (ACCOUNT[:-1] + "M", False),
        (ACCOUNT.replace("Yp", "pY"), False),
        (ACCOUNT.replace("ak_", "ct_"), False),
        ("ak_" + "z" * 60, False),  # more than 36 bytes
        ("ak_" + "1" * 50, False),
        ("", False),
        (ACCOUNT.replace("ak_", "ak_1"), False),
    ],
)
def test_a_mistyped_account_is_noticed(value: str, real: bool) -> None:
    assert is_account(value) is real
