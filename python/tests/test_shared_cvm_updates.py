import json
from inspect import isawaitable
from pathlib import Path

import httpx
import pytest
from pydantic import BaseModel

from phala_cloud import AsyncPhalaCloud, PhalaCloud

UPDATES = json.loads(
    (Path(__file__).resolve().parents[2] / "test-vectors" / "cvm_updates.json").read_text(
        encoding="utf-8"
    )
)
BASE_URL = "https://example.test/api/v1"


async def _result(value: object) -> dict[str, object]:
    result = await value if isawaitable(value) else value
    if isinstance(result, BaseModel):
        return result.model_dump(exclude_unset=True)
    assert isinstance(result, dict)
    return result


async def _exercise(client: PhalaCloud | AsyncPhalaCloud) -> None:
    cvm = {"id": UPDATES["id"]}
    accepted = UPDATES["accepted"]
    resize = {**cvm, **UPDATES["resources"], "allow_restart": True}
    visibility = {**cvm, **UPDATES["visibility"]}
    assert await _result(client.update_cvm_resources(resize)) == accepted
    assert await _result(client.update_cvm_visibility(visibility)) == accepted
    for key in ("resources", "visibility", "gpu"):
        result = await _result(client.patch_cvm({**cvm, **UPDATES[key]}))
        assert result["requires_on_chain_hash"] is False
        assert result["correlation_id"] == accepted["correlation_id"]

    prepared = await _result(client.patch_cvm({**visibility, "prepare_only": True}))
    assert prepared["requires_on_chain_hash"] is True
    assert prepared["commit_token"] == "commit-1"
    kms = prepared["kms_info"]
    assert isinstance(kms, dict) and kms["kms_contract_address"] == "0x1234"
    confirmed = await _result(
        client.confirm_cvm_patch(
            {
                **cvm,
                "compose_hash": prepared["compose_hash"],
                "transaction_hash": UPDATES["confirmation"]["X-Transaction-Hash"],
            }
        )
    )
    assert confirmed["correlation_id"] == accepted["correlation_id"]
    unchanged = await _result(client.patch_cvm(visibility))
    assert unchanged["requires_on_chain_hash"] is False
    assert unchanged["correlation_id"] == ""
    assert unchanged["status"] == UPDATES["unchanged"]["status"]


@pytest.mark.parametrize("use_async", [False, True], ids=["sync", "async"])
async def test_shared_cvm_updates(use_async: bool) -> None:
    # The helpers must send exactly the same JSON as patch_cvm. Approval headers
    # belong to one request only, even when the client is reused after confirmation.
    steps = [
        (UPDATES[key], {}, 202, "accepted")
        for key in ("resources", "visibility", "resources", "visibility", "gpu")
    ]
    steps.extend(
        [
            (UPDATES["visibility"], {"X-Prepare-Only": "true"}, 465, "approval"),
            ({}, UPDATES["confirmation"], 202, "accepted"),
            (UPDATES["visibility"], {}, 200, "unchanged"),
        ]
    )

    def serve(request: httpx.Request) -> httpx.Response:
        body, headers, status, response = steps.pop(0)
        assert request.method == "PATCH"
        assert str(request.url) == f"{BASE_URL}/cvms/{UPDATES['id']}"
        assert json.loads(request.content) == body
        assert request.headers["X-Phala-Version"] == UPDATES["version"]
        for key in ("X-Prepare-Only", "X-Compose-Hash", "X-Transaction-Hash"):
            assert request.headers.get(key) == headers.get(key)
        return httpx.Response(status, json=UPDATES[response])

    transport = httpx.MockTransport(serve)
    if use_async:
        async with httpx.AsyncClient(transport=transport, base_url=BASE_URL) as raw_async:
            await _exercise(AsyncPhalaCloud(http_client=raw_async))
    else:
        with httpx.Client(transport=transport, base_url=BASE_URL) as raw:
            await _exercise(PhalaCloud(http_client=raw))
    assert not steps
