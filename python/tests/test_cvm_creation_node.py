import json
import logging

import httpx
import pytest
from pydantic import ValidationError

from phala_cloud import (
    ApiError,
    AsyncPhalaCloud,
    CreatedGpuRentalOrder,
    GpuRentalLaunchOptions,
    GpuRentalPaymentRequiredError,
    PhalaCloud,
    RequestError,
    ResourceError,
)
from phala_cloud.full_client import CvmCreationRequest
from phala_cloud.models.nodes import TeepodCapacity

_POLL_URL = "/api/v1/gpu-rental/stages/stage-token/status"
_PAYMENT_CHALLENGE = {
    "error_code": "ERR-04-402",
    "message": "Prepayment required to commit GPU rental order",
    "stage_id": "gord_0123456789",
    "payment_url": "https://cloud.phala.com/pay/gpu-order/stage-token",
    "poll_url": _POLL_URL,
    "expires_at": "2026-12-10T08:12:00Z",
    "amount": "7.98",
    "currency": "USD",
    "breakdown": {"provisioning_fee": "3.99", "prepaid_usage": "3.99"},
}


def _gpu_rental_transport(request: httpx.Request) -> httpx.Response:
    assert request.url.host == "example.com"
    if request.method == "GET":
        for header in ("X-API-Key", "Authorization", "Cookie", "X-Phala-Workspace"):
            assert header not in request.headers
        if request.url.path == _POLL_URL.replace("stage-token", "transport-token"):
            raise httpx.ConnectError(f"Transport failed for {request.url}", request=request)
        if request.url.path == _POLL_URL.replace("stage-token", "redirect-token"):
            return httpx.Response(
                307, headers={"Location": f"https://untrusted.example{_POLL_URL}"}
            )
        if request.url.path == _POLL_URL.replace("stage-token", "forbidden-token"):
            return httpx.Response(
                403,
                headers={"X-Request-ID": "payment-status-request"},
                json={
                    "error_code": "ERR-04-403",
                    "message": f"Stage unavailable: {request.url}",
                    "details": [
                        {
                            "field": "forbidden-token",
                            "value": {"forbidden-token": [request.url.path]},
                            "message": "Rejected forbidden-token",
                        }
                    ],
                    "suggestions": ["Check forbidden-token"],
                    "links": [{"url": _PAYMENT_CHALLENGE["payment_url"], "label": "Status"}],
                },
            )
        assert request.url.path == _POLL_URL
        return httpx.Response(200, json={"status": "pending", "order_id": "gord_0123456789"})

    assert request.url.path == "/api/v1/cvms"
    body = json.loads(request.content)
    if body.get("token") == "payment-token":
        return httpx.Response(402, json=_PAYMENT_CHALLENGE)
    if body.get("token") == "paid-token":
        return httpx.Response(
            200,
            json={
                "order_id": "gord_0123456789",
                "status": "pending",
                "deployment_name": "test-gpu",
                "requested_start_time": None,
                "upfront_charge": "7.98",
                "provisioning_fee": "3.99",
            },
        )
    assert body["gpu_rental"] == {"plan": "on_demand", "auto_renew": False}
    return httpx.Response(
        200,
        json={
            "compose_hash": "hash",
            "token": "paid-token",
            "gpu_rental_quote": {
                "is_rental_order": True,
                "sku_price_id": "gprice_0123456789",
                "region": "us-west",
                "plan": "on_demand",
                "commitment_days": None,
                "hourly_rate": "3.99",
                "provisioning_fee": "3.99",
                "included_disk_gb": 100,
                "prepaid_usage": "3.99",
                "upfront_charge": "7.98",
                "available_balance": "10.00",
                "shortfall": "0.00",
            },
        },
    )


def _assert_payment_status_error(error: ResourceError) -> None:
    assert error.status_code == 403
    assert error.request_id == "payment-status-request"
    assert error.error_code == "ERR-04-403"
    assert str(error) == (
        "Stage unavailable: https://example.com/api/v1/gpu-rental/stages/REDACTED/status"
    )
    assert error.structured_details == [
        {
            "field": "REDACTED",
            "value": {"REDACTED": ["/api/v1/gpu-rental/stages/REDACTED/status"]},
            "message": "Rejected REDACTED",
        }
    ]
    assert error.suggestions == ["Check REDACTED"]
    assert error.links == [
        {"url": "https://cloud.phala.com/pay/gpu-order/REDACTED", "label": "Status"}
    ]
    assert "forbidden-token" not in repr(error.detail)
    assert "stage-token" not in repr(error.detail)


def _assert_payment_logs(caplog: pytest.LogCaptureFixture) -> None:
    assert "stage-token" not in caplog.text
    assert "redirect-token" not in caplog.text
    assert "forbidden-token" not in caplog.text
    for status in ("200 OK", "307 Temporary Redirect", "403 Forbidden"):
        assert (
            f'GET https://example.com/api/v1/gpu-rental/stages/REDACTED/status "HTTP/1.1 {status}"'
            in caplog.text
        )
    assert "POST https://example.com/api/v1/cvms" in caplog.text
    assert "application log remains visible" in caplog.text


def test_gpu_rental_creation_sync(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.INFO)
    logging.getLogger(__name__).info("application log remains visible")
    with httpx.Client(
        transport=httpx.MockTransport(_gpu_rental_transport),
        base_url="https://example.com/api/v1",
        auth=("username", "password"),
        headers={"Cookie": "session_token=default-cookie"},
        follow_redirects=True,
    ) as raw:
        client = PhalaCloud(api_key="test-key", workspace="workspace", http_client=raw)
        options = GpuRentalLaunchOptions(plan="on_demand", auto_renew=False)
        provision = client.provision_cvm(CvmCreationRequest(name="test-gpu", gpu_rental=options))
        assert provision.gpu_rental_quote is not None
        assert provision.gpu_rental_quote.upfront_charge == "7.98"
        assert provision.gpu_rental_quote.included_disk_gb == 100
        order = client.commit_cvm_provision({"token": provision.token})
        assert isinstance(order, CreatedGpuRentalOrder)
        assert order.order_id == "gord_0123456789"
        with pytest.raises(GpuRentalPaymentRequiredError) as caught:
            client.commit_cvm_provision({"token": "payment-token"})
        assert caught.value.payment.payment_url == _PAYMENT_CHALLENGE["payment_url"]
        assert client.get_gpu_rental_stage_status(caught.value.payment.poll_url).status == "pending"
        with pytest.raises(ApiError, match="API redirects are not allowed"):
            client.get_gpu_rental_stage_status(_POLL_URL.replace("stage-token", "redirect-token"))
        with pytest.raises(ResourceError, match="Stage unavailable") as failure:
            client.get_gpu_rental_stage_status(_POLL_URL.replace("stage-token", "forbidden-token"))
        _assert_payment_status_error(failure.value)
        with pytest.raises(RequestError, match="stages/REDACTED/status") as transport:
            client.get_gpu_rental_stage_status(_POLL_URL.replace("stage-token", "transport-token"))
        assert transport.value.__context__ is None
        with pytest.raises(ValueError, match="Invalid GPU rental payment status URL"):
            client.get_gpu_rental_stage_status(f"https://untrusted.example{_POLL_URL}")
    _assert_payment_logs(caplog)


@pytest.mark.anyio
async def test_gpu_rental_creation_async(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.INFO)
    logging.getLogger(__name__).info("application log remains visible")
    async with httpx.AsyncClient(
        transport=httpx.MockTransport(_gpu_rental_transport),
        base_url="https://example.com/api/v1",
        cookies={"session_token": "cookie-jar"},
        follow_redirects=True,
    ) as raw:
        client = AsyncPhalaCloud(bearer_token="test-token", http_client=raw)
        with pytest.raises(ApiError, match="API redirects are not allowed"):
            await client.get_gpu_rental_stage_status(
                _POLL_URL.replace("stage-token", "redirect-token")
            )
        with pytest.raises(ResourceError, match="Stage unavailable") as failure:
            await client.get_gpu_rental_stage_status(
                _POLL_URL.replace("stage-token", "forbidden-token")
            )
        _assert_payment_status_error(failure.value)
        with pytest.raises(RequestError, match="stages/REDACTED/status") as transport:
            await client.get_gpu_rental_stage_status(
                _POLL_URL.replace("stage-token", "transport-token")
            )
        assert transport.value.__context__ is None
        outcome = await client.safe_commit_cvm_provision({"token": "payment-token"})
        assert not outcome.ok
        assert isinstance(outcome.error, GpuRentalPaymentRequiredError)
        assert outcome.error.payment.payment_url == _PAYMENT_CHALLENGE["payment_url"]
        status = await client.get_gpu_rental_stage_status(outcome.error.payment.poll_url)
        assert status.order_id == "gord_0123456789"
        order = await client.commit_cvm_provision({"token": "paid-token"})
        assert isinstance(order, CreatedGpuRentalOrder)
    _assert_payment_logs(caplog)


def test_catalog_physical_node_name() -> None:
    capacity = TeepodCapacity.model_validate(
        {
            "teepod_id": 1,
            "name": "teepod-name",
            "node": "usw5",
            "listed": True,
            "resource_score": 1,
            "remaining_vcpu": 1,
            "remaining_memory": 1,
            "remaining_cvm_slots": 1,
            "images": [],
        }
    )
    assert capacity.node == "usw5"
    assert capacity.name == "teepod-name"


def test_catalog_requires_physical_node_name() -> None:
    data = {
        "teepod_id": 1,
        "name": "teepod-name",
        "listed": True,
        "resource_score": 1,
        "remaining_vcpu": 1,
        "remaining_memory": 1,
        "remaining_cvm_slots": 1,
        "images": [],
    }
    with pytest.raises(ValidationError):
        TeepodCapacity.model_validate({**data, "node": None})
    with pytest.raises(ValidationError):
        TeepodCapacity.model_validate(data)


def test_creation_rejects_empty_node() -> None:
    with pytest.raises(ValidationError):
        CvmCreationRequest.model_validate({"node": ""})


def test_creation_model_without_node() -> None:
    assert CvmCreationRequest(name="test").model_dump(exclude_unset=True) == {"name": "test"}


def test_creation_model_accepts_kms_contract_slug() -> None:
    body = CvmCreationRequest(name="test", kms="fast-eth").model_dump(exclude_unset=True)
    assert body == {"name": "test", "kms": "fast-eth"}


@pytest.mark.parametrize("key", ["node_id", "teepod_id"])
@pytest.mark.parametrize("value", [None, 0, 12, "legacy"])
def test_creation_model_rejects_legacy_selection(key: str, value: object) -> None:
    with pytest.raises(ValidationError, match="Use node instead"):
        CvmCreationRequest.model_validate({key: value})


def test_creation_sync() -> None:
    bodies = []

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/v1/cvms"
        body = json.loads(request.content)
        bodies.append(body)
        if len(bodies) == 1:
            return httpx.Response(200, json={"compose_hash": "hash", "token": "token-1"})
        return httpx.Response(200, json={"id": "cvm-1", "name": "test", "status": "creating"})

    with httpx.Client(
        transport=httpx.MockTransport(handler), base_url="https://example.com/api/v1"
    ) as raw:
        client = PhalaCloud(http_client=raw)
        provision = client.provision_cvm(CvmCreationRequest(node="usw5", name="test"))
        client.commit_cvm_provision({"token": provision.token})
        with pytest.raises(ValidationError):
            client.provision_cvm({"node": ""})
        with pytest.raises(ValidationError):
            client.provision_cvm({"node_id": None})
        with pytest.raises(ValidationError):
            client.commit_cvm_provision({"token": "token-1", "teepod_id": None})
    assert bodies == [{"node": "usw5", "name": "test"}, {"token": "token-1"}]


@pytest.mark.anyio
async def test_creation_async() -> None:
    bodies = []

    async def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/v1/cvms"
        body = json.loads(request.content)
        bodies.append(body)
        if len(bodies) == 1:
            return httpx.Response(200, json={"compose_hash": "hash", "token": "token-2"})
        return httpx.Response(200, json={"id": "cvm-2", "name": "test", "status": "creating"})

    async with httpx.AsyncClient(
        transport=httpx.MockTransport(handler), base_url="https://example.com/api/v1"
    ) as raw:
        client = AsyncPhalaCloud(http_client=raw)
        provision = await client.provision_cvm({"node": "prod9", "name": "test"})
        await client.commit_cvm_provision({"token": provision.token})
        with pytest.raises(ValidationError):
            await client.provision_cvm({"node": ""})
        with pytest.raises(ValidationError):
            await client.provision_cvm({"teepod_id": 0})
        with pytest.raises(ValidationError):
            await client.commit_cvm_provision({"token": "token-2", "node_id": None})
    assert bodies == [{"node": "prod9", "name": "test"}, {"token": "token-2"}]
