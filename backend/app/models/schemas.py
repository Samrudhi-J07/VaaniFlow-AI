"""API request/response schemas and domain models."""

from typing import Literal, Optional
from pydantic import BaseModel, Field, field_validator


PreferredLanguage = Literal["auto", "en", "hi", "mr"]
KnowledgeBasis = Literal["web_search", "model_knowledge", "clarification"]
SearchStatus = Literal["not_needed", "success", "empty", "failed", "rate_limited"]
AnswerMode = Literal["quick", "detailed", "beginner", "step_by_step"]
ActionCardType = Literal[
    "plan",
    "checklist",
    "comparison",
    "explanation",
    "summary",
    "research",
    "general",
]


class SearchSource(BaseModel):
    """A verified web search source returned by the search adapter."""

    title: str
    url: str
    snippet: str
    published_date: Optional[str] = None


class ComparisonEntry(BaseModel):
    """A structured comparison aspect inside an interactive action card."""

    label: str
    detail: str


class ActionCardPayload(BaseModel):
    """Structured interactive action card derived from the assistant response."""

    card_type: ActionCardType = "general"
    title: str
    summary: str = ""
    items: list[str] = Field(default_factory=list)
    comparisons: list[ComparisonEntry] = Field(default_factory=list)


class ImageAttachment(BaseModel):
    """Metadata and serving URL for an uploaded image attachment."""

    id: str = Field(..., min_length=1, max_length=64)
    stored_name: str = Field(..., min_length=1, max_length=120)
    filename: str = Field(..., min_length=1, max_length=200)
    mime_type: Literal["image/jpeg", "image/png", "image/webp"]
    size_bytes: int = Field(..., gt=0, le=10 * 1024 * 1024)
    url: str = Field(..., min_length=1, max_length=300)
    width: Optional[int] = None
    height: Optional[int] = None


class GeneratedImageRecord(BaseModel):
    """Metadata and serving URL for an AI-generated image attached to an assistant turn."""

    id: str = Field(..., min_length=1, max_length=64)
    stored_name: str = Field(..., min_length=1, max_length=120)
    url: str = Field(..., min_length=1, max_length=300)
    prompt: str = Field(..., min_length=1, max_length=1000)
    caption: str = ""
    mime_type: str = "image/png"
    aspect_ratio: str = "16:9"
    provider: str = "gemini"


class GenerateImageRequest(BaseModel):
    """Request to generate, regenerate, or create variations of an AI visual."""

    prompt: str = Field(..., min_length=2, max_length=800)
    caption: Optional[str] = Field(default=None, max_length=240)
    message_id: Optional[str] = Field(default=None, max_length=80)
    conversation_id: Optional[str] = Field(default=None, max_length=80)
    mode: Literal["generate", "regenerate", "variations"] = "generate"
    count: int = Field(default=1, ge=1, le=3)
    aspect_ratio: Literal["1:1", "16:9", "4:3", "3:4", "9:16"] = "16:9"

    @field_validator("prompt")
    @classmethod
    def prompt_must_not_be_blank(cls, value: str) -> str:
        stripped = " ".join(value.strip().split())
        if len(stripped) < 2:
            raise ValueError("Image generation prompt must not be empty.")
        return stripped


class GenerateImageResponse(BaseModel):
    """Generated image batch metadata returned to the frontend."""

    images: list[GeneratedImageRecord] = Field(default_factory=list)
    provider: str
    generation_ms: float = 0.0


class ChatTurnRequest(BaseModel):
    """Text fallback or post-transcription turn request."""

    message: str = Field(..., min_length=1, max_length=2000)
    conversation_id: Optional[str] = None
    preferred_language: PreferredLanguage = "auto"
    detected_input_language: Optional[str] = None
    include_audio: bool = True
    answer_mode: AnswerMode = "quick"
    research_mode: bool = False
    use_memory: Optional[bool] = None
    auto_visual_mode: bool = True
    generate_image: Optional[bool] = None
    request_id: Optional[str] = Field(default=None, max_length=80)
    attachments: list[ImageAttachment] = Field(default_factory=list, max_length=4)

    @field_validator("message")
    @classmethod
    def message_must_not_be_blank(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("Message must not be empty.")
        return stripped


class WordConfidence(BaseModel):
    """Word-level speech recognition timing and confidence metadata."""

    word: str
    confidence: float = Field(default=0.9, ge=0.0, le=1.0)
    start: Optional[float] = None
    end: Optional[float] = None


class TranscribeResponse(BaseModel):
    """Speech-to-text recognition result returned before LLM generation."""

    transcript: str
    detected_language: str
    confidence: float
    is_clear: bool
    reason: Optional[str] = None
    clarification_message: Optional[str] = None
    clarification_language: Optional[str] = None
    provider: str
    word_confidences: list[WordConfidence] = Field(default_factory=list)


class PerformanceMetrics(BaseModel):
    """Development telemetry for end-to-end turn latency."""

    route: str = "direct"
    context_ms: float = 0.0
    search_ms: float = 0.0
    llm_ttft_ms: float = 0.0
    llm_total_ms: float = 0.0
    tts_startup_ms: float = 0.0
    tts_total_ms: float = 0.0
    total_ms: float = 0.0


class TurnResponse(BaseModel):
    """Unified response returned for both voice and text turns."""

    conversation_id: str
    user_message_id: str
    assistant_message_id: str
    transcript: str
    detected_input_language: str
    reply_text: str
    response_language: str
    effective_language: Optional[str] = None
    switched_language: Optional[str] = None
    knowledge_basis: KnowledgeBasis
    used_web_search: bool
    search_status: SearchStatus = "not_needed"
    search_query: Optional[str] = None
    sources: list[SearchSource] = Field(default_factory=list)
    answer_mode: AnswerMode = "quick"
    research_mode: bool = False
    action_card: Optional[ActionCardPayload] = None
    follow_up_questions: list[str] = Field(default_factory=list)
    memory_suggestion: Optional[str] = None
    memory_used: bool = False
    audio_base64: Optional[str] = None
    audio_mime_type: Optional[str] = None
    voice_used: Optional[str] = None
    needs_clarification: bool = False
    clarity_reason: Optional[str] = None
    user_attachments: list[ImageAttachment] = Field(default_factory=list)
    generated_images: list[GeneratedImageRecord] = Field(default_factory=list)
    image_generation_pending: bool = False
    pending_image_prompt: Optional[str] = None
    metrics: Optional[PerformanceMetrics] = None


class MessageRecord(BaseModel):
    """A persisted message inside a conversation."""

    id: str
    conversation_id: str
    role: Literal["user", "assistant"]
    content: str
    language: str
    knowledge_basis: Optional[KnowledgeBasis] = None
    search_query: Optional[str] = None
    sources: list[SearchSource] = Field(default_factory=list)
    answer_mode: Optional[AnswerMode] = None
    research_mode: bool = False
    action_card: Optional[ActionCardPayload] = None
    follow_up_questions: list[str] = Field(default_factory=list)
    attachments: list[ImageAttachment] = Field(default_factory=list)
    generated_images: list[GeneratedImageRecord] = Field(default_factory=list)
    created_at: str


class ConversationSummary(BaseModel):
    """Conversation metadata for the history sidebar."""

    id: str
    title: str
    preferred_language: PreferredLanguage
    is_pinned: bool = False
    pinned_at: Optional[str] = None
    title_is_custom: bool = False
    match_snippet: Optional[str] = None
    match_field: Optional[Literal["title", "message", "both"]] = None
    created_at: str
    updated_at: str
    message_count: int = 0


class ConversationDetail(BaseModel):
    """Full conversation with ordered messages."""

    id: str
    title: str
    preferred_language: PreferredLanguage
    is_pinned: bool = False
    pinned_at: Optional[str] = None
    title_is_custom: bool = False
    created_at: str
    updated_at: str
    messages: list[MessageRecord] = Field(default_factory=list)


class CreateConversationRequest(BaseModel):
    """Request to create a fresh conversation."""

    title: str = Field(default="New Conversation", max_length=120)
    preferred_language: PreferredLanguage = "auto"


class RenameConversationRequest(BaseModel):
    """Request to rename a conversation title safely."""

    title: str = Field(..., min_length=1, max_length=120)

    @field_validator("title")
    @classmethod
    def validate_clean_title(cls, value: str) -> str:
        collapsed = " ".join(value.strip().split())
        if not collapsed:
            raise ValueError("Conversation title cannot be empty.")
        return collapsed[:120].strip()


class PinConversationRequest(BaseModel):
    """Request to pin or unpin a conversation."""

    is_pinned: bool


class MemoryItem(BaseModel):
    """A single explicitly approved conversational memory item."""

    id: str
    content: str
    category: Literal["preference", "profile", "goal", "context"] = "preference"
    created_at: str


class MemoryStateResponse(BaseModel):
    """Privacy-first memory opt-in status and stored user memories."""

    enabled: bool
    items: list[MemoryItem] = Field(default_factory=list)


class MemorySettingsUpdate(BaseModel):
    """Toggle opt-in conversational memory usage."""

    enabled: bool


class CreateMemoryRequest(BaseModel):
    """Explicit user approval to persist a memory item."""

    content: str = Field(..., min_length=2, max_length=240)
    category: Literal["preference", "profile", "goal", "context"] = "preference"

    @field_validator("content")
    @classmethod
    def content_must_not_be_blank(cls, value: str) -> str:
        stripped = " ".join(value.strip().split())
        if len(stripped) < 2:
            raise ValueError("Memory content must be at least 2 characters.")
        return stripped


class HealthResponse(BaseModel):
    """Service readiness & active provider diagnostics."""

    status: str
    providers: dict[str, str]
    configured_keys: dict[str, bool]


# --- Authentication, Guest Access & Tier Models ---


UserRole = Literal["user", "creator"]
UserPlan = Literal["free", "pro", "ultra", "creator"]
BillingCycle = Literal["monthly", "yearly", "lifetime"]
SubscriptionStatus = Literal[
    "active", "canceled", "expired", "halted", "past_due", "inactive"
]
MembershipType = Literal["prepaid_fixed", "free", "lifetime"]


class UserProfile(BaseModel):
    """Authenticated user account profile."""

    id: str
    name: str
    email: str
    provider: Literal["email", "google"] = "email"
    avatar_url: Optional[str] = None
    role: UserRole = "user"
    plan: UserPlan = "free"
    is_creator: bool = False
    created_at: str

    @field_validator("plan", mode="before")
    @classmethod
    def normalize_legacy_plan(cls, v: str) -> str:
        if v == "premium":
            return "pro"
        if v in ("free", "pro", "ultra", "creator"):
            return v
        return "free"


class AuthResponse(BaseModel):
    """Session token + profile returned on sign-in or sign-up."""

    token: str
    user: UserProfile


class AuthConfigResponse(BaseModel):
    """Public auth configuration exposed cleanly to frontend gateway."""

    google_enabled: bool
    google_client_id: str = ""
    guest_max_turns: int = 5


class HumanChallengeResponse(BaseModel):
    """Optional first-party human verification puzzle for sign-up/sign-in."""

    challenge_id: str
    question: str
    challenge_token: str


class RegisterRequest(BaseModel):
    """Create a new VaaniFlow user account."""

    name: str = Field(..., min_length=2, max_length=80)
    email: str = Field(..., min_length=5, max_length=160)
    password: str = Field(..., min_length=6, max_length=128)
    challenge_id: Optional[str] = None
    challenge_answer: Optional[str] = None
    challenge_token: Optional[str] = None

    @field_validator("name")
    @classmethod
    def clean_name(cls, v: str) -> str:
        s = " ".join(v.strip().split())
        if len(s) < 2:
            raise ValueError("Please enter your name (at least 2 characters).")
        return s

    @field_validator("email")
    @classmethod
    def clean_email(cls, v: str) -> str:
        s = v.strip().lower()
        if "@" not in s or "." not in s.split("@")[-1]:
            raise ValueError("Please enter a valid email address.")
        return s


class LoginRequest(BaseModel):
    """Sign in with email and password."""

    email: str = Field(..., min_length=5, max_length=160)
    password: str = Field(..., min_length=1, max_length=128)
    challenge_id: Optional[str] = None
    challenge_answer: Optional[str] = None
    challenge_token: Optional[str] = None

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        return v.strip().lower()


class GoogleAuthRequest(BaseModel):
    """Sign in using a Google Identity Services ID token."""

    credential: str = Field(..., min_length=20, max_length=8192)
    challenge_id: Optional[str] = None
    challenge_answer: Optional[str] = None
    challenge_token: Optional[str] = None


class GoogleOAuthStartResponse(BaseModel):
    """Server-generated Google OAuth 2.0 authorization redirect URL."""

    auth_url: str


class GoogleOAuthExchangeRequest(BaseModel):
    """Exchange single-use OAuth handoff code for VaaniFlow session."""

    code: str = Field(..., min_length=16, max_length=512)


class ForgotPasswordRequest(BaseModel):
    """Request a time-limited password reset code."""

    email: str = Field(..., min_length=5, max_length=160)

    @field_validator("email")
    @classmethod
    def normalize_reset_email(cls, v: str) -> str:
        s = v.strip().lower()
        if "@" not in s:
            raise ValueError("Please enter a valid email address.")
        return s


class ResetPasswordRequest(BaseModel):
    """Complete password reset using email + reset code."""

    email: str = Field(..., min_length=5, max_length=160)
    code: str = Field(..., min_length=4, max_length=16)
    new_password: str = Field(..., min_length=6, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        return v.strip().lower()


class GuestStatusResponse(BaseModel):
    """Tracks temporary guest usage without creating an account."""

    guest_id: str
    turns_used: int
    max_turns: int
    remaining_turns: int


class PlanUpdateRequest(BaseModel):
    """Switch to Free tier cleanly (paid upgrades require verified Razorpay checkout)."""

    plan: Literal["free", "pro", "ultra"]


class PlanCatalogItem(BaseModel):
    """Authoritative plan catalog item exposed by backend."""

    id: UserPlan
    name: str
    tagline: str
    recommended: bool = False
    is_creator_edition: bool = False
    monthly_price_inr: int
    yearly_price_inr: int
    yearly_discount_percent: int
    daily_chat_limit: int
    daily_image_limit: int
    features: list[str] = Field(default_factory=list)
    cta_label: str


class PlanComparisonRow(BaseModel):
    """Structured feature comparison matrix row."""

    feature: str
    free: str
    pro: str
    ultra: str


class PlansCatalogResponse(BaseModel):
    """Full pricing catalog, comparison matrix, and payment gateway readiness."""

    currency: str = "INR"
    plans: list[PlanCatalogItem]
    comparison: list[PlanComparisonRow]
    razorpay_configured: bool
    razorpay_key_id: str = ""
    integration_requirements: list[str] = Field(default_factory=list)


class UsageQuotaSummary(BaseModel):
    """Live daily usage quota counters for the authenticated user."""

    usage_date: str
    chat_turns_used: int
    chat_turns_limit: int
    image_gens_used: int
    image_gens_limit: int


class BillingPaymentRecord(BaseModel):
    """Persisted Razorpay payment / invoice history entry."""

    id: str
    plan: UserPlan
    billing_cycle: BillingCycle
    amount_inr: int
    currency: str = "INR"
    gateway: str = "razorpay"
    razorpay_order_id: str
    razorpay_payment_id: Optional[str] = None
    status: Literal["created", "paid", "failed", "cancelled", "refunded"]
    failure_reason: Optional[str] = None
    created_at: str
    paid_at: Optional[str] = None


class SubscriptionOverviewResponse(BaseModel):
    """Active subscription status, expiry window, daily usage, and billing history."""

    role: UserRole = "user"
    is_creator: bool = False
    plan: UserPlan
    billing_cycle: BillingCycle = "monthly"
    membership_type: MembershipType = "free"
    status: SubscriptionStatus = "active"
    cancel_at_period_end: bool = False
    current_period_start: Optional[str] = None
    current_period_end: Optional[str] = None
    usage: UsageQuotaSummary
    razorpay_configured: bool
    billing_history: list[BillingPaymentRecord] = Field(default_factory=list)


class CheckoutOrderRequest(BaseModel):
    """Create a Razorpay order for a paid prepaid plan."""

    plan: Literal["pro", "ultra"]
    billing_cycle: Literal["monthly", "yearly"] = "monthly"


class CheckoutOrderResponse(BaseModel):
    """Razorpay order details returned to initialize Razorpay Standard Checkout."""

    order_id: str
    razorpay_key_id: str
    amount_paise: int
    amount_inr: int
    currency: str = "INR"
    plan: Literal["pro", "ultra"]
    billing_cycle: Literal["monthly", "yearly"]
    membership_type: MembershipType = "prepaid_fixed"
    duration_days: int = 30
    user_name: str
    user_email: str


class CheckoutVerifyRequest(BaseModel):
    """Verify signed Razorpay checkout completion server-side."""

    razorpay_order_id: str = Field(..., min_length=4, max_length=120)
    razorpay_payment_id: str = Field(..., min_length=4, max_length=120)
    razorpay_signature: str = Field(..., min_length=16, max_length=256)


class CheckoutFailureRequest(BaseModel):
    """Record a failed or dismissed client checkout attempt cleanly without unlocking access."""

    razorpay_order_id: str = Field(..., min_length=4, max_length=120)
    status: Literal["failed", "cancelled"] = "cancelled"
    reason: Optional[str] = Field(default=None, max_length=240)


class SubscriptionCancelRequest(BaseModel):
    """Cancel subscription renewal (at period end or immediate downgrade)."""

    immediate: bool = False


class AdminUserSummary(BaseModel):
    """User record visible in the Creator Admin Dashboard (never includes password_hash)."""

    id: str
    name: str
    email: str
    provider: Literal["email", "google"]
    role: UserRole
    plan: UserPlan
    chat_turns_today: int = 0
    image_gens_today: int = 0
    created_at: str


class AdminLimitsConfig(BaseModel):
    """Configurable platform tier quotas & limits."""

    guest_max_turns: int = Field(ge=1, le=100)
    free_daily_chat_limit: int = Field(ge=1, le=5000)
    free_daily_image_limit: int = Field(ge=0, le=500)
    pro_daily_chat_limit: int = Field(ge=1, le=20000)
    pro_daily_image_limit: int = Field(ge=0, le=2000)
    ultra_daily_chat_limit: int = Field(ge=1, le=100000)
    ultra_daily_image_limit: int = Field(ge=0, le=10000)


class AdminOverviewResponse(BaseModel):
    """Creator-only platform overview, users, quotas, and safe provider diagnostics."""

    total_users: int
    total_conversations: int
    total_messages: int
    plan_counts: dict[str, int]
    limits: AdminLimitsConfig
    providers: dict[str, str]
    configured_keys: dict[str, bool]
    razorpay_configured: bool
    users: list[AdminUserSummary]


class AdminUserPlanUpdateRequest(BaseModel):
    """Creator admin override to adjust a regular user's plan tier."""

    plan: Literal["free", "pro", "ultra"]
