"""End-to-end tests for Google OAuth 2.0 Authorization Code flow, CSRF state, token verification, and error handling."""

from urllib.parse import parse_qs, urlparse
from fastapi.testclient import TestClient

from app.api import auth as auth_module
from app.main import create_app


def _configure_google(test_settings) -> None:
    test_settings.google_client_id = "test-google-client-id.apps.googleusercontent.com"
    test_settings.google_client_secret = "test-google-client-secret-value"
    test_settings.google_redirect_uri = "http://127.0.0.1:8000/api/auth/google/callback"


def test_google_missing_env_vars_returns_clear_503(test_settings) -> None:
    test_settings.google_client_id = ""
    test_settings.google_client_secret = ""
    test_settings.google_redirect_uri = ""
    app = create_app(test_settings)
    with TestClient(app) as client:
        cfg = client.get("/api/auth/config")
        assert cfg.status_code == 200
        assert cfg.json()["google_enabled"] is False
        assert "test-google-client-secret" not in cfg.text

        start = client.get(
            "/api/auth/google/start",
            params={"frontend_origin": "http://127.0.0.1:5173"},
        )
        assert start.status_code == 503
        detail = start.json()["detail"]
        assert "GOOGLE_CLIENT_ID" in detail
        assert "GOOGLE_CLIENT_SECRET" in detail
        assert "GOOGLE_REDIRECT_URI" in detail


def test_google_oauth_signup_existing_login_logout_and_security(
    test_settings, monkeypatch
) -> None:
    _configure_google(test_settings)

    class _FakeTokenResp:
        status_code = 200

        def json(self):
            return {"id_token": "mock.google.id.token"}

    class _FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, data=None):
            assert url == "https://oauth2.googleapis.com/token"
            assert data["client_id"] == test_settings.google_client_id
            assert data["client_secret"] == test_settings.google_client_secret
            assert data["redirect_uri"] == test_settings.google_redirect_uri
            assert data["grant_type"] == "authorization_code"
            return _FakeTokenResp()

    mock_claims = {
        "iss": "https://accounts.google.com",
        "aud": test_settings.google_client_id,
        "email": "ananya@example.com",
        "email_verified": True,
        "name": "Ananya Sharma",
        "picture": "https://lh3.googleusercontent.com/a/ananya-avatar",
    }

    monkeypatch.setattr(auth_module.httpx, "AsyncClient", _FakeAsyncClient)
    monkeypatch.setattr(
        auth_module.google_id_token,
        "verify_oauth2_token",
        lambda token, req, cid: mock_claims,
    )

    app = create_app(test_settings)
    with TestClient(app) as client:
        # Never expose client secret on public endpoints
        cfg = client.get("/api/auth/config")
        assert cfg.status_code == 200
        assert cfg.json()["google_enabled"] is True
        assert test_settings.google_client_secret not in cfg.text

        # Open redirect check: disallowed origin is rejected cleanly
        bad_origin = client.get(
            "/api/auth/google/start",
            params={"frontend_origin": "https://evil-phishing.example.com"},
        )
        assert bad_origin.status_code == 400

        # 1. Start Google OAuth for new user
        start1 = client.get(
            "/api/auth/google/start",
            params={"frontend_origin": "http://127.0.0.1:5173"},
        )
        assert start1.status_code == 200
        auth_url = start1.json()["auth_url"]
        parsed_auth = urlparse(auth_url)
        assert parsed_auth.netloc == "accounts.google.com"
        state1 = parse_qs(parsed_auth.query)["state"][0]

        # Callback exchanges code, verifies ID token, redirects with single-use oauth_code
        cb1 = client.get(
            "/api/auth/google/callback",
            params={"code": "google-auth-code-1", "state": state1},
            follow_redirects=False,
        )
        assert cb1.status_code == 302
        loc1 = cb1.headers["location"]
        assert loc1.startswith("http://127.0.0.1:5173/#oauth_code=")
        handoff_code1 = parse_qs(urlparse(loc1).fragment)["oauth_code"][0]

        # Replaying CSRF state must fail cleanly
        replay_cb = client.get(
            "/api/auth/google/callback",
            params={"code": "google-auth-code-1", "state": state1},
            follow_redirects=False,
        )
        assert replay_cb.status_code == 302
        assert "auth_error=" in replay_cb.headers["location"]

        # Redeem one-time handoff code for VaaniFlow session + profile
        ex1 = client.post("/api/auth/google/exchange", json={"code": handoff_code1})
        assert ex1.status_code == 200
        data1 = ex1.json()
        assert data1["user"]["email"] == "ananya@example.com"
        assert data1["user"]["name"] == "Ananya Sharma"
        assert (
            data1["user"]["avatar_url"]
            == "https://lh3.googleusercontent.com/a/ananya-avatar"
        )
        assert data1["user"]["provider"] == "google"
        first_user_id = data1["user"]["id"]

        # One-time code cannot be exchanged twice
        assert (
            client.post("/api/auth/google/exchange", json={"code": handoff_code1}).status_code
            == 400
        )

        # Logout revokes session
        h1 = {"Authorization": f"Bearer {data1['token']}"}
        assert client.get("/api/auth/me", headers=h1).status_code == 200
        assert client.post("/api/auth/logout", headers=h1).status_code == 200
        assert client.get("/api/auth/me", headers=h1).status_code == 401

        # 2. Existing user logs back in with Google -> NO duplicate account created
        mock_claims["picture"] = "https://lh3.googleusercontent.com/a/ananya-new-avatar"
        start2 = client.get(
            "/api/auth/google/start",
            params={"frontend_origin": "http://127.0.0.1:5173"},
        )
        state2 = parse_qs(urlparse(start2.json()["auth_url"]).query)["state"][0]
        cb2 = client.get(
            "/api/auth/google/callback",
            params={"code": "google-auth-code-2", "state": state2},
            follow_redirects=False,
        )
        handoff_code2 = parse_qs(urlparse(cb2.headers["location"]).fragment)["oauth_code"][0]
        ex2 = client.post("/api/auth/google/exchange", json={"code": handoff_code2})
        assert ex2.status_code == 200
        data2 = ex2.json()
        assert data2["user"]["id"] == first_user_id
        assert (
            data2["user"]["avatar_url"]
            == "https://lh3.googleusercontent.com/a/ananya-new-avatar"
        )


def test_google_oauth_cancelled_and_invalid_claims(test_settings, monkeypatch) -> None:
    _configure_google(test_settings)
    app = create_app(test_settings)
    with TestClient(app) as client:
        # User clicks Cancel on Google screen
        start = client.get(
            "/api/auth/google/start",
            params={"frontend_origin": "http://127.0.0.1:5173"},
        )
        state = parse_qs(urlparse(start.json()["auth_url"]).query)["state"][0]
        cancelled = client.get(
            "/api/auth/google/callback",
            params={"error": "access_denied", "state": state},
            follow_redirects=False,
        )
        assert cancelled.status_code == 302
        assert "auth_error=" in cancelled.headers["location"]
        assert "cancelled" in cancelled.headers["location"].lower()

        # Invalid issuer / unverified email rejected cleanly
        class _OkTokenResp:
            status_code = 200

            def json(self):
                return {"id_token": "bad.issuer.token"}

        class _OkClient:
            def __init__(self, *args, **kwargs):
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def post(self, url, data=None):
                return _OkTokenResp()

        monkeypatch.setattr(auth_module.httpx, "AsyncClient", _OkClient)
        monkeypatch.setattr(
            auth_module.google_id_token,
            "verify_oauth2_token",
            lambda t, r, cid: {
                "iss": "https://untrusted-issuer.example.com",
                "email": "spoof@example.com",
                "email_verified": True,
            },
        )
        start2 = client.get(
            "/api/auth/google/start",
            params={"frontend_origin": "http://127.0.0.1:5173"},
        )
        state2 = parse_qs(urlparse(start2.json()["auth_url"]).query)["state"][0]
        bad_iss = client.get(
            "/api/auth/google/callback",
            params={"code": "code-bad-iss", "state": state2},
            follow_redirects=False,
        )
        assert bad_iss.status_code == 302
        assert "auth_error=" in bad_iss.headers["location"]
