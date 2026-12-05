"""Tests for Plans catalog, Razorpay India HMAC verification, subscriptions, and plan quotas."""

import hashlib
import hmac
from fastapi.testclient import TestClient

from app.api import billing as billing_module
from app.main import create_app
from app.providers.base import GeneratedImageBytes
from app.services.orchestrator import TurnOrchestrator
from tests.conftest import FakeLLMProvider, FakeSTTProvider, FakeSearchProvider, FakeTTSProvider


class FakeImageProvider:
    name = "fake_image"

    async def generate_images(
        self, prompt: str, count: int = 1, aspect_ratio: str = "16:9"
    ) -> list[GeneratedImageBytes]:
        return [
            GeneratedImageBytes(
                data=b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde",
                mime_type="image/png",
                revised_prompt=prompt,
            )
        ]


def _setup_orchestrator(client: TestClient, test_settings) -> None:
    client.app.state.orchestrator = TurnOrchestrator(
        settings=test_settings,
        repo=client.app.state.repo,
        stt=FakeSTTProvider(),
        llm=FakeLLMProvider(),
        tts=FakeTTSProvider(),
        search=FakeSearchProvider(),
        image=FakeImageProvider(),
    )


def test_plans_catalog_and_missing_razorpay_credentials(test_settings) -> None:
    test_settings.razorpay_key_id = ""
    test_settings.razorpay_key_secret = ""
    app = create_app(test_settings)
    with TestClient(app) as client:
        catalog = client.get("/api/billing/plans")
        assert catalog.status_code == 200
        body = catalog.json()
        assert body["currency"] == "INR"
        assert body["razorpay_configured"] is False
        assert [p["id"] for p in body["plans"]] == ["free", "pro", "ultra", "creator"]
        assert body["plans"][3]["is_creator_edition"] is True
        assert body["plans"][1]["monthly_price_inr"] == 299
        assert body["plans"][1]["recommended"] is True
        assert body["plans"][2]["monthly_price_inr"] == 699
        assert len(body["comparison"]) >= 4
        assert len(body["integration_requirements"]) >= 2

        reg = client.post(
            "/api/auth/register",
            json={"name": "Riya", "email": "riya@example.com", "password": "Password1!"},
        ).json()
        headers = {"Authorization": f"Bearer {reg['token']}"}

        # Self-upgrading via auth or ordering without credentials must NEVER grant Pro
        assert (
            client.patch("/api/auth/plan", json={"plan": "pro"}, headers=headers).status_code
            == 402
        )
        order = client.post(
            "/api/billing/checkout/order",
            json={"plan": "pro", "billing_cycle": "monthly"},
            headers=headers,
        )
        assert order.status_code == 503
        sub = client.get("/api/billing/subscription", headers=headers).json()
        assert sub["plan"] == "free"
        assert sub["billing_history"] == []


def test_razorpay_hmac_verification_subscription_lifecycle(test_settings, monkeypatch) -> None:
    test_settings.razorpay_key_id = "rzp_test_vaaniflow123"
    test_settings.razorpay_key_secret = "rzp_secret_very_secure"

    class _FakeResp:
        status_code = 200

        def json(self):
            return {"id": "order_RZP_998877"}

    class _FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, auth=None, json=None):
            assert url == "https://api.razorpay.com/v1/orders"
            assert auth == ("rzp_test_vaaniflow123", "rzp_secret_very_secure")
            assert json["currency"] == "INR"
            assert json["amount"] == 29900  # Rs 299 in paise
            return _FakeResp()

    monkeypatch.setattr(billing_module.httpx, "AsyncClient", _FakeAsyncClient)

    app = create_app(test_settings)
    with TestClient(app) as client:
        reg = client.post(
            "/api/auth/register",
            json={"name": "Karan", "email": "karan@example.com", "password": "Password1!"},
        ).json()
        headers = {"Authorization": f"Bearer {reg['token']}"}

        order_res = client.post(
            "/api/billing/checkout/order",
            json={"plan": "pro", "billing_cycle": "monthly"},
            headers=headers,
        )
        assert order_res.status_code == 200
        order_data = order_res.json()
        assert order_data["order_id"] == "order_RZP_998877"
        assert order_data["amount_inr"] == 299

        # Invalid HMAC signature must reject and keep user on Free
        bad_verify = client.post(
            "/api/billing/checkout/verify",
            json={
                "razorpay_order_id": "order_RZP_998877",
                "razorpay_payment_id": "pay_RZP_111",
                "razorpay_signature": "deadbeef" * 8,
            },
            headers=headers,
        )
        assert bad_verify.status_code == 400
        assert client.get("/api/auth/me", headers=headers).json()["plan"] == "free"

        # Valid HMAC-SHA256 signature verifies & activates Pro + adds paid invoice
        sig = hmac.new(
            b"rzp_secret_very_secure",
            b"order_RZP_998877|pay_RZP_111",
            hashlib.sha256,
        ).hexdigest()
        ok_verify = client.post(
            "/api/billing/checkout/verify",
            json={
                "razorpay_order_id": "order_RZP_998877",
                "razorpay_payment_id": "pay_RZP_111",
                "razorpay_signature": sig,
            },
            headers=headers,
        )
        assert ok_verify.status_code == 200
        sub = ok_verify.json()
        assert sub["plan"] == "pro"
        assert sub["status"] == "active"
        assert len(sub["billing_history"]) == 1
        assert sub["billing_history"][0]["status"] == "paid"
        assert sub["billing_history"][0]["amount_inr"] == 299

        # Cancel renewal -> retains plan until period end with canceled flag
        canceled = client.post(
            "/api/billing/subscription/cancel",
            json={"immediate": False},
            headers=headers,
        ).json()
        assert canceled["status"] == "canceled"
        assert canceled["cancel_at_period_end"] is True
        assert canceled["plan"] == "pro"

        # Resume renewal
        resumed = client.post("/api/billing/subscription/resume", headers=headers).json()
        assert resumed["status"] == "active"
        assert resumed["cancel_at_period_end"] is False

        # Downgrade to Free
        down = client.post("/api/billing/subscription/downgrade", headers=headers).json()
        assert down["plan"] == "free"


def test_signed_in_free_user_daily_chat_and_image_limits(test_settings) -> None:
    test_settings.free_daily_chat_limit = 2
    test_settings.free_daily_image_limit = 1
    app = create_app(test_settings)
    with TestClient(app) as client:
        _setup_orchestrator(client, test_settings)
        from tests.conftest import FakeSTTProvider
        from app.providers.factory import ProviderBundle

        client.app.state.providers = ProviderBundle(
            stt=FakeSTTProvider(),
            llm=FakeLLMProvider(),
            tts=FakeTTSProvider(),
            search=FakeSearchProvider(),
            image=FakeImageProvider(),
        )

        reg = client.post(
            "/api/auth/register",
            json={"name": "Meera", "email": "meera@example.com", "password": "Password1!"},
        ).json()
        headers = {"Authorization": f"Bearer {reg['token']}"}

        # 2 allowed chat turns, 3rd rejected with 429
        for i in range(2):
            res = client.post(
                "/api/chat/turn",
                json={"message": f"Hi {i}", "preferred_language": "en", "include_audio": False},
                headers=headers,
            )
            assert res.status_code == 200
        blocked_chat = client.post(
            "/api/chat/turn",
            json={"message": "Third turn", "preferred_language": "en", "include_audio": False},
            headers=headers,
        )
        assert blocked_chat.status_code == 429

        # 1 allowed image generation, 2nd rejected with 429
        img1 = client.post(
            "/api/images/generate",
            json={"prompt": "Emerald lotus"},
            headers=headers,
        )
        assert img1.status_code == 200
        img2 = client.post(
            "/api/images/generate",
            json={"prompt": "Second lotus"},
            headers=headers,
        )
        assert img2.status_code == 429
