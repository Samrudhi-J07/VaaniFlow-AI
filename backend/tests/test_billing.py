"""Tests for Plans catalog, Razorpay India HMAC verification, webhooks, entitlements, and expiry."""

from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import sqlite3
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


def _mock_razorpay_http(monkeypatch, *, expected_order_id="order_RZP_998877", payment_status="captured", payment_amount=29900):
    class _FakeResp:
        def __init__(self, payload: dict, status_code: int = 200):
            self._payload = payload
            self.status_code = status_code
            self.text = json.dumps(payload)

        def json(self):
            return self._payload

    class _FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, auth=None, json=None):
            assert auth == ("rzp_test_vaaniflow123", "rzp_secret_very_secure")
            if url == "https://api.razorpay.com/v1/orders":
                assert json["currency"] == "INR"
                assert json["payment_capture"] == 1
                return _FakeResp({"id": expected_order_id, "amount": json["amount"], "currency": "INR"})
            if url.endswith("/capture"):
                return _FakeResp({"id": "pay_RZP_111", "order_id": expected_order_id, "amount": payment_amount, "currency": "INR", "status": "captured"})
            raise AssertionError(f"Unexpected POST url: {url}")

        async def get(self, url, auth=None):
            assert auth == ("rzp_test_vaaniflow123", "rzp_secret_very_secure")
            assert url.startswith("https://api.razorpay.com/v1/payments/")
            payment_id = url.rsplit("/", 1)[-1]
            return _FakeResp(
                {
                    "id": payment_id,
                    "order_id": expected_order_id,
                    "amount": payment_amount,
                    "currency": "INR",
                    "status": payment_status,
                }
            )

    monkeypatch.setattr(billing_module.httpx, "AsyncClient", _FakeAsyncClient)


def _sign_checkout(secret: str, order_id: str, payment_id: str) -> str:
    return hmac.new(secret.encode("utf-8"), f"{order_id}|{payment_id}".encode("utf-8"), hashlib.sha256).hexdigest()


def _sign_webhook(secret: str, body: bytes) -> str:
    return hmac.new(secret.encode("utf-8"), body, hashlib.sha256).hexdigest()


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
        assert body["plans"][1]["yearly_price_inr"] == 2870
        assert body["plans"][1]["yearly_discount_percent"] == 20
        assert body["plans"][1]["recommended"] is True
        assert body["plans"][2]["monthly_price_inr"] == 699
        assert body["plans"][2]["yearly_price_inr"] == 6690

        reg = client.post(
            "/api/auth/register",
            json={"name": "Riya", "email": "riya@example.com", "password": "Password1!"},
        ).json()
        headers = {"Authorization": f"Bearer {reg['token']}"}

        # Self-upgrading or creating checkout without credentials must NEVER grant Pro
        assert client.patch("/api/auth/plan", json={"plan": "pro"}, headers=headers).status_code == 402
        order = client.post(
            "/api/billing/checkout/create",
            json={"plan": "pro", "billing_cycle": "monthly"},
            headers=headers,
        )
        assert order.status_code == 503
        sub = client.get("/api/billing/subscription", headers=headers).json()
        assert sub["plan"] == "free"
        assert sub["billing_history"] == []


def test_checkout_create_invalid_plan_amount_and_guest_blocked(test_settings, monkeypatch) -> None:
    test_settings.razorpay_key_id = "rzp_test_vaaniflow123"
    test_settings.razorpay_key_secret = "rzp_secret_very_secure"
    _mock_razorpay_http(monkeypatch, payment_amount=287000)

    app = create_app(test_settings)
    with TestClient(app) as client:
        # Guest attempting checkout or subscription must fail with 401
        guest_order = client.post(
            "/api/billing/checkout/create",
            json={"plan": "pro", "billing_cycle": "monthly"},
            headers={"X-Guest-Id": "guest-abc-123"},
        )
        assert guest_order.status_code == 401
        assert client.get("/api/billing/subscription", headers={"X-Guest-Id": "guest-abc-123"}).status_code == 401

        reg = client.post(
            "/api/auth/register",
            json={"name": "Ananya", "email": "ananya@example.com", "password": "Password1!"},
        ).json()
        headers = {"Authorization": f"Bearer {reg['token']}"}

        # Invalid plan or billing cycle rejected (422)
        assert (
            client.post(
                "/api/billing/checkout/create",
                json={"plan": "enterprise", "billing_cycle": "monthly"},
                headers=headers,
            ).status_code
            == 422
        )
        assert (
            client.post(
                "/api/billing/checkout/create",
                json={"plan": "pro", "billing_cycle": "lifetime"},
                headers=headers,
            ).status_code
            == 422
        )

        # Yearly order computes 20% discount (299*12*0.8 -> 2870 INR = 287000 paise) server-side
        yearly = client.post(
            "/api/billing/checkout/create",
            json={"plan": "pro", "billing_cycle": "yearly"},
            headers=headers,
        )
        assert yearly.status_code == 200
        ydata = yearly.json()
        assert ydata["amount_inr"] == 2870
        assert ydata["amount_paise"] == 287000
        assert ydata["membership_type"] == "prepaid_fixed"
        assert ydata["duration_days"] == 365


def test_razorpay_verification_idempotency_and_amount_tamper_protection(test_settings, monkeypatch) -> None:
    test_settings.razorpay_key_id = "rzp_test_vaaniflow123"
    test_settings.razorpay_key_secret = "rzp_secret_very_secure"
    _mock_razorpay_http(monkeypatch, expected_order_id="order_RZP_998877", payment_status="captured", payment_amount=29900)

    app = create_app(test_settings)
    with TestClient(app) as client:
        reg = client.post(
            "/api/auth/register",
            json={"name": "Karan", "email": "karan@example.com", "password": "Password1!"},
        ).json()
        headers = {"Authorization": f"Bearer {reg['token']}"}

        reg2 = client.post(
            "/api/auth/register",
            json={"name": "Other", "email": "other@example.com", "password": "Password1!"},
        ).json()
        other_headers = {"Authorization": f"Bearer {reg2['token']}"}

        order_res = client.post(
            "/api/billing/checkout/create",
            json={"plan": "pro", "billing_cycle": "monthly"},
            headers=headers,
        )
        assert order_res.status_code == 200
        order_data = order_res.json()
        assert order_data["order_id"] == "order_RZP_998877"
        assert order_data["amount_inr"] == 299
        assert order_data["duration_days"] == 30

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

        # Valid signature from a DIFFERENT user must be rejected (ownership check)
        sig = _sign_checkout("rzp_secret_very_secure", "order_RZP_998877", "pay_RZP_111")
        cross_user = client.post(
            "/api/billing/checkout/verify",
            json={
                "razorpay_order_id": "order_RZP_998877",
                "razorpay_payment_id": "pay_RZP_111",
                "razorpay_signature": sig,
            },
            headers=other_headers,
        )
        assert cross_user.status_code == 404

        # Valid verification activates Pro fixed-duration prepaid membership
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
        sub1 = ok_verify.json()
        assert sub1["plan"] == "pro"
        assert sub1["membership_type"] == "prepaid_fixed"
        assert sub1["status"] == "active"
        assert sub1["usage"]["chat_turns_limit"] == 250
        assert sub1["usage"]["image_gens_limit"] == 40
        assert len(sub1["billing_history"]) == 1

        # Duplicate verification is idempotent — does NOT double-extend period or insert duplicate row
        dup_verify = client.post(
            "/api/billing/checkout/verify",
            json={
                "razorpay_order_id": "order_RZP_998877",
                "razorpay_payment_id": "pay_RZP_111",
                "razorpay_signature": sig,
            },
            headers=headers,
        )
        assert dup_verify.status_code == 200
        sub2 = dup_verify.json()
        assert sub2["current_period_end"] == sub1["current_period_end"]
        assert len(sub2["billing_history"]) == 1

        # Cancel & resume lifecycle
        canceled = client.post(
            "/api/billing/subscription/cancel",
            json={"immediate": False},
            headers=headers,
        ).json()
        assert canceled["status"] == "canceled"
        assert canceled["cancel_at_period_end"] is True
        assert canceled["plan"] == "pro"

        resumed = client.post("/api/billing/subscription/resume", headers=headers).json()
        assert resumed["status"] == "active"
        assert resumed["cancel_at_period_end"] is False


def test_payment_amount_mismatch_failed_and_cancelled_payments(test_settings, monkeypatch) -> None:
    test_settings.razorpay_key_id = "rzp_test_vaaniflow123"
    test_settings.razorpay_key_secret = "rzp_secret_very_secure"
    # Return underpaid amount from Razorpay payments API (tamper check)
    _mock_razorpay_http(monkeypatch, expected_order_id="order_TAMPER_1", payment_status="captured", payment_amount=100)

    app = create_app(test_settings)
    with TestClient(app) as client:
        reg = client.post(
            "/api/auth/register",
            json={"name": "Vikram", "email": "vikram@example.com", "password": "Password1!"},
        ).json()
        headers = {"Authorization": f"Bearer {reg['token']}"}

        client.post(
            "/api/billing/checkout/create",
            json={"plan": "pro", "billing_cycle": "monthly"},
            headers=headers,
        )
        sig = _sign_checkout("rzp_secret_very_secure", "order_TAMPER_1", "pay_LOW_1")
        mismatch = client.post(
            "/api/billing/checkout/verify",
            json={
                "razorpay_order_id": "order_TAMPER_1",
                "razorpay_payment_id": "pay_LOW_1",
                "razorpay_signature": sig,
            },
            headers=headers,
        )
        assert mismatch.status_code == 400
        assert client.get("/api/billing/subscription", headers=headers).json()["plan"] == "free"

        # Record cancelled/failed checkout explicitly
        fail_res = client.post(
            "/api/billing/checkout/fail",
            json={
                "razorpay_order_id": "order_TAMPER_1",
                "status": "cancelled",
                "reason": "User dismissed Razorpay modal",
            },
            headers=headers,
        )
        assert fail_res.status_code == 200
        hist = client.get("/api/billing/subscription", headers=headers).json()["billing_history"]
        assert len(hist) == 1
        assert hist[0]["status"] == "cancelled"
        assert "dismissed" in (hist[0].get("failure_reason") or "").lower()


def test_webhook_signature_events_and_idempotency(test_settings, monkeypatch) -> None:
    test_settings.razorpay_key_id = "rzp_test_vaaniflow123"
    test_settings.razorpay_key_secret = "rzp_secret_very_secure"
    test_settings.razorpay_webhook_secret = "whsec_vaaniflow_test"
    _mock_razorpay_http(monkeypatch, expected_order_id="order_WH_01", payment_status="captured", payment_amount=29900)

    app = create_app(test_settings)
    with TestClient(app) as client:
        reg = client.post(
            "/api/auth/register",
            json={"name": "Neha", "email": "neha@example.com", "password": "Password1!"},
        ).json()
        headers = {"Authorization": f"Bearer {reg['token']}"}

        order = client.post(
            "/api/billing/checkout/create",
            json={"plan": "pro", "billing_cycle": "monthly"},
            headers=headers,
        ).json()
        assert order["order_id"] == "order_WH_01"

        payload = {
            "event": "payment.captured",
            "payload": {
                "payment": {
                    "entity": {
                        "id": "pay_WH_777",
                        "order_id": "order_WH_01",
                        "amount": 29900,
                        "currency": "INR",
                        "status": "captured",
                    }
                }
            },
        }
        raw = json.dumps(payload).encode("utf-8")

        # Invalid webhook signature -> 401
        bad_wh = client.post(
            "/api/billing/webhook/razorpay",
            content=raw,
            headers={"X-Razorpay-Signature": "invalid", "X-Razorpay-Event-Id": "evt_1"},
        )
        assert bad_wh.status_code == 401

        # Valid payment.captured webhook activates subscription
        valid_sig = _sign_webhook("whsec_vaaniflow_test", raw)
        good_wh = client.post(
            "/api/billing/webhook/razorpay",
            content=raw,
            headers={"X-Razorpay-Signature": valid_sig, "X-Razorpay-Event-Id": "evt_capture_1"},
        )
        assert good_wh.status_code == 200
        assert good_wh.json()["ok"] is True

        sub = client.get("/api/billing/subscription", headers=headers).json()
        assert sub["plan"] == "pro"
        assert sub["status"] == "active"
        assert sub["usage"]["chat_turns_limit"] == 250
        assert sub["usage"]["image_gens_limit"] == 40

        # Duplicate webhook event ID must short-circuit cleanly
        dup_wh = client.post(
            "/api/billing/webhook/razorpay",
            content=raw,
            headers={"X-Razorpay-Signature": valid_sig, "X-Razorpay-Event-Id": "evt_capture_1"},
        )
        assert dup_wh.status_code == 200
        assert dup_wh.json().get("duplicate") is True

        # subscription.halted immediately strips Pro entitlements back to Free limits
        halted_payload = json.dumps(
            {
                "event": "subscription.halted",
                "payload": {
                    "subscription": {
                        "entity": {
                            "id": "sub_rzp_123",
                            "notes": {"user_id": reg["user"]["id"]},
                        }
                    }
                },
            }
        ).encode("utf-8")
        halted_res = client.post(
            "/api/billing/webhook/razorpay",
            content=halted_payload,
            headers={
                "X-Razorpay-Signature": _sign_webhook("whsec_vaaniflow_test", halted_payload),
                "X-Razorpay-Event-Id": "evt_halted_1",
            },
        )
        assert halted_res.status_code == 200
        halted_sub = client.get("/api/billing/subscription", headers=headers).json()
        assert halted_sub["plan"] == "free"
        assert halted_sub["status"] == "halted"


def test_subscription_expiry_enforces_free_limits_and_creator_unlimited(test_settings, monkeypatch) -> None:
    test_settings.owner_email = "creator@vaaniflow.ai"
    test_settings.razorpay_key_id = "rzp_test_vaaniflow123"
    test_settings.razorpay_key_secret = "rzp_secret_very_secure"
    test_settings.free_daily_chat_limit = 1
    test_settings.free_daily_image_limit = 1
    _mock_razorpay_http(monkeypatch, expected_order_id="order_EXP_1", payment_status="captured", payment_amount=29900)

    app = create_app(test_settings)
    with TestClient(app) as client:
        _setup_orchestrator(client, test_settings)

        # Register normal user + activate Pro
        reg = client.post(
            "/api/auth/register",
            json={"name": "Aarav", "email": "aarav@example.com", "password": "Password1!"},
        ).json()
        headers = {"Authorization": f"Bearer {reg['token']}"}

        client.post(
            "/api/billing/checkout/create",
            json={"plan": "pro", "billing_cycle": "monthly"},
            headers=headers,
        )
        sig = _sign_checkout("rzp_secret_very_secure", "order_EXP_1", "pay_EXP_1")
        assert (
            client.post(
                "/api/billing/checkout/verify",
                json={"razorpay_order_id": "order_EXP_1", "razorpay_payment_id": "pay_EXP_1", "razorpay_signature": sig},
                headers=headers,
            ).status_code
            == 200
        )

        # Simulate expired subscription by backdating current_period_end in DB
        past_end = (datetime.now(timezone.utc) - timedelta(days=2)).isoformat()
        with sqlite3.connect(test_settings.sqlite_db_path) as conn:
            conn.execute(
                "UPDATE subscriptions SET current_period_end = ? WHERE user_id = ?",
                (past_end, reg["user"]["id"]),
            )
            conn.commit()

        sub = client.get("/api/billing/subscription", headers=headers).json()
        assert sub["status"] == "expired"
        assert sub["plan"] == "free"
        assert sub["usage"]["chat_turns_limit"] == 1

        # Enforced against chat endpoint too: 1 free chat succeeds, 2nd fails 429
        assert (
            client.post(
                "/api/chat/turn",
                json={"message": "Hello", "preferred_language": "en", "include_audio": False},
                headers=headers,
            ).status_code
            == 200
        )
        assert (
            client.post(
                "/api/chat/turn",
                json={"message": "Second", "preferred_language": "en", "include_audio": False},
                headers=headers,
            ).status_code
            == 429
        )

        # Unauthorized admin/plan escalation rejected (403 / 402)
        assert client.get("/api/admin/overview", headers=headers).status_code == 403
        assert (
            client.patch(
                f"/api/admin/users/{reg['user']['id']}/plan",
                json={"plan": "ultra"},
                headers=headers,
            ).status_code
            == 403
        )

        # Creator account gets lifetime Creator access without payment & bypasses limits
        creator = client.post(
            "/api/auth/register",
            json={"name": "Creator", "email": "creator@vaaniflow.ai", "password": "Password1!"},
        ).json()
        c_headers = {"Authorization": f"Bearer {creator['token']}"}
        c_sub = client.get("/api/billing/subscription", headers=c_headers).json()
        assert c_sub["is_creator"] is True
        assert c_sub["plan"] == "creator"
        assert c_sub["membership_type"] == "lifetime"
        for i in range(3):
            assert (
                client.post(
                    "/api/chat/turn",
                    json={"message": f"Creator turn {i}", "preferred_language": "en", "include_audio": False},
                    headers=c_headers,
                ).status_code
                == 200
            )
