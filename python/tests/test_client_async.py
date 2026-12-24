import httpx

from phala_cloud import AsyncPhalaCloud
from phala_cloud.models.auth import CurrentUserV20260121


async def test_get_current_user_without_credits() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/v1/auth/me"
        assert request.headers["X-Phala-Version"] == "2027-01-25"
        return httpx.Response(
            200,
            json={
                "user": {
                    "username": "alice",
                    "email": "alice@example.com",
                    "role": "user",
                    "avatar": "",
                    "email_verified": True,
                    "totp_enabled": False,
                    "has_backup_codes": False,
                    "flag_has_password": True,
                },
                "workspace": {"id": "w_1", "name": "Demo", "tier": "free", "role": "owner"},
            },
        )

    async with httpx.AsyncClient(
        base_url="https://example.com/api/v1", transport=httpx.MockTransport(handler)
    ) as raw:
        me = await AsyncPhalaCloud(http_client=raw, version="2027-01-25").get_current_user()
        assert isinstance(me, CurrentUserV20260121)
        assert me.user.username == "alice"
        assert me.credits is None


async def test_get_kms_list_async() -> None:
    async def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/api/v1/kms"
        return httpx.Response(
            200,
            json={
                "items": [
                    {
                        "id": "kms-1",
                        "slug": "phala",
                        "url": "https://example-kms",
                        "version": "1.0.0",
                        "chain_id": None,
                        "kms_contract_address": None,
                        "gateway_app_id": None,
                    }
                ],
                "total": 1,
                "page": 1,
                "page_size": 10,
                "pages": 1,
            },
        )

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(
        transport=transport,
        base_url="https://cloud-api.phala.com/api/v1",
    ) as raw:
        client = AsyncPhalaCloud(http_client=raw)
        result = await client.get_kms_list()
        assert result.items[0].slug == "phala"
