"""Repository for conversations, messages, and privacy-first user memory stored in SQLite."""

from datetime import datetime, timedelta, timezone
import json
from typing import Optional
import uuid

from app.db.database import get_connection
from app.models.schemas import (
    ActionCardPayload,
    AnswerMode,
    BillingCycle,
    BillingPaymentRecord,
    ConversationDetail,
    ConversationSummary,
    GeneratedImageRecord,
    ImageAttachment,
    KnowledgeBasis,
    MemoryItem,
    MessageRecord,
    PreferredLanguage,
    SearchSource,
    SubscriptionStatus,
    UserPlan,
    UserProfile,
)
from app.services.plans import normalize_plan_name


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


class ConversationRepository:
    """Data-access layer for conversations, turn messages, and opt-in memories."""

    def __init__(self, db_path: str) -> None:
        self.db_path = db_path

    async def create_conversation(
        self,
        title: str = "New Conversation",
        preferred_language: PreferredLanguage = "auto",
        user_id: Optional[str] = None,
    ) -> ConversationSummary:
        conv_id = str(uuid.uuid4())
        now = _utc_now()
        clean_title = title.strip() or "New Conversation"
        conn = await get_connection(self.db_path)
        try:
            await conn.execute(
                """
                INSERT INTO conversations (id, user_id, title, preferred_language, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (conv_id, user_id, clean_title, preferred_language, now, now),
            )
            await conn.commit()
            return ConversationSummary(
                id=conv_id,
                title=clean_title,
                preferred_language=preferred_language,
                created_at=now,
                updated_at=now,
                message_count=0,
            )
        finally:
            await conn.close()

    async def list_conversations(
        self, limit: int = 50, user_id: Optional[str] = None
    ) -> list[ConversationSummary]:
        conn = await get_connection(self.db_path)
        try:
            if user_id is not None:
                cursor = await conn.execute(
                    """
                    SELECT
                        c.id,
                        c.title,
                        c.preferred_language,
                        c.created_at,
                        c.updated_at,
                        COUNT(m.id) AS message_count
                    FROM conversations c
                    LEFT JOIN messages m ON m.conversation_id = c.id
                    WHERE c.user_id = ?
                    GROUP BY c.id
                    ORDER BY c.updated_at DESC
                    LIMIT ?
                    """,
                    (user_id, limit),
                )
            else:
                cursor = await conn.execute(
                    """
                    SELECT
                        c.id,
                        c.title,
                        c.preferred_language,
                        c.created_at,
                        c.updated_at,
                        COUNT(m.id) AS message_count
                    FROM conversations c
                    LEFT JOIN messages m ON m.conversation_id = c.id
                    WHERE c.user_id IS NULL
                    GROUP BY c.id
                    ORDER BY c.updated_at DESC
                    LIMIT ?
                    """,
                    (limit,),
                )
            rows = await cursor.fetchall()
            return [
                ConversationSummary(
                    id=row["id"],
                    title=row["title"],
                    preferred_language=row["preferred_language"],
                    created_at=row["created_at"],
                    updated_at=row["updated_at"],
                    message_count=row["message_count"],
                )
                for row in rows
            ]
        finally:
            await conn.close()

    async def get_conversation(
        self, conversation_id: str, user_id: Optional[str] = None
    ) -> Optional[ConversationDetail]:
        conn = await get_connection(self.db_path)
        try:
            if user_id is not None:
                cur = await conn.execute(
                    "SELECT id, title, preferred_language, created_at, updated_at FROM conversations WHERE id = ? AND user_id = ?",
                    (conversation_id, user_id),
                )
            else:
                cur = await conn.execute(
                    "SELECT id, title, preferred_language, created_at, updated_at FROM conversations WHERE id = ? AND user_id IS NULL",
                    (conversation_id,),
                )
            conv_row = await cur.fetchone()
            if not conv_row:
                return None

            msg_cur = await conn.execute(
                """
                SELECT id, conversation_id, role, content, language,
                       knowledge_basis, search_query, sources_json,
                       answer_mode, research_mode, action_card_json, followups_json,
                       attachments_json, generated_images_json, created_at
                FROM messages
                WHERE conversation_id = ?
                ORDER BY created_at ASC
                """,
                (conversation_id,),
            )
            msg_rows = await msg_cur.fetchall()
            messages = [self._row_to_message(r) for r in msg_rows]
            return ConversationDetail(
                id=conv_row["id"],
                title=conv_row["title"],
                preferred_language=conv_row["preferred_language"],
                created_at=conv_row["created_at"],
                updated_at=conv_row["updated_at"],
                messages=messages,
            )
        finally:
            await conn.close()

    async def get_recent_messages(
        self, conversation_id: str, limit: int = 10
    ) -> list[dict[str, str]]:
        conn = await get_connection(self.db_path)
        try:
            cur = await conn.execute(
                """
                SELECT role, content, attachments_json
                FROM messages
                WHERE conversation_id = ?
                ORDER BY created_at DESC
                LIMIT ?
                """,
                (conversation_id, limit),
            )
            rows = await cur.fetchall()
            ordered = list(reversed(rows))
            items: list[dict[str, str]] = []
            for row in ordered:
                text = str(row["content"] or "")
                raw_att = row["attachments_json"] if "attachments_json" in row.keys() else "[]"
                try:
                    att_list = json.loads(raw_att or "[]")
                except json.JSONDecodeError:
                    att_list = []
                if att_list and row["role"] == "user":
                    names = ", ".join(
                        str(a.get("filename") or "image")
                        for a in att_list
                        if isinstance(a, dict)
                    )
                    if names:
                        text = f"{text}\n[User attached image(s): {names}]"
                items.append({"role": row["role"], "content": text})
            return items
        finally:
            await conn.close()

    async def get_recent_user_attachments(
        self, conversation_id: str, max_images: int = 2
    ) -> list[ImageAttachment]:
        conn = await get_connection(self.db_path)
        try:
            cur = await conn.execute(
                """
                SELECT attachments_json
                FROM messages
                WHERE conversation_id = ? AND role = 'user' AND attachments_json != '[]'
                ORDER BY created_at DESC
                LIMIT 3
                """,
                (conversation_id,),
            )
            rows = await cur.fetchall()
            collected: list[ImageAttachment] = []
            for row in rows:
                try:
                    raw = json.loads(row["attachments_json"] or "[]")
                except json.JSONDecodeError:
                    continue
                for item in raw:
                    if isinstance(item, dict):
                        try:
                            collected.append(ImageAttachment(**item))
                        except Exception:
                            continue
                    if len(collected) >= max_images:
                        return collected
            return collected
        finally:
            await conn.close()

    async def get_last_assistant_language(self, conversation_id: str) -> Optional[str]:
        conn = await get_connection(self.db_path)
        try:
            cur = await conn.execute(
                """
                SELECT language
                FROM messages
                WHERE conversation_id = ? AND role = 'assistant'
                ORDER BY created_at DESC
                LIMIT 1
                """,
                (conversation_id,),
            )
            row = await cur.fetchone()
            return str(row["language"]) if row and row["language"] else None
        finally:
            await conn.close()

    async def add_message(
        self,
        conversation_id: str,
        role: str,
        content: str,
        language: str,
        knowledge_basis: Optional[KnowledgeBasis] = None,
        search_query: Optional[str] = None,
        sources: Optional[list[SearchSource]] = None,
        answer_mode: Optional[AnswerMode] = None,
        research_mode: bool = False,
        action_card: Optional[ActionCardPayload] = None,
        follow_up_questions: Optional[list[str]] = None,
        attachments: Optional[list[ImageAttachment]] = None,
        generated_images: Optional[list[GeneratedImageRecord]] = None,
    ) -> MessageRecord:
        msg_id = str(uuid.uuid4())
        now = _utc_now()
        sources_payload = json.dumps(
            [s.model_dump() for s in (sources or [])], ensure_ascii=False
        )
        card_payload = (
            json.dumps(action_card.model_dump(), ensure_ascii=False)
            if action_card is not None
            else None
        )
        followups_payload = json.dumps(follow_up_questions or [], ensure_ascii=False)
        attachments_payload = json.dumps(
            [a.model_dump() for a in (attachments or [])], ensure_ascii=False
        )
        gen_images_payload = json.dumps(
            [g.model_dump() for g in (generated_images or [])], ensure_ascii=False
        )

        conn = await get_connection(self.db_path)
        try:
            await conn.execute(
                """
                INSERT INTO messages (
                    id, conversation_id, role, content, language,
                    knowledge_basis, search_query, sources_json,
                    answer_mode, research_mode, action_card_json, followups_json,
                    attachments_json, generated_images_json, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    msg_id,
                    conversation_id,
                    role,
                    content,
                    language,
                    knowledge_basis,
                    search_query,
                    sources_payload,
                    answer_mode,
                    1 if research_mode else 0,
                    card_payload,
                    followups_payload,
                    attachments_payload,
                    gen_images_payload,
                    now,
                ),
            )
            await conn.execute(
                "UPDATE conversations SET updated_at = ? WHERE id = ?",
                (now, conversation_id),
            )
            await conn.commit()
            return MessageRecord(
                id=msg_id,
                conversation_id=conversation_id,
                role=role,  # type: ignore[arg-type]
                content=content,
                language=language,
                knowledge_basis=knowledge_basis,
                search_query=search_query,
                sources=sources or [],
                answer_mode=answer_mode,
                research_mode=research_mode,
                action_card=action_card,
                follow_up_questions=follow_up_questions or [],
                attachments=attachments or [],
                generated_images=generated_images or [],
                created_at=now,
            )
        finally:
            await conn.close()

    async def save_message_generated_images(
        self,
        message_id: str,
        new_images: list[GeneratedImageRecord],
        replace: bool = False,
    ) -> list[GeneratedImageRecord]:
        """Persist generated AI visuals onto an existing assistant message row."""
        conn = await get_connection(self.db_path)
        try:
            combined: list[GeneratedImageRecord] = []
            if not replace:
                cur = await conn.execute(
                    "SELECT generated_images_json FROM messages WHERE id = ?",
                    (message_id,),
                )
                row = await cur.fetchone()
                if row is None:
                    return []
                try:
                    existing_raw = json.loads(row["generated_images_json"] or "[]")
                except json.JSONDecodeError:
                    existing_raw = []
                for item in existing_raw:
                    if isinstance(item, dict):
                        try:
                            combined.append(GeneratedImageRecord(**item))
                        except Exception:
                            continue
            combined.extend(new_images)
            payload = json.dumps(
                [g.model_dump() for g in combined], ensure_ascii=False
            )
            await conn.execute(
                "UPDATE messages SET generated_images_json = ? WHERE id = ?",
                (payload, message_id),
            )
            await conn.commit()
            return combined
        finally:
            await conn.close()

    async def update_title_if_default(
        self, conversation_id: str, first_user_message: str
    ) -> None:
        snippet = " ".join(first_user_message.strip().split())
        if not snippet:
            return
        new_title = snippet[:52] + ("..." if len(snippet) > 52 else "")
        conn = await get_connection(self.db_path)
        try:
            await conn.execute(
                """
                UPDATE conversations
                SET title = ?
                WHERE id = ? AND title = 'New Conversation'
                """,
                (new_title, conversation_id),
            )
            await conn.commit()
        finally:
            await conn.close()

    async def update_preferred_language(
        self, conversation_id: str, preferred_language: PreferredLanguage
    ) -> None:
        conn = await get_connection(self.db_path)
        try:
            await conn.execute(
                "UPDATE conversations SET preferred_language = ? WHERE id = ?",
                (preferred_language, conversation_id),
            )
            await conn.commit()
        finally:
            await conn.close()

    async def delete_conversation(
        self, conversation_id: str, user_id: Optional[str] = None
    ) -> bool:
        conn = await get_connection(self.db_path)
        try:
            if user_id is not None:
                cur = await conn.execute(
                    "DELETE FROM conversations WHERE id = ? AND user_id = ?",
                    (conversation_id, user_id),
                )
            else:
                cur = await conn.execute(
                    "DELETE FROM conversations WHERE id = ? AND user_id IS NULL",
                    (conversation_id,),
                )
            await conn.commit()
            return cur.rowcount > 0
        finally:
            await conn.close()

    # --- Opt-in Conversational Memory & Privacy Controls ---

    @staticmethod
    def _memory_pref_key(user_id: Optional[str]) -> str:
        return f"memory_enabled:{user_id}" if user_id else "memory_enabled"

    async def get_memory_enabled(self, user_id: Optional[str] = None) -> bool:
        """Memory is strictly opt-in and defaults to False until explicitly enabled."""
        pref_key = self._memory_pref_key(user_id)
        conn = await get_connection(self.db_path)
        try:
            cur = await conn.execute(
                "SELECT value FROM app_preferences WHERE key = ?",
                (pref_key,),
            )
            row = await cur.fetchone()
            return bool(row and str(row["value"]).lower() == "true")
        finally:
            await conn.close()

    async def set_memory_enabled(
        self, enabled: bool, user_id: Optional[str] = None
    ) -> bool:
        now = _utc_now()
        val = "true" if enabled else "false"
        pref_key = self._memory_pref_key(user_id)
        conn = await get_connection(self.db_path)
        try:
            await conn.execute(
                """
                INSERT INTO app_preferences (key, value, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                """,
                (pref_key, val, now),
            )
            await conn.commit()
            return enabled
        finally:
            await conn.close()

    async def list_memories(
        self, limit: int = 30, user_id: Optional[str] = None
    ) -> list[MemoryItem]:
        conn = await get_connection(self.db_path)
        try:
            if user_id is not None:
                cur = await conn.execute(
                    """
                    SELECT id, content, category, created_at
                    FROM user_memories
                    WHERE user_id = ?
                    ORDER BY created_at DESC
                    LIMIT ?
                    """,
                    (user_id, limit),
                )
            else:
                cur = await conn.execute(
                    """
                    SELECT id, content, category, created_at
                    FROM user_memories
                    WHERE user_id IS NULL
                    ORDER BY created_at DESC
                    LIMIT ?
                    """,
                    (limit,),
                )
            rows = await cur.fetchall()
            return [
                MemoryItem(
                    id=row["id"],
                    content=row["content"],
                    category=row["category"],
                    created_at=row["created_at"],
                )
                for row in rows
            ]
        finally:
            await conn.close()

    async def add_memory(
        self,
        content: str,
        category: str = "preference",
        user_id: Optional[str] = None,
    ) -> MemoryItem:
        clean = " ".join(content.strip().split())
        now = _utc_now()
        conn = await get_connection(self.db_path)
        try:
            if user_id is not None:
                cur = await conn.execute(
                    "SELECT id, content, category, created_at FROM user_memories WHERE user_id = ?",
                    (user_id,),
                )
            else:
                cur = await conn.execute(
                    "SELECT id, content, category, created_at FROM user_memories WHERE user_id IS NULL"
                )
            for row in await cur.fetchall():
                if str(row["content"]).lower() == clean.lower():
                    return MemoryItem(
                        id=row["id"],
                        content=row["content"],
                        category=row["category"],
                        created_at=row["created_at"],
                    )

            mem_id = str(uuid.uuid4())
            await conn.execute(
                """
                INSERT INTO user_memories (id, user_id, content, category, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (mem_id, user_id, clean, category, now),
            )
            await conn.commit()
            return MemoryItem(
                id=mem_id,
                content=clean,
                category=category,  # type: ignore[arg-type]
                created_at=now,
            )
        finally:
            await conn.close()

    async def delete_memory(
        self, memory_id: str, user_id: Optional[str] = None
    ) -> bool:
        conn = await get_connection(self.db_path)
        try:
            if user_id is not None:
                cur = await conn.execute(
                    "DELETE FROM user_memories WHERE id = ? AND user_id = ?",
                    (memory_id, user_id),
                )
            else:
                cur = await conn.execute(
                    "DELETE FROM user_memories WHERE id = ? AND user_id IS NULL",
                    (memory_id,),
                )
            await conn.commit()
            return cur.rowcount > 0
        finally:
            await conn.close()

    async def clear_memories(self, user_id: Optional[str] = None) -> int:
        conn = await get_connection(self.db_path)
        try:
            if user_id is not None:
                cur = await conn.execute(
                    "DELETE FROM user_memories WHERE user_id = ?",
                    (user_id,),
                )
            else:
                cur = await conn.execute(
                    "DELETE FROM user_memories WHERE user_id IS NULL"
                )
            await conn.commit()
            return cur.rowcount or 0
        finally:
            await conn.close()

    # --- User Accounts, Sessions, Resets & Guest Usage ---

    async def create_user(
        self,
        name: str,
        email: str,
        password_hash: Optional[str],
        provider: str = "email",
        avatar_url: Optional[str] = None,
        plan: UserPlan = "free",
    ) -> UserProfile:
        user_id = str(uuid.uuid4())
        now = _utc_now()
        clean_email = email.strip().lower()
        conn = await get_connection(self.db_path)
        try:
            await conn.execute(
                """
                INSERT INTO users (id, name, email, password_hash, provider, avatar_url, plan, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (user_id, name.strip(), clean_email, password_hash, provider, avatar_url, plan, now),
            )
            await conn.commit()
            return UserProfile(
                id=user_id,
                name=name.strip(),
                email=clean_email,
                provider=provider,  # type: ignore[arg-type]
                avatar_url=avatar_url,
                plan=plan,
                created_at=now,
            )
        finally:
            await conn.close()

    async def get_user_by_email(self, email: str) -> Optional[UserProfile]:
        clean_email = email.strip().lower()
        conn = await get_connection(self.db_path)
        try:
            cur = await conn.execute(
                "SELECT id, name, email, provider, avatar_url, plan, created_at FROM users WHERE email = ?",
                (clean_email,),
            )
            row = await cur.fetchone()
            if not row:
                return None
            return UserProfile(
                id=row["id"],
                name=row["name"],
                email=row["email"],
                provider=row["provider"],
                avatar_url=row["avatar_url"],
                plan=row["plan"],
                created_at=row["created_at"],
            )
        finally:
            await conn.close()

    async def get_user_credentials_by_email(self, email: str) -> Optional[dict]:
        clean_email = email.strip().lower()
        conn = await get_connection(self.db_path)
        try:
            cur = await conn.execute(
                "SELECT id, name, email, password_hash, provider, avatar_url, plan, created_at FROM users WHERE email = ?",
                (clean_email,),
            )
            row = await cur.fetchone()
            return dict(row) if row else None
        finally:
            await conn.close()

    async def update_user_avatar(
        self, user_id: str, avatar_url: str
    ) -> Optional[UserProfile]:
        conn = await get_connection(self.db_path)
        try:
            await conn.execute(
                "UPDATE users SET avatar_url = ? WHERE id = ?",
                (avatar_url, user_id),
            )
            await conn.commit()
            cur = await conn.execute(
                "SELECT id, name, email, provider, avatar_url, plan, created_at FROM users WHERE id = ?",
                (user_id,),
            )
            row = await cur.fetchone()
            return UserProfile(**dict(row)) if row else None
        finally:
            await conn.close()

    async def get_user_plan_by_id(self, user_id: str) -> UserPlan:
        conn = await get_connection(self.db_path)
        try:
            cur = await conn.execute("SELECT plan FROM users WHERE id = ?", (user_id,))
            row = await cur.fetchone()
            return normalize_plan_name(row["plan"] if row else "free")
        finally:
            await conn.close()

    async def get_user_identity_by_id(self, user_id: str) -> Optional[dict]:
        conn = await get_connection(self.db_path)
        try:
            cur = await conn.execute(
                "SELECT id, email, plan FROM users WHERE id = ?", (user_id,)
            )
            row = await cur.fetchone()
            return dict(row) if row else None
        finally:
            await conn.close()

    async def update_user_plan(
        self, user_id: str, plan: UserPlan
    ) -> Optional[UserProfile]:
        normalized = normalize_plan_name(plan)
        conn = await get_connection(self.db_path)
        try:
            await conn.execute(
                "UPDATE users SET plan = ? WHERE id = ?",
                (normalized, user_id),
            )
            await conn.commit()
            cur = await conn.execute(
                "SELECT id, name, email, provider, avatar_url, plan, created_at FROM users WHERE id = ?",
                (user_id,),
            )
            row = await cur.fetchone()
            return UserProfile(**dict(row)) if row else None
        finally:
            await conn.close()

    async def get_user_plan_by_id(self, user_id: str) -> UserPlan:
        conn = await get_connection(self.db_path)
        try:
            cur = await conn.execute("SELECT plan FROM users WHERE id = ?", (user_id,))
            row = await cur.fetchone()
            return normalize_plan_name(row["plan"] if row else "free")
        finally:
            await conn.close()

    async def get_user_identity_by_id(self, user_id: str) -> Optional[dict]:
        conn = await get_connection(self.db_path)
        try:
            cur = await conn.execute(
                "SELECT id, email, plan FROM users WHERE id = ?", (user_id,)
            )
            row = await cur.fetchone()
            return dict(row) if row else None
        finally:
            await conn.close()

    async def get_user_daily_usage(
        self, user_id: str, usage_date: Optional[str] = None
    ) -> tuple[str, int, int]:
        date_str = usage_date or datetime.now(timezone.utc).strftime("%Y-%m-%d")
        conn = await get_connection(self.db_path)
        try:
            cur = await conn.execute(
                "SELECT chat_turns, image_generations FROM user_daily_usage WHERE user_id = ? AND usage_date = ?",
                (user_id, date_str),
            )
            row = await cur.fetchone()
            if not row:
                return date_str, 0, 0
            return date_str, int(row["chat_turns"]), int(row["image_generations"])
        finally:
            await conn.close()

    async def increment_user_daily_usage(
        self,
        user_id: str,
        chat_delta: int = 0,
        image_delta: int = 0,
        usage_date: Optional[str] = None,
    ) -> tuple[str, int, int]:
        date_str = usage_date or datetime.now(timezone.utc).strftime("%Y-%m-%d")
        now = _utc_now()
        conn = await get_connection(self.db_path)
        try:
            await conn.execute(
                """
                INSERT INTO user_daily_usage (user_id, usage_date, chat_turns, image_generations, updated_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(user_id, usage_date) DO UPDATE SET
                    chat_turns = user_daily_usage.chat_turns + excluded.chat_turns,
                    image_generations = user_daily_usage.image_generations + excluded.image_generations,
                    updated_at = excluded.updated_at
                """,
                (user_id, date_str, chat_delta, image_delta, now),
            )
            await conn.commit()
            cur = await conn.execute(
                "SELECT chat_turns, image_generations FROM user_daily_usage WHERE user_id = ? AND usage_date = ?",
                (user_id, date_str),
            )
            row = await cur.fetchone()
            if not row:
                return date_str, 0, 0
            return date_str, int(row["chat_turns"]), int(row["image_generations"])
        finally:
            await conn.close()

    async def get_subscription_row(self, user_id: str) -> Optional[dict]:
        conn = await get_connection(self.db_path)
        try:
            cur = await conn.execute(
                """
                SELECT user_id, plan, billing_cycle, status, cancel_at_period_end,
                       current_period_start, current_period_end, updated_at
                FROM subscriptions
                WHERE user_id = ?
                """,
                (user_id,),
            )
            row = await cur.fetchone()
            return dict(row) if row else None
        finally:
            await conn.close()

    async def upsert_subscription(
        self,
        user_id: str,
        plan: UserPlan,
        billing_cycle: BillingCycle,
        status: SubscriptionStatus,
        cancel_at_period_end: bool = False,
        current_period_start: Optional[str] = None,
        current_period_end: Optional[str] = None,
    ) -> dict:
        normalized = normalize_plan_name(plan)
        now = _utc_now()
        conn = await get_connection(self.db_path)
        try:
            await conn.execute(
                """
                INSERT INTO subscriptions (
                    user_id, plan, billing_cycle, status, cancel_at_period_end,
                    current_period_start, current_period_end, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET
                    plan = excluded.plan,
                    billing_cycle = excluded.billing_cycle,
                    status = excluded.status,
                    cancel_at_period_end = excluded.cancel_at_period_end,
                    current_period_start = excluded.current_period_start,
                    current_period_end = excluded.current_period_end,
                    updated_at = excluded.updated_at
                """,
                (
                    user_id,
                    normalized,
                    billing_cycle,
                    status,
                    1 if cancel_at_period_end else 0,
                    current_period_start,
                    current_period_end,
                    now,
                ),
            )
            await conn.execute(
                "UPDATE users SET plan = ? WHERE id = ?",
                (normalized, user_id),
            )
            await conn.commit()
            cur = await conn.execute(
                """
                SELECT user_id, plan, billing_cycle, status, cancel_at_period_end,
                       current_period_start, current_period_end, updated_at
                FROM subscriptions
                WHERE user_id = ?
                """,
                (user_id,),
            )
            row = await cur.fetchone()
            return dict(row) if row else {}
        finally:
            await conn.close()

    async def create_billing_payment(
        self,
        user_id: str,
        plan: UserPlan,
        billing_cycle: BillingCycle,
        amount_paise: int,
        razorpay_order_id: str,
    ) -> BillingPaymentRecord:
        payment_id = str(uuid.uuid4())
        now = _utc_now()
        normalized = normalize_plan_name(plan)
        conn = await get_connection(self.db_path)
        try:
            await conn.execute(
                """
                INSERT INTO billing_payments (
                    id, user_id, plan, billing_cycle, amount_paise, currency, gateway,
                    razorpay_order_id, status, created_at
                )
                VALUES (?, ?, ?, ?, ?, 'INR', 'razorpay', ?, 'created', ?)
                """,
                (payment_id, user_id, normalized, billing_cycle, amount_paise, razorpay_order_id, now),
            )
            await conn.commit()
            return BillingPaymentRecord(
                id=payment_id,
                plan=normalized,
                billing_cycle=billing_cycle,
                amount_inr=amount_paise // 100,
                currency="INR",
                gateway="razorpay",
                razorpay_order_id=razorpay_order_id,
                status="created",
                created_at=now,
            )
        finally:
            await conn.close()

    async def get_payment_by_order_id(self, order_id: str) -> Optional[dict]:
        conn = await get_connection(self.db_path)
        try:
            cur = await conn.execute(
                """
                SELECT id, user_id, plan, billing_cycle, amount_paise, currency, gateway,
                       razorpay_order_id, razorpay_payment_id, status, created_at, paid_at
                FROM billing_payments
                WHERE razorpay_order_id = ?
                """,
                (order_id,),
            )
            row = await cur.fetchone()
            return dict(row) if row else None
        finally:
            await conn.close()

    async def mark_payment_paid_and_activate(
        self,
        razorpay_order_id: str,
        razorpay_payment_id: str,
        razorpay_signature: str,
    ) -> Optional[dict]:
        now_dt = datetime.now(timezone.utc)
        now = now_dt.isoformat()
        conn = await get_connection(self.db_path)
        try:
            cur = await conn.execute(
                "SELECT id, user_id, plan, billing_cycle, status FROM billing_payments WHERE razorpay_order_id = ?",
                (razorpay_order_id,),
            )
            row = await cur.fetchone()
            if not row:
                return None

            plan = normalize_plan_name(row["plan"])
            cycle: BillingCycle = "yearly" if row["billing_cycle"] == "yearly" else "monthly"
            days = 365 if cycle == "yearly" else 30
            period_end = (now_dt + timedelta(days=days)).isoformat()

            await conn.execute(
                """
                UPDATE billing_payments
                SET status = 'paid',
                    razorpay_payment_id = ?,
                    razorpay_signature = ?,
                    paid_at = ?
                WHERE razorpay_order_id = ?
                """,
                (razorpay_payment_id, razorpay_signature, now, razorpay_order_id),
            )
            await conn.execute(
                """
                INSERT INTO subscriptions (
                    user_id, plan, billing_cycle, status, cancel_at_period_end,
                    current_period_start, current_period_end, updated_at
                )
                VALUES (?, ?, ?, 'active', 0, ?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET
                    plan = excluded.plan,
                    billing_cycle = excluded.billing_cycle,
                    status = 'active',
                    cancel_at_period_end = 0,
                    current_period_start = excluded.current_period_start,
                    current_period_end = excluded.current_period_end,
                    updated_at = excluded.updated_at
                """,
                (row["user_id"], plan, cycle, now, period_end, now),
            )
            await conn.execute(
                "UPDATE users SET plan = ? WHERE id = ?",
                (plan, row["user_id"]),
            )
            await conn.commit()
            return dict(row)
        finally:
            await conn.close()

    async def mark_payment_failed(self, razorpay_order_id: str) -> None:
        conn = await get_connection(self.db_path)
        try:
            await conn.execute(
                "UPDATE billing_payments SET status = 'failed' WHERE razorpay_order_id = ? AND status = 'created'",
                (razorpay_order_id,),
            )
            await conn.commit()
        finally:
            await conn.close()

    async def list_billing_history(
        self, user_id: str, limit: int = 25
    ) -> list[BillingPaymentRecord]:
        conn = await get_connection(self.db_path)
        try:
            cur = await conn.execute(
                """
                SELECT id, plan, billing_cycle, amount_paise, currency, gateway,
                       razorpay_order_id, razorpay_payment_id, status, created_at, paid_at
                FROM billing_payments
                WHERE user_id = ?
                ORDER BY created_at DESC
                LIMIT ?
                """,
                (user_id, limit),
            )
            rows = await cur.fetchall()
            return [
                BillingPaymentRecord(
                    id=r["id"],
                    plan=normalize_plan_name(r["plan"]),
                    billing_cycle="yearly" if r["billing_cycle"] == "yearly" else "monthly",
                    amount_inr=int(r["amount_paise"]) // 100,
                    currency=r["currency"],
                    gateway=r["gateway"],
                    razorpay_order_id=r["razorpay_order_id"],
                    razorpay_payment_id=r["razorpay_payment_id"],
                    status=r["status"],
                    created_at=r["created_at"],
                    paid_at=r["paid_at"],
                )
                for r in rows
            ]
        finally:
            await conn.close()

    async def create_session(
        self, token_hash: str, user_id: str, expires_at: str
    ) -> None:
        now = _utc_now()
        conn = await get_connection(self.db_path)
        try:
            await conn.execute(
                """
                INSERT INTO user_sessions (token_hash, user_id, expires_at, created_at)
                VALUES (?, ?, ?, ?)
                """,
                (token_hash, user_id, expires_at, now),
            )
            await conn.commit()
        finally:
            await conn.close()

    async def get_user_by_session_token(
        self, token_hash: str
    ) -> Optional[UserProfile]:
        now = _utc_now()
        conn = await get_connection(self.db_path)
        try:
            cur = await conn.execute(
                """
                SELECT u.id, u.name, u.email, u.provider, u.avatar_url, u.plan, u.created_at, s.expires_at
                FROM user_sessions s
                JOIN users u ON u.id = s.user_id
                WHERE s.token_hash = ?
                """,
                (token_hash,),
            )
            row = await cur.fetchone()
            if not row:
                return None
            if str(row["expires_at"]) <= now:
                await conn.execute(
                    "DELETE FROM user_sessions WHERE token_hash = ?",
                    (token_hash,),
                )
                await conn.commit()
                return None
            return UserProfile(
                id=row["id"],
                name=row["name"],
                email=row["email"],
                provider=row["provider"],
                avatar_url=row["avatar_url"],
                plan=row["plan"],
                created_at=row["created_at"],
            )
        finally:
            await conn.close()

    async def revoke_session(self, token_hash: str) -> None:
        conn = await get_connection(self.db_path)
        try:
            await conn.execute(
                "DELETE FROM user_sessions WHERE token_hash = ?",
                (token_hash,),
            )
            await conn.commit()
        finally:
            await conn.close()

    async def create_password_reset(
        self, email: str, code_hash: str, expires_at: str
    ) -> None:
        now = _utc_now()
        reset_id = str(uuid.uuid4())
        conn = await get_connection(self.db_path)
        try:
            await conn.execute(
                """
                INSERT INTO password_resets (id, email, code_hash, expires_at, used, created_at)
                VALUES (?, ?, ?, ?, 0, ?)
                """,
                (reset_id, email.strip().lower(), code_hash, expires_at, now),
            )
            await conn.commit()
        finally:
            await conn.close()

    async def verify_and_consume_password_reset(
        self, email: str, code_hash: str, new_password_hash: str
    ) -> bool:
        now = _utc_now()
        clean_email = email.strip().lower()
        conn = await get_connection(self.db_path)
        try:
            cur = await conn.execute(
                """
                SELECT id, expires_at
                FROM password_resets
                WHERE email = ? AND code_hash = ? AND used = 0
                ORDER BY created_at DESC
                LIMIT 1
                """,
                (clean_email, code_hash),
            )
            row = await cur.fetchone()
            if not row or str(row["expires_at"]) <= now:
                return False
            await conn.execute(
                "UPDATE password_resets SET used = 1 WHERE id = ?",
                (row["id"],),
            )
            await conn.execute(
                "UPDATE users SET password_hash = ? WHERE email = ?",
                (new_password_hash, clean_email),
            )
            # Invalidate old sessions for security after password reset
            user_cur = await conn.execute(
                "SELECT id FROM users WHERE email = ?", (clean_email,)
            )
            u_row = await user_cur.fetchone()
            if u_row:
                await conn.execute(
                    "DELETE FROM user_sessions WHERE user_id = ?", (u_row["id"],)
                )
            await conn.commit()
            return True
        finally:
            await conn.close()

    async def get_guest_turns(self, guest_id: str) -> int:
        conn = await get_connection(self.db_path)
        try:
            cur = await conn.execute(
                "SELECT turns_used FROM guest_usage WHERE guest_id = ?",
                (guest_id,),
            )
            row = await cur.fetchone()
            return int(row["turns_used"]) if row else 0
        finally:
            await conn.close()

    async def increment_guest_turns(self, guest_id: str) -> int:
        now = _utc_now()
        conn = await get_connection(self.db_path)
        try:
            await conn.execute(
                """
                INSERT INTO guest_usage (guest_id, turns_used, updated_at)
                VALUES (?, 1, ?)
                ON CONFLICT(guest_id) DO UPDATE SET
                    turns_used = guest_usage.turns_used + 1,
                    updated_at = excluded.updated_at
                """,
                (guest_id, now),
            )
            await conn.commit()
            cur = await conn.execute(
                "SELECT turns_used FROM guest_usage WHERE guest_id = ?",
                (guest_id,),
            )
            row = await cur.fetchone()
            return int(row["turns_used"]) if row else 1
        finally:
            await conn.close()

    async def list_all_users_with_usage(self, owner_email: str = "") -> list[dict]:
        today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        conn = await get_connection(self.db_path)
        try:
            cur = await conn.execute(
                """
                SELECT
                    u.id,
                    u.name,
                    u.email,
                    u.provider,
                    u.plan,
                    u.created_at,
                    COALESCE(d.chat_turns, 0) AS chat_turns_today,
                    COALESCE(d.image_generations, 0) AS image_gens_today
                FROM users u
                LEFT JOIN user_daily_usage d
                    ON d.user_id = u.id AND d.usage_date = ?
                ORDER BY u.created_at DESC
                """,
                (today,),
            )
            rows = await cur.fetchall()
            return [
                {
                    "id": r["id"],
                    "name": r["name"],
                    "email": r["email"],
                    "provider": r["provider"],
                    "plan": normalize_plan_name(r["plan"]),
                    "chat_turns_today": int(r["chat_turns_today"]),
                    "image_gens_today": int(r["image_gens_today"]),
                    "created_at": r["created_at"],
                }
                for r in rows
            ]
        finally:
            await conn.close()

    async def get_platform_stats(self) -> dict[str, int]:
        conn = await get_connection(self.db_path)
        try:
            c_cur = await conn.execute("SELECT COUNT(*) FROM conversations")
            m_cur = await conn.execute("SELECT COUNT(*) FROM messages")
            c_count = int((await c_cur.fetchone())[0])
            m_count = int((await m_cur.fetchone())[0])
            return {"conversations": c_count, "messages": m_count}
        finally:
            await conn.close()

    async def load_runtime_limits(self) -> dict[str, int]:
        conn = await get_connection(self.db_path)
        try:
            cur = await conn.execute(
                "SELECT value FROM app_preferences WHERE key = 'platform_limits_json'"
            )
            row = await cur.fetchone()
            if not row:
                return {}
            parsed = json.loads(row["value"] or "{}")
            return {k: int(v) for k, v in parsed.items() if isinstance(v, (int, float))}
        except Exception:
            return {}
        finally:
            await conn.close()

    async def save_runtime_limits(self, limits: dict[str, int]) -> None:
        now = _utc_now()
        conn = await get_connection(self.db_path)
        try:
            await conn.execute(
                """
                INSERT INTO app_preferences (key, value, updated_at)
                VALUES ('platform_limits_json', ?, ?)
                ON CONFLICT(key) DO UPDATE SET
                    value = excluded.value,
                    updated_at = excluded.updated_at
                """,
                (json.dumps(limits), now),
            )
            await conn.commit()
        finally:
            await conn.close()

    @staticmethod
    def _row_to_message(row) -> MessageRecord:
        raw_sources = json.loads(row["sources_json"] or "[]")
        sources = [SearchSource(**item) for item in raw_sources]
        action_card_raw = row["action_card_json"]
        action_card = (
            ActionCardPayload(**json.loads(action_card_raw))
            if action_card_raw
            else None
        )
        followups = json.loads(row["followups_json"] or "[]")
        raw_attachments_str = (
            row["attachments_json"] if "attachments_json" in row.keys() else "[]"
        )
        try:
            raw_attachments = json.loads(raw_attachments_str or "[]")
        except json.JSONDecodeError:
            raw_attachments = []
        attachments: list[ImageAttachment] = []
        for item in raw_attachments:
            if isinstance(item, dict):
                try:
                    attachments.append(ImageAttachment(**item))
                except Exception:
                    continue
        raw_gen_str = (
            row["generated_images_json"]
            if "generated_images_json" in row.keys()
            else "[]"
        )
        try:
            raw_gen = json.loads(raw_gen_str or "[]")
        except json.JSONDecodeError:
            raw_gen = []
        generated_images: list[GeneratedImageRecord] = []
        for item in raw_gen:
            if isinstance(item, dict):
                try:
                    generated_images.append(GeneratedImageRecord(**item))
                except Exception:
                    continue
        return MessageRecord(
            id=row["id"],
            conversation_id=row["conversation_id"],
            role=row["role"],
            content=row["content"],
            language=row["language"],
            knowledge_basis=row["knowledge_basis"],
            search_query=row["search_query"],
            sources=sources,
            answer_mode=row["answer_mode"],
            research_mode=bool(row["research_mode"]),
            action_card=action_card,
            follow_up_questions=followups if isinstance(followups, list) else [],
            attachments=attachments,
            generated_images=generated_images,
            created_at=row["created_at"],
        )
