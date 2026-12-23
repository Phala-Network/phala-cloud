import httpx
import pytest

from phala_cloud import (
    AsyncPhalaCloud,
    BillingBalanceSnapshot,
    LegacyBillingBalance,
    PhalaCloud,
    get_billing_balance,
)

SNAPSHOT = {
    "balance": "2.379184",
    "balance_status": "available",
    "balance_mode": "one_balance",
    "currency": "USD",
    "workspace_balance": "3.379184",
    "granted_balance": "0",
    "billing_mode": "prepaid_auto_topup",
    "outstanding_debt": "1",
    "unbilled_amount": None,
    "tier": "LEVEL_1",
    "is_stale": True,
    "read_at": "2026-01-01T00:00:00Z",
}


def test_legacy_balance_keeps_pin_and_ledger_fields() -> None:
    legacy = {
        "balance": "3.379184",
        "granted_balance": "0",
        "is_post_paid": False,
        "outstanding_amount": "1",
        "tier": "LEVEL_1",
    }

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/v1/billing/balance"
        assert request.headers["X-Phala-Version"] == "2026-01-21"
        return httpx.Response(200, json=legacy)

    with httpx.Client(
        base_url="https://example.com/api/v1", transport=httpx.MockTransport(handler)
    ) as raw:
        result = get_billing_balance(PhalaCloud(http_client=raw, version="2026-01-21"))
        assert isinstance(result, LegacyBillingBalance)
        assert result.model_dump() == legacy


@pytest.mark.parametrize("available", [True, False])
async def test_snapshot_keeps_exact_amounts_and_nulls(available: bool) -> None:
    snapshot = dict(SNAPSHOT)
    if not available:
        snapshot.update(balance=None, balance_status="unavailable", is_stale=False)

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/v1/billing/balance"
        return httpx.Response(200, json=snapshot)

    async with httpx.AsyncClient(
        base_url="https://example.com/api/v1", transport=httpx.MockTransport(handler)
    ) as raw:
        result = await get_billing_balance(AsyncPhalaCloud(http_client=raw))
        assert isinstance(result, BillingBalanceSnapshot)
        assert result.model_dump() == snapshot


def test_balance_requires_nullable_keys_and_usage_read() -> None:
    responses = iter(
        [
            httpx.Response(200, json={k: v for k, v in SNAPSHOT.items() if k != "unbilled_amount"}),
            httpx.Response(403, json={"detail": "usage:read required"}),
        ]
    )
    with httpx.Client(
        base_url="https://example.com/api/v1",
        transport=httpx.MockTransport(lambda _: next(responses)),
    ) as raw:
        client = PhalaCloud(http_client=raw)
        assert not client.safe_get_billing_balance().ok
        assert not client.safe_get_billing_balance().ok
