"""Authentication, human verification, guest limits, user isolation, and tier tests."""

import re
from fastapi.testclient import TestClient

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
                image_bytes=b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde",
                mime_type="image/png",
                aspect_ratio=aspect_ratio,
                provider=self.name,
            )
        ]


def _setup_client(client: TestClient, test_settings) -> None:
    client.app.state.orchestrator = TurnOrchestrator(
        settings=test_settings,
        repo=client.app.state.repo,
        stt=FakeSTTProvider(),
        llm=FakeLLMProvider(),
        tts=FakeTTSProvider(),
        search=FakeSearchProvider(),
        image=FakeImageProvider(),
    )


def _solve_challenge(client: TestClient) -> dict[str, str]:
    res = client.get("/api/auth/challenge")
    assert res.status_code == 200
    payload = res.json()
    match = re.search(r"(-?\d+)\s*([+\-])\s*(-?\d+)", payload["question"])
    assert match is not None
    a = int(match.group(1))
    op = match.group(2)
    b = int(match.group(3))
    answer = str(a + b if op == "+" else a - b)
    return {
        "challenge_id": payload["challenge_id"],
        "challenge_token": payload["challenge_token"],
        "challenge_answer": answer,
    }


def test_register_login_me_logout_and_plan_upgrade(test_settings) -> None:
    app = create_app(test_settings)
    with TestClient(app) as client:
        _setup_client(client, test_settings)

        # Auth config
        cfg = client.get("/api/auth/config")
        assert cfg.status_code == 200
        assert cfg.json()["guest_max_turns"] == 5

        # Wrong challenge fails when supplied
        bad_reg = client.post(
            "/api/auth/register",
            json={
                "name": "Aarav",
                "email": "aarav@example.com",
                "password": "StrongPassword1!",
                "challenge_token": "tampered.token",
                "challenge_answer": "999",
            },
        )
        assert bad_reg.status_code == 400

        # Solve optional human check and register
        challenge = _solve_challenge(client)
        reg = client.post(
            "/api/auth/register",
            json={
                "name": "Aarav",
                "email": "aarav@example.com",
                "password": "StrongPassword1!",
                **challenge,
            },
        )
        assert reg.status_code == 201
        data = reg.json()
        token = data["token"]
        assert data["user"]["email"] == "aarav@example.com"
        assert data["user"]["plan"] == "free"
        headers = {"Authorization": f"Bearer {token}"}

        # /me returns profile
        me = client.get("/api/auth/me", headers=headers)
        assert me.status_code == 200
        assert me.json()["name"] == "Aarav"

        # Direct unpaid plan escalation via /auth/plan is blocked (requires Razorpay verification)
        unpaid_upgrade = client.patch("/api/auth/plan", json={"plan": "pro"}, headers=headers)
        assert unpaid_upgrade.status_code == 402
        assert client.get("/api/auth/me", headers=headers).json()["plan"] == "free"

        # Logout revokes session
        out = client.post("/api/auth/logout", headers=headers)
        assert out.status_code == 200
        assert client.get("/api/auth/me", headers=headers).status_code == 401

        # Wrong password rejected
        bad_login = client.post(
            "/api/auth/login",
            json={"email": "aarav@example.com", "password": "WrongPassword!"},
        )
        assert bad_login.status_code == 401

        # Valid login returns fresh session with persisted plan
        good_login = client.post(
            "/api/auth/login",
            json={"email": "aarav@example.com", "password": "StrongPassword1!"},
        )
        assert good_login.status_code == 200
        assert good_login.json()["user"]["plan"] == "free"


def test_forgot_and_reset_password_flow(test_settings) -> None:
    test_settings.app_env = "development"
    app = create_app(test_settings)
    with TestClient(app) as client:
        _setup_client(client, test_settings)

        reg = client.post(
            "/api/auth/register",
            json={
                "name": "Mira",
                "email": "mira@example.com",
                "password": "OldPassword123",
            },
        )
        assert reg.status_code == 201

        forgot = client.post("/api/auth/forgot-password", json={"email": "mira@example.com"})
        assert forgot.status_code == 200
        reset_code = forgot.json().get("dev_reset_code")
        assert reset_code and len(reset_code) == 6

        reset = client.post(
            "/api/auth/reset-password",
            json={
                "email": "mira@example.com",
                "code": reset_code,
                "new_password": "NewPassword456",
            },
        )
        assert reset.status_code == 200

        assert (
            client.post(
                "/api/auth/login",
                json={"email": "mira@example.com", "password": "OldPassword123"},
            ).status_code
            == 401
        )
        assert (
            client.post(
                "/api/auth/login",
                json={"email": "mira@example.com", "password": "NewPassword456"},
            ).status_code
            == 200
        )


def test_user_conversation_and_memory_isolation(test_settings) -> None:
    app = create_app(test_settings)
    with TestClient(app) as client:
        _setup_client(client, test_settings)

        u1 = client.post(
            "/api/auth/register",
            json={"name": "User One", "email": "u1@example.com", "password": "Password1!"},
        ).json()["token"]
        u2 = client.post(
            "/api/auth/register",
            json={"name": "User Two", "email": "u2@example.com", "password": "Password2!"},
        ).json()["token"]
        h1 = {"Authorization": f"Bearer {u1}"}
        h2 = {"Authorization": f"Bearer {u2}"}

        # User 1 creates conversation + memory
        t1 = client.post(
            "/api/chat/turn",
            json={"message": "Hello from user one", "preferred_language": "en", "include_audio": False},
            headers=h1,
        )
        assert t1.status_code == 200
        c1_id = t1.json()["conversation_id"]

        m1 = client.post("/api/memory", json={"content": "User 1 likes espresso"}, headers=h1)
        assert m1.status_code == 201

        # User 2 cannot see User 1's conversation or memories
        u2_convs = client.get("/api/conversations", headers=h2).json()
        assert all(c["id"] != c1_id for c in u2_convs)
        assert client.get(f"/api/conversations/{c1_id}", headers=h2).status_code == 404
        assert client.get("/api/memory", headers=h2).json()["items"] == []


def test_guest_mode_limits_and_feature_gates(test_settings) -> None:
    app = create_app(test_settings)
    with TestClient(app) as client:
        _setup_client(client, test_settings)
        guest_headers = {"X-Guest-Session": "guest-test-session-123"}

        # Guests get empty ephemeral history list and blocked memory/image gen
        assert client.get("/api/conversations", headers=guest_headers).json() == []
        assert client.get("/api/memory", headers=guest_headers).json()["items"] == []
        assert (
            client.post(
                "/api/memory",
                json={"content": "Remember me"},
                headers=guest_headers,
            ).status_code
            == 403
        )
        assert (
            client.post(
                "/api/images/generate",
                json={"prompt": "Emerald city"},
                headers=guest_headers,
            ).status_code
            == 403
        )

        # Guest can run up to guest_max_turns (5), then gets 403
        for idx in range(5):
            r = client.post(
                "/api/chat/turn",
                json={"message": f"Guest question {idx}", "preferred_language": "en", "include_audio": False},
                headers=guest_headers,
            )
            assert r.status_code == 200

        status = client.get("/api/auth/guest", headers=guest_headers).json()
        assert status["turns_used"] == 5
        assert status["remaining_turns"] == 0

        blocked = client.post(
            "/api/chat/turn",
            json={"message": "One more question", "preferred_language": "en", "include_audio": False},
            headers=guest_headers,
        )
        assert blocked.status_code == 403
