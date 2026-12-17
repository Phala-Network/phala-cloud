import json

import httpx
import pytest

import phala_cloud


@pytest.mark.parametrize("async_client", [False, True])
@pytest.mark.asyncio
async def test_cvm_ssh_update_defaults_do_not_request_restart(async_client: bool) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.method == "PUT"
        assert request.url.path == "/cvms/cvm_123/ssh-keys"
        assert json.loads(request.content) == {"ssh_key_ids": ["sshkey_1"], "apply_now": False}
        return httpx.Response(200, json={"keys": [], "restart_required": True})

    request = {"cvm_id": "cvm_123", "ssh_key_ids": ["sshkey_1"]}
    transport = httpx.MockTransport(handler)
    if async_client:
        async with httpx.AsyncClient(transport=transport, base_url="https://example.com") as raw:
            result = await phala_cloud.AsyncPhalaCloud(http_client=raw).update_cvm_ssh_keys(request)
    else:
        with httpx.Client(transport=transport, base_url="https://example.com") as raw:
            result = phala_cloud.PhalaCloud(http_client=raw).update_cvm_ssh_keys(request)
    assert result.restart_required is True


@pytest.mark.parametrize("async_client", [False, True])
@pytest.mark.asyncio
async def test_cvm_ssh_key_actions(async_client: bool) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/cvms/cvm_123/ssh-keys"
        if request.method == "PUT":
            assert json.loads(request.content) == {
                "ssh_key_ids": ["sshkey_1"],
                "usernames": ["alice"],
                "apply_now": True,
            }
        else:
            assert request.method == "GET"
        return httpx.Response(
            200,
            json={
                "keys": [
                    {
                        "id": "sshkey_1",
                        "owner_user_id": "usr_1",
                        "owner_username": "alice",
                        "added_by_user_id": "usr_1",
                        "name": "laptop",
                        "public_key": "ssh-ed25519 AAAA",
                        "fingerprint": "SHA256:test",
                        "key_type": "ssh-ed25519",
                    }
                ],
                "restart_required": True,
            },
        )

    transport = httpx.MockTransport(handler)
    get_request = {"cvm_id": "cvm_123"}
    update_request = {
        **get_request,
        "ssh_key_ids": ["sshkey_1"],
        "usernames": ["alice"],
        "apply_now": True,
    }
    if async_client:
        async with httpx.AsyncClient(transport=transport, base_url="https://example.com") as raw:
            client = phala_cloud.AsyncPhalaCloud(http_client=raw)
            results = [
                await phala_cloud.get_cvm_ssh_keys(client, get_request),
                (await phala_cloud.safe_get_cvm_ssh_keys(client, get_request)).unwrap(),
                await phala_cloud.update_cvm_ssh_keys(client, update_request),
                (await phala_cloud.safe_update_cvm_ssh_keys(client, update_request)).unwrap(),
            ]
    else:
        with httpx.Client(transport=transport, base_url="https://example.com") as raw:
            sync = phala_cloud.PhalaCloud(http_client=raw)
            results = [
                phala_cloud.get_cvm_ssh_keys(sync, get_request),
                phala_cloud.safe_get_cvm_ssh_keys(sync, get_request).unwrap(),
                phala_cloud.update_cvm_ssh_keys(sync, update_request),
                phala_cloud.safe_update_cvm_ssh_keys(sync, update_request).unwrap(),
            ]
    assert all(
        result.keys[0].public_key == "ssh-ed25519 AAAA" and result.restart_required
        for result in results
    )


@pytest.mark.parametrize("async_client", [False, True])
@pytest.mark.parametrize("principal_type", ["app_id", "instance_id"])
@pytest.mark.asyncio
async def test_issue_cvm_ssh_certificate(async_client: bool, principal_type: str) -> None:
    response_body = {
        "certificate": "ssh-ed25519-cert-v01@openssh.com AAAA",
        "expires_at": "2026-12-17T12:00:00Z",
        "app_id": "0123456789abcdef0123456789abcdef01234567",
        "principal": (
            "0123456789abcdef0123456789abcdef01234567"
            if principal_type == "app_id"
            else "fedcba9876543210fedcba9876543210fedcba98"
        ),
        "principal_type": principal_type,
        "key_id": "ca-1",
    }

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.method == "POST"
        assert request.url.path == "/cvms/cvm_123/ssh-certificates"
        assert json.loads(request.content) == {"public_key": "ssh-ed25519 AAAA test"}
        return httpx.Response(200, json=response_body)

    transport = httpx.MockTransport(handler)
    request = {"cvm_id": "cvm_123", "public_key": "ssh-ed25519 AAAA test"}
    if async_client:
        async with httpx.AsyncClient(transport=transport, base_url="https://example.com") as raw:
            client = phala_cloud.AsyncPhalaCloud(http_client=raw)
            result = await phala_cloud.issue_cvm_ssh_certificate(client, request)
            safe_result = await phala_cloud.safe_issue_cvm_ssh_certificate(client, request)
            assert safe_result.ok
    else:
        with httpx.Client(transport=transport, base_url="https://example.com") as raw:
            client = phala_cloud.PhalaCloud(http_client=raw)
            result = phala_cloud.issue_cvm_ssh_certificate(client, request)
            safe_result = phala_cloud.safe_issue_cvm_ssh_certificate(client, request)
            assert safe_result.ok
    assert result.principal_type == principal_type
    if principal_type == "app_id":
        assert result.principal == result.app_id
    assert result.certificate == response_body["certificate"]


@pytest.mark.asyncio
async def test_issue_cvm_ssh_certificate_safe_error() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(403, json={"detail": "not authorized"})

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport, base_url="https://example.com") as raw:
        client = phala_cloud.AsyncPhalaCloud(http_client=raw)
        result = await phala_cloud.safe_issue_cvm_ssh_certificate(
            client, {"cvm_id": "cvm_123", "public_key": "ssh-ed25519 AAAA"}
        )
    assert not result.ok
