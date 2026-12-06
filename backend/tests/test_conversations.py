"""Tests for Conversation Management: auto-title, rename, search, pin/unpin, delete, export, auth & guest."""

import json
import sqlite3
from fastapi.testclient import TestClient

from app.db.repository import ConversationRepository
from app.main import create_app
from app.providers.factory import ProviderBundle
from app.services.orchestrator import TurnOrchestrator
from tests.conftest import FakeLLMProvider, FakeSTTProvider, FakeSearchProvider, FakeTTSProvider


def _make_client(test_settings) -> TestClient:
    app = create_app(test_settings)
    bundle = ProviderBundle(
        stt=FakeSTTProvider(),
        llm=FakeLLMProvider(),
        tts=FakeTTSProvider(),
        search=FakeSearchProvider(),
    )
    app.state.providers = bundle
    repo = ConversationRepository(test_settings.sqlite_db_path)
    app.state.orchestrator = TurnOrchestrator(
        settings=test_settings,
        repo=repo,
        stt=bundle.stt,
        llm=bundle.llm,
        tts=bundle.tts,
        search=bundle.search,
    )
    return TestClient(app)


def _register_user(client: TestClient, name: str, email: str) -> dict[str, str]:
    res = client.post(
        "/api/auth/register",
        json={"name": name, "email": email, "password": "Password1!"},
    )
    assert res.status_code in (200, 201)
    body = res.json()
    return {"Authorization": f"Bearer {body['token']}", "user_id": body["user"]["id"]}


def test_auto_title_and_rename_preservation(test_settings) -> None:
    with _make_client(test_settings) as client:
        auth = _register_user(client, "Asha", "asha@example.com")
        headers = {"Authorization": auth["Authorization"]}

        # Auto-generated title strips polite filler and capitalizes first query cleanly
        turn1 = client.post(
            "/api/chat/turn",
            json={
                "message": "can you explain photosynthesis in simple steps",
                "preferred_language": "en",
                "include_audio": False,
            },
            headers=headers,
        )
        assert turn1.status_code == 200
        conv_id = turn1.json()["conversation_id"]

        listed = client.get("/api/conversations", headers=headers).json()
        assert len(listed) == 1
        assert listed[0]["id"] == conv_id
        assert listed[0]["title"].startswith("Explain photosynthesis")

        # Validation rejects whitespace-only rename
        blank = client.patch(
            f"/api/conversations/{conv_id}/rename",
            json={"title": "    "},
            headers=headers,
        )
        assert blank.status_code == 422

        # Rename trims whitespace and marks title_is_custom=True
        renamed = client.patch(
            f"/api/conversations/{conv_id}/rename",
            json={"title": "  Biology   Revision Notes  "},
            headers=headers,
        )
        assert renamed.status_code == 200
        assert renamed.json()["title"] == "Biology Revision Notes"
        assert renamed.json()["title_is_custom"] is True

        # Follow-up turn must NOT overwrite manually renamed title
        turn2 = client.post(
            "/api/chat/turn",
            json={
                "conversation_id": conv_id,
                "message": "Give me a quick quiz now",
                "preferred_language": "en",
                "include_audio": False,
            },
            headers=headers,
        )
        assert turn2.status_code == 200
        detail = client.get(f"/api/conversations/{conv_id}", headers=headers).json()
        assert detail["title"] == "Biology Revision Notes"


def test_search_by_title_and_message_content_plus_pin_ordering(test_settings) -> None:
    with _make_client(test_settings) as client:
        auth = _register_user(client, "Dev", "dev@example.com")
        headers = {"Authorization": auth["Authorization"]}

        c1 = client.post(
            "/api/chat/turn",
            json={
                "message": "Plan my 3 day Kyoto itinerary with temples",
                "preferred_language": "en",
                "include_audio": False,
            },
            headers=headers,
        ).json()["conversation_id"]

        c2 = client.post(
            "/api/chat/turn",
            json={
                "message": "Compare electric scooters for Pune commute",
                "preferred_language": "en",
                "include_audio": False,
            },
            headers=headers,
        ).json()["conversation_id"]

        # Rename c1 so Kyoto isn't in title, testing message-content search
        client.patch(
            f"/api/conversations/{c1}/rename",
            json={"title": "Japan Autumn Trip"},
            headers=headers,
        )

        # Search matching message body inside c1
        msg_hits = client.get("/api/conversations/search?q=Kyoto", headers=headers)
        assert msg_hits.status_code == 200
        hits = msg_hits.json()
        assert len(hits) == 1
        assert hits[0]["id"] == c1
        assert hits[0]["match_field"] == "message"
        assert "kyoto" in (hits[0]["match_snippet"] or "").lower()

        # Wildcard characters (%) must be treated literally, not match all rows
        wild = client.get("/api/conversations/search?q=%25%25%25", headers=headers)
        assert wild.status_code == 200
        assert wild.json() == []

        # Pinning c1 moves it above c2 even when c2 was updated more recently
        pinned = client.patch(
            f"/api/conversations/{c1}/pin",
            json={"is_pinned": True},
            headers=headers,
        )
        assert pinned.status_code == 200
        assert pinned.json()["is_pinned"] is True

        ordered = client.get("/api/conversations", headers=headers).json()
        assert ordered[0]["id"] == c1
        assert ordered[0]["is_pinned"] is True
        assert ordered[1]["id"] == c2

        # Unpinning restores recency order (c2 updated after c1)
        unpinned = client.patch(
            f"/api/conversations/{c1}/pin",
            json={"is_pinned": False},
            headers=headers,
        )
        assert unpinned.status_code == 200
        assert unpinned.json()["is_pinned"] is False
        reordered = client.get("/api/conversations", headers=headers).json()
        assert reordered[0]["id"] == c2


def test_export_txt_markdown_json_without_internal_ids_and_delete(test_settings) -> None:
    with _make_client(test_settings) as client:
        auth = _register_user(client, "Mira", "mira@example.com")
        headers = {"Authorization": auth["Authorization"]}

        turn = client.post(
            "/api/chat/turn",
            json={
                "message": "Tell me about Marathi poetry and मराठी साहित्य",
                "preferred_language": "mr",
                "include_audio": False,
            },
            headers=headers,
        ).json()
        conv_id = turn["conversation_id"]
        user_id = auth["user_id"]

        client.patch(
            f"/api/conversations/{conv_id}/rename",
            json={"title": "Marathi Literature / Poetry"},
            headers=headers,
        )

        # Export TXT
        txt_res = client.get(f"/api/conversations/{conv_id}/export?format=txt", headers=headers)
        assert txt_res.status_code == 200
        assert "text/plain" in txt_res.headers["content-type"]
        assert ".txt" in txt_res.headers["content-disposition"]
        txt_body = txt_res.text
        assert "Marathi Literature / Poetry" in txt_body
        assert "मराठी साहित्य" in txt_body
        assert conv_id not in txt_body
        assert user_id not in txt_body

        # Export Markdown
        md_res = client.get(f"/api/conversations/{conv_id}/export?format=md", headers=headers)
        assert md_res.status_code == 200
        assert "text/markdown" in md_res.headers["content-type"]
        assert "# Marathi Literature / Poetry" in md_res.text
        assert conv_id not in md_res.text
        assert user_id not in md_res.text

        # Export JSON — verify structured fields and zero internal IDs/secrets
        json_res = client.get(f"/api/conversations/{conv_id}/export?format=json", headers=headers)
        assert json_res.status_code == 200
        exported = json.loads(json_res.text)
        assert exported["title"] == "Marathi Literature / Poetry"
        assert exported["message_count"] == 2
        assert len(exported["messages"]) == 2
        assert "id" not in exported
        assert "user_id" not in exported
        for msg in exported["messages"]:
            assert "id" not in msg
            assert "conversation_id" not in msg
            assert msg["role"] in ("user", "assistant")
            assert "created_at" in msg

        # Delete permanently removes conversation AND associated messages
        deleted = client.delete(f"/api/conversations/{conv_id}", headers=headers)
        assert deleted.status_code == 200
        assert client.get(f"/api/conversations/{conv_id}", headers=headers).status_code == 404

        with sqlite3.connect(test_settings.sqlite_db_path) as conn:
            msg_count = conn.execute(
                "SELECT COUNT(*) FROM messages WHERE conversation_id = ?",
                (conv_id,),
            ).fetchone()[0]
        assert msg_count == 0


def test_ownership_isolation_and_guest_mode_restrictions(test_settings) -> None:
    with _make_client(test_settings) as client:
        owner = _register_user(client, "Owner", "owner1@example.com")
        other = _register_user(client, "Other", "other2@example.com")
        owner_headers = {"Authorization": owner["Authorization"]}
        other_headers = {"Authorization": other["Authorization"]}
        guest_headers = {"X-Guest-Session": "guest-test-session-123456"}

        conv_id = client.post(
            "/api/chat/turn",
            json={"message": "Secret project roadmap notes", "preferred_language": "en", "include_audio": False},
            headers=owner_headers,
        ).json()["conversation_id"]

        # Another user cannot search, read, rename, pin, export, or delete owner's conversation
        assert client.get("/api/conversations/search?q=roadmap", headers=other_headers).json() == []
        assert client.get(f"/api/conversations/{conv_id}", headers=other_headers).status_code == 404
        assert (
            client.patch(
                f"/api/conversations/{conv_id}/rename",
                json={"title": "Hijacked"},
                headers=other_headers,
            ).status_code
            == 404
        )
        assert (
            client.patch(
                f"/api/conversations/{conv_id}/pin",
                json={"is_pinned": True},
                headers=other_headers,
            ).status_code
            == 404
        )
        assert client.get(f"/api/conversations/{conv_id}/export?format=json", headers=other_headers).status_code == 404
        assert client.delete(f"/api/conversations/{conv_id}", headers=other_headers).status_code == 404

        # Guest mode: list/search return empty list; management endpoints return 403; voice/chat turns still work
        assert client.get("/api/conversations", headers=guest_headers).json() == []
        assert client.get("/api/conversations/search?q=roadmap", headers=guest_headers).json() == []
        assert (
            client.patch(
                f"/api/conversations/{conv_id}/rename",
                json={"title": "Guest"},
                headers=guest_headers,
            ).status_code
            == 403
        )
        assert (
            client.patch(
                f"/api/conversations/{conv_id}/pin",
                json={"is_pinned": True},
                headers=guest_headers,
            ).status_code
            == 403
        )
        assert client.get(f"/api/conversations/{conv_id}/export?format=txt", headers=guest_headers).status_code == 403
        assert client.delete(f"/api/conversations/{conv_id}", headers=guest_headers).status_code == 403

        guest_turn = client.post(
            "/api/chat/turn",
            json={"message": "Hello as guest", "preferred_language": "en", "include_audio": False},
            headers=guest_headers,
        )
        assert guest_turn.status_code == 200


def test_legacy_conversations_table_migration_succeeds(test_settings) -> None:
    """Verify init_db cleanly migrates existing DBs that predate is_pinned/pinned_at/title_is_custom."""
    with sqlite3.connect(test_settings.sqlite_db_path) as conn:
        conn.execute(
            """
            CREATE TABLE conversations (
                id TEXT PRIMARY KEY,
                user_id TEXT,
                title TEXT NOT NULL,
                preferred_language TEXT NOT NULL DEFAULT 'auto',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            INSERT INTO conversations (id, user_id, title, preferred_language, created_at, updated_at)
            VALUES ('legacy-1', NULL, 'Old Chat', 'en', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
            """
        )
        conn.commit()

    with _make_client(test_settings) as client:
        listed = client.get("/api/conversations").json()
        assert len(listed) == 1
        assert listed[0]["id"] == "legacy-1"
        assert listed[0]["is_pinned"] is False
        assert listed[0]["title"] == "Old Chat"

