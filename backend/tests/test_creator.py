"""Tests for Creator Owner role, server-side OWNER_EMAIL RBAC, unlimited quotas, and Admin controls."""

from fastapi.testclient import TestClient

from app.main import create_app
from app.providers.base import GeneratedImageBytes
from app.providers.factory import ProviderBundle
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


def test_creator_rbac_unlimited_access_and_admin_controls(test_settings) -> None:
    test_settings.owner_email = "founder@vaaniflow.ai"
    test_settings.free_daily_chat_limit = 1
    test_settings.free_daily_image_limit = 1
    app = create_app(test_settings)

    with TestClient(app) as client:
        bundle = ProviderBundle(
            stt=FakeSTTProvider(),
            llm=FakeLLMProvider(),
            tts=FakeTTSProvider(),
            search=FakeSearchProvider(),
            image=FakeImageProvider(),
        )
        client.app.state.providers = bundle
        client.app.state.orchestrator = TurnOrchestrator(
            settings=test_settings,
            repo=client.app.state.repo,
            stt=bundle.stt,
            llm=bundle.llm,
            tts=bundle.tts,
            search=bundle.search,
            image=bundle.image,
        )

        # Public endpoints MUST NEVER expose owner_email secret
        auth_cfg_text = client.get("/api/auth/config").text
        plans_text = client.get("/api/billing/plans").text
        assert "founder@vaaniflow.ai" not in auth_cfg_text
        assert "founder@vaaniflow.ai" not in plans_text

        # Ordinary user cannot elevate self or access /api/admin/*
        user_reg = client.post(
            "/api/auth/register",
            json={"name": "Normal User", "email": "normal@example.com", "password": "Password1!"},
        ).json()
        assert user_reg["user"]["role"] == "user"
        assert user_reg["user"]["plan"] == "free"
        assert user_reg["user"]["is_creator"] is False

        u_headers = {"Authorization": f"Bearer {user_reg['token']}"}
        assert client.get("/api/admin/overview", headers=u_headers).status_code == 403
        assert (
            client.patch(
                f"/api/admin/users/{user_reg['user']['id']}/plan",
                json={"plan": "ultra"},
                headers=u_headers,
            ).status_code
            == 403
        )
        assert (
            client.patch("/api/auth/plan", json={"plan": "creator"}, headers=u_headers).status_code
            == 422
        )

        # Designated OWNER_EMAIL account receives Creator role & lifetime plan automatically
        creator_reg = client.post(
            "/api/auth/register",
            json={
                "name": "Platform Creator",
                "email": "Founder@VaaniFlow.ai",  # case-insensitive match
                "password": "CreatorStrongPassword99!",
            },
        ).json()
        assert creator_reg["user"]["role"] == "creator"
        assert creator_reg["user"]["plan"] == "creator"
        assert creator_reg["user"]["is_creator"] is True
        c_headers = {"Authorization": f"Bearer {creator_reg['token']}"}

        # Creator subscription is lifetime Rs 0 with unlimited quotas & blocks checkout
        sub = client.get("/api/billing/subscription", headers=c_headers).json()
        assert sub["is_creator"] is True
        assert sub["plan"] == "creator"
        assert sub["billing_cycle"] == "lifetime"
        assert sub["usage"]["chat_turns_limit"] >= 999999

        assert (
            client.post(
                "/api/billing/checkout/order",
                json={"plan": "pro", "billing_cycle": "monthly"},
                headers=c_headers,
            ).status_code
            == 400
        )

        # Creator bypasses all daily free limits cleanly (3 chats & 2 image gens succeed)
        for i in range(3):
            res = client.post(
                "/api/chat/turn",
                json={"message": f"Creator prompt {i}", "preferred_language": "en", "include_audio": False},
                headers=c_headers,
            )
            assert res.status_code == 200
        for j in range(2):
            img_res = client.post(
                "/api/images/generate",
                json={"prompt": f"Creator emerald artwork {j}"},
                headers=c_headers,
            )
            assert img_res.status_code == 200

        # Creator accesses Admin Overview (never exposes password hashes), promotes normal user, adjusts limits
        overview = client.get("/api/admin/overview", headers=c_headers)
        assert overview.status_code == 200
        assert "password_hash" not in overview.text
        assert overview.json()["total_users"] == 2

        updated = client.patch(
            f"/api/admin/users/{user_reg['user']['id']}/plan",
            json={"plan": "ultra"},
            headers=c_headers,
        )
        assert updated.status_code == 200
        assert client.get("/api/auth/me", headers=u_headers).json()["plan"] == "ultra"

        new_limits = client.patch(
            "/api/admin/limits",
            json={
                "guest_max_turns": 8,
                "free_daily_chat_limit": 25,
                "free_daily_image_limit": 5,
                "pro_daily_chat_limit": 300,
                "pro_daily_image_limit": 50,
                "ultra_daily_chat_limit": 2000,
                "ultra_daily_image_limit": 250,
            },
            headers=c_headers,
        )
        assert new_limits.status_code == 200
        assert new_limits.json()["limits"]["free_daily_chat_limit"] == 25
        assert client.get("/api/auth/config").json()["guest_max_turns"] == 8


def test_creator_bootstrap_seed_survives_fresh_database(tmp_path) -> None:
    from app.config import Settings

    s = Settings(
        sqlite_db_path=str(tmp_path / "ephemeral.db"),
        owner_email="founder@vaaniflow.ai",
        owner_bootstrap_password="BootstrapOwnerPassword1!",
        owner_name="Samrudhi Jadhav",
    )
    app = create_app(s)
    with TestClient(app) as client:
        login = client.post(
            "/api/auth/login",
            json={
                "email": "founder@vaaniflow.ai",
                "password": "BootstrapOwnerPassword1!",
            },
        )
        assert login.status_code == 200
        body = login.json()
        assert body["user"]["role"] == "creator"
        assert body["user"]["plan"] == "creator"
        assert body["user"]["is_creator"] is True
        assert body["user"]["name"] == "Samrudhi Jadhav"
