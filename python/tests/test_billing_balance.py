import httpx
import pytest

from phala_cloud import (
    ApiVersion,
    AsyncPhalaCloud,
    AuthError,
    BillingBalanceSnapshot,
    LegacyBillingBalance,
    PhalaCloud,
    ValidationError,
    get_billing_balance,
    safe_get_billing_balance,
)

SNAPSHOT: dict[str, object] = {
    "balance": "2.379184",
    "balance_status": "available",
    "balance_mode": "one_balance",
    "currency": "USD",
    "workspace_balance": "3.379184",
    "granted_balance": "0",
    "billing_mode": "prepaid_auto_topup",
    "outstanding_debt": "1",
    "unbilled_amount": None,
    "tier": "FUTURE_TIER",
    "is_stale": True,
    "read_at": "2026-01-01T00:00:00.123456+00:00",
}

LEGACY = {
    "balance": "3.379184",
    "granted_balance": "0",
    "is_post_paid": False,
    "outstanding_amount": "1",
    "tier": "FUTURE_TIER",
}


@pytest.mark.parametrize("version", [None, "2025-05-31"])
def test_legacy_balance_keeps_pin_and_ledger_fields(version: str | None) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/v1/billing/balance"
        assert request.headers["X-Phala-Version"] == (version or "2026-01-21")
        return httpx.Response(200, json=LEGACY)

    with httpx.Client(
        base_url="https://example.com/api/v1", transport=httpx.MockTransport(handler)
    ) as raw:
        client = PhalaCloud(http_client=raw, version="2026-01-21")
        result = get_billing_balance(client, version=version)
        assert isinstance(result, LegacyBillingBalance)
        assert result.model_dump() == LEGACY


@pytest.mark.parametrize("version", [None, "2026-12-25", "2027-01-25"])
@pytest.mark.parametrize("available", [True, False])
async def test_snapshot_keeps_exact_amounts_and_nulls(
    version: ApiVersion | None, available: bool
) -> None:
    snapshot = dict(SNAPSHOT)
    if not available:
        snapshot.update(balance=None, balance_status="unavailable", is_stale=False)

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.method == "GET"
        assert request.url.path == "/api/v1/billing/balance"
        assert request.headers["X-Phala-Version"] == (version or "2026-12-25")
        return httpx.Response(200, json=snapshot)

    async with httpx.AsyncClient(
        base_url="https://example.com/api/v1", transport=httpx.MockTransport(handler)
    ) as raw:
        client = AsyncPhalaCloud(http_client=raw)
        if version is not None:
            client = client.with_version(version)
        result = await get_billing_balance(client)
        assert isinstance(result, BillingBalanceSnapshot)
        assert result.model_dump() == snapshot


@pytest.mark.parametrize("version", ["2026-12-25", "2028-02-29"])
def test_balance_version_override_is_local_to_one_request(version: str) -> None:
    versions: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        versions.append(request.headers["X-Phala-Version"])
        if versions[-1] == "2026-11-11":
            return httpx.Response(200, json=LEGACY)
        return httpx.Response(200, json={**SNAPSHOT, "balance": "-0.000078"})

    with httpx.Client(
        base_url="https://example.com/api/v1", transport=httpx.MockTransport(handler)
    ) as raw:
        client = PhalaCloud(http_client=raw, version="2026-11-11")
        result = safe_get_billing_balance(client, version=version)
        assert result.ok and isinstance(result.data, BillingBalanceSnapshot)
        assert result.data.balance == "-0.000078"
        assert isinstance(client.get_billing_balance(), LegacyBillingBalance)
        assert versions == [version, "2026-11-11"]


@pytest.mark.parametrize(
    "version", ["", "20270201", "2027-2-01", "0000-01-01", "2027-02-29", "2027-W01-1"]
)
async def test_invalid_balance_version_does_not_send_request(version: str) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        pytest.fail("An invalid API version must not reach the server")

    async with httpx.AsyncClient(
        base_url="https://example.com/api/v1", transport=httpx.MockTransport(handler)
    ) as raw:
        result = await safe_get_billing_balance(AsyncPhalaCloud(http_client=raw), version=version)
        assert not result.ok and isinstance(result.error, ValidationError)
        assert "YYYY-MM-DD" in str(result.error)


@pytest.mark.parametrize(
    ("field", "snapshot"),
    [
        ("balance", {**SNAPSHOT, "balance": 2.37}),
        ("balance", {**SNAPSHOT, "balance": "not-a-number"}),
        ("is_stale", {**SNAPSHOT, "is_stale": "true"}),
        ("unbilled_amount", {k: v for k, v in SNAPSHOT.items() if k != "unbilled_amount"}),
    ],
)
def test_balance_rejects_invalid_or_missing_fields(field: str, snapshot: dict[str, object]) -> None:
    with httpx.Client(
        base_url="https://example.com/api/v1",
        transport=httpx.MockTransport(lambda _: httpx.Response(200, json=snapshot)),
    ) as raw:
        result = PhalaCloud(http_client=raw).safe_get_billing_balance()
        assert not result.ok and isinstance(result.error, ValidationError)
        assert f"BillingBalanceSnapshot.{field}" in str(result.error)


def test_balance_requires_usage_read() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(403, json={"detail": "usage:read required"})

    with httpx.Client(
        base_url="https://example.com/api/v1", transport=httpx.MockTransport(handler)
    ) as raw:
        result = PhalaCloud(http_client=raw).safe_get_billing_balance()
        assert not result.ok and isinstance(result.error, AuthError)
        assert result.error.status_code == 403
        assert str(result.error) == "usage:read required"
