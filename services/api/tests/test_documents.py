import hashlib
from pathlib import Path

import pytest

from gajufreight_api.documents import MAX_WRONG_CODES, Documents
from gajufreight_api.errors import ApiError

JOB = "#" + "ab" * 32


def refusal(raised: pytest.ExceptionInfo[ApiError]) -> str:
    return raised.value.code


@pytest.fixture
def documents(tmp_path: Path) -> Documents:
    return Documents(tmp_path / "data")


def test_a_document_is_found_by_the_hash_of_its_file(
    documents: Documents, tmp_path: Path
) -> None:
    found = documents.put({"deliver_to": "Käthe-Weg 1"})
    [file] = (tmp_path / "data").glob("*.json")
    body = file.read_bytes()
    assert found == "#" + hashlib.blake2b(body, digest_size=32).hexdigest()
    assert documents.get(found)["deliver_to"] == "Käthe-Weg 1"


def test_equal_documents_have_different_hashes(documents: Documents) -> None:
    # Otherwise a hash on the chain would confirm a guess at what is behind it.
    assert documents.put({"note": ""}) != documents.put({"note": ""})


def test_an_altered_document_is_never_returned(
    documents: Documents, tmp_path: Path
) -> None:
    found = documents.put({"packages": 3})
    [file] = (tmp_path / "data").glob("*.json")
    file.write_text(file.read_text().replace("3", "2", 1))
    with pytest.raises(ApiError) as raised:
        documents.get(found)
    assert refusal(raised) == "ALTERED_DOCUMENT"


def test_unknown_documents_and_jobs(documents: Documents) -> None:
    for look_up in (documents.get, documents.job):
        with pytest.raises(ApiError) as raised:
            look_up(JOB)
        assert refusal(raised) == "UNKNOWN_DOCUMENT"
    with pytest.raises(ValueError, match="hexadecimal"):
        documents.get("#../../etc/passwd")


def test_a_job_and_its_code_survive_a_restart(
    documents: Documents, tmp_path: Path
) -> None:
    documents.add_job(JOB, "#aa")
    documents.give_delivery_code(JOB)
    job = documents.job(JOB)
    assert job.delivery_code is not None
    assert (len(job.delivery_code), job.delivery_code.isdigit()) == (6, True)
    documents.give_delivery_code(JOB)  # booked again after an unsigned request
    assert Documents(tmp_path / "data").job(JOB) == job


def test_the_code_locks_after_five_wrong_tries(documents: Documents) -> None:
    documents.add_job(JOB, "#aa")
    documents.give_delivery_code(JOB)
    code = documents.job(JOB).delivery_code
    assert code is not None
    wrong = f"{(int(code) + 1) % 10**6:06}"
    for _ in range(MAX_WRONG_CODES - 1):
        with pytest.raises(ApiError) as raised:
            documents.check_delivery_code(JOB, wrong)
        assert refusal(raised) == "WRONG_DELIVERY_CODE"
    documents.check_delivery_code(JOB, code)  # the right one still works

    with pytest.raises(ApiError):
        documents.check_delivery_code(JOB, wrong)
    with pytest.raises(ApiError) as raised:
        documents.check_delivery_code(JOB, code)
    assert refusal(raised) == "DELIVERY_CODE_LOCKED"


def test_no_code_matches_before_there_is_one(documents: Documents) -> None:
    documents.add_job(JOB, "#aa")
    with pytest.raises(ApiError) as raised:
        documents.check_delivery_code(JOB, "000000")
    assert refusal(raised) == "WRONG_DELIVERY_CODE"


def test_a_folder_others_can_open_is_refused(tmp_path: Path) -> None:
    folder = tmp_path / "shared"
    folder.mkdir()
    folder.chmod(0o750)
    with pytest.raises(PermissionError, match="chmod 700"):
        Documents(folder)
    folder.chmod(0o700)
    Documents(folder)
