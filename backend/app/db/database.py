"""SQLite connection helper and schema initialization."""

from pathlib import Path
import aiosqlite


SCHEMA_SQL = """
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT,
    provider TEXT NOT NULL DEFAULT 'email',
    avatar_url TEXT,
    plan TEXT NOT NULL DEFAULT 'free',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS password_resets (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS guest_usage (
    guest_id TEXT PRIMARY KEY,
    turns_used INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    title TEXT NOT NULL,
    preferred_language TEXT NOT NULL DEFAULT 'auto',
    is_pinned INTEGER NOT NULL DEFAULT 0,
    pinned_at TEXT,
    title_is_custom INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    language TEXT NOT NULL DEFAULT 'en',
    knowledge_basis TEXT,
    search_query TEXT,
    sources_json TEXT NOT NULL DEFAULT '[]',
    answer_mode TEXT,
    research_mode INTEGER NOT NULL DEFAULT 0,
    action_card_json TEXT,
    followups_json TEXT NOT NULL DEFAULT '[]',
    attachments_json TEXT NOT NULL DEFAULT '[]',
    generated_images_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation_created
    ON messages (conversation_id, created_at ASC);

CREATE TABLE IF NOT EXISTS app_preferences (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_memories (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    content TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'preference',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS subscriptions (
    user_id TEXT PRIMARY KEY,
    plan TEXT NOT NULL DEFAULT 'free',
    billing_cycle TEXT NOT NULL DEFAULT 'monthly',
    status TEXT NOT NULL DEFAULT 'active',
    cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
    current_period_start TEXT,
    current_period_end TEXT,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS billing_payments (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    plan TEXT NOT NULL,
    billing_cycle TEXT NOT NULL,
    amount_paise INTEGER NOT NULL,
    currency TEXT NOT NULL DEFAULT 'INR',
    gateway TEXT NOT NULL DEFAULT 'razorpay',
    razorpay_order_id TEXT NOT NULL UNIQUE,
    razorpay_payment_id TEXT,
    razorpay_signature TEXT,
    status TEXT NOT NULL DEFAULT 'created',
    created_at TEXT NOT NULL,
    paid_at TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_daily_usage (
    user_id TEXT NOT NULL,
    usage_date TEXT NOT NULL,
    chat_turns INTEGER NOT NULL DEFAULT 0,
    image_generations INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, usage_date),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS webhook_events (
    event_id TEXT PRIMARY KEY,
    event_type TEXT NOT NULL,
    processed_at TEXT NOT NULL
);
"""

_MIGRATION_COLUMNS: tuple[tuple[str, str], ...] = (
    ("answer_mode", "TEXT"),
    ("research_mode", "INTEGER NOT NULL DEFAULT 0"),
    ("action_card_json", "TEXT"),
    ("followups_json", "TEXT NOT NULL DEFAULT '[]'"),
    ("attachments_json", "TEXT NOT NULL DEFAULT '[]'"),
    ("generated_images_json", "TEXT NOT NULL DEFAULT '[]'"),
)


async def _ensure_table_columns(
    db: aiosqlite.Connection,
    table: str,
    columns: tuple[tuple[str, str], ...],
) -> None:
    cur = await db.execute(f"PRAGMA table_info({table});")
    existing_cols = {row[1] for row in await cur.fetchall()}
    for col_name, col_def in columns:
        if col_name not in existing_cols:
            await db.execute(f"ALTER TABLE {table} ADD COLUMN {col_name} {col_def};")


async def init_db(db_path: str) -> None:
    """Create parent directory if needed and initialize/migrate database tables."""
    path = Path(db_path)
    if path.parent and str(path.parent) != ".":
        path.parent.mkdir(parents=True, exist_ok=True)
    async with aiosqlite.connect(db_path) as db:
        await db.executescript(SCHEMA_SQL)
        await _ensure_table_columns(db, "messages", _MIGRATION_COLUMNS)
        await _ensure_table_columns(
            db,
            "conversations",
            (
                ("user_id", "TEXT"),
                ("is_pinned", "INTEGER NOT NULL DEFAULT 0"),
                ("pinned_at", "TEXT"),
                ("title_is_custom", "INTEGER NOT NULL DEFAULT 0"),
            ),
        )
        await _ensure_table_columns(db, "user_memories", (("user_id", "TEXT"),))
        await _ensure_table_columns(db, "subscriptions", (("razorpay_subscription_id", "TEXT"),))
        await _ensure_table_columns(db, "billing_payments", (("failure_reason", "TEXT"),))
        await db.execute(
            """
            CREATE INDEX IF NOT EXISTS idx_conversations_user_pinned_updated
                ON conversations (user_id, is_pinned DESC, pinned_at DESC, updated_at DESC);
            """
        )
        await db.commit()


async def get_connection(db_path: str) -> aiosqlite.Connection:
    """Open an async SQLite connection configured with row factory."""
    conn = await aiosqlite.connect(db_path)
    conn.row_factory = aiosqlite.Row
    await conn.execute("PRAGMA foreign_keys = ON;")
    return conn
