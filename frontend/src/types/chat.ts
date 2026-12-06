export type PreferredLanguage = "auto" | "en" | "hi" | "mr";

export type KnowledgeBasis = "web_search" | "model_knowledge" | "clarification";

export type AnswerMode = "quick" | "detailed" | "beginner" | "step_by_step";

export type ActionCardType =
  | "plan"
  | "checklist"
  | "comparison"
  | "explanation"
  | "summary"
  | "research"
  | "general";

export type VoiceState =
  | "idle"
  | "listening"
  | "transcribing"
  | "thinking"
  | "searching"
  | "speaking"
  | "interrupted"
  | "error";

export type MicStatus = "unknown" | "granted" | "denied" | "unavailable";

export interface SearchSource {
  title: string;
  url: string;
  snippet: string;
  published_date?: string | null;
}

export interface ComparisonEntry {
  label: string;
  detail: string;
}

export interface ActionCardPayload {
  card_type: ActionCardType;
  title: string;
  summary: string;
  items: string[];
  comparisons: ComparisonEntry[];
}

export interface ImageAttachment {
  id: string;
  stored_name: string;
  filename: string;
  mime_type: "image/jpeg" | "image/png" | "image/webp";
  size_bytes: number;
  url: string;
  width?: number | null;
  height?: number | null;
}

export interface GeneratedImageRecord {
  id: string;
  stored_name: string;
  url: string;
  prompt: string;
  caption: string;
  mime_type: string;
  aspect_ratio: string;
  provider: string;
}

export interface PendingImageItem {
  localId: string;
  previewUrl: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  status: "uploading" | "uploaded" | "error";
  progress: number;
  errorMessage?: string;
  uploaded?: ImageAttachment;
}

export interface WordConfidence {
  word: string;
  confidence: number;
  start?: number | null;
  end?: number | null;
}

export interface TranscribeResponse {
  transcript: string;
  detected_language: string;
  confidence: number;
  is_clear: boolean;
  reason?: string | null;
  clarification_message?: string | null;
  clarification_language?: string | null;
  provider: string;
  word_confidences?: WordConfidence[];
}

export interface TranscriptStudioDraft {
  transcript: string;
  originalTranscript: string;
  detectedLanguage: string;
  confidence: number;
  wordConfidences: WordConfidence[];
  provider: string;
  waveformSnapshot: number[];
  durationMs: number;
}

export interface PerformanceMetrics {
  route: string;
  context_ms: number;
  search_ms: number;
  llm_ttft_ms: number;
  llm_total_ms: number;
  tts_startup_ms: number;
  tts_total_ms: number;
  total_ms: number;
}

export interface TurnResponse {
  conversation_id: string;
  user_message_id: string;
  assistant_message_id: string;
  transcript: string;
  detected_input_language: string;
  reply_text: string;
  response_language: string;
  effective_language?: string | null;
  switched_language?: string | null;
  knowledge_basis: KnowledgeBasis;
  used_web_search: boolean;
  search_query?: string | null;
  sources: SearchSource[];
  answer_mode?: AnswerMode;
  research_mode?: boolean;
  action_card?: ActionCardPayload | null;
  follow_up_questions?: string[];
  memory_suggestion?: string | null;
  memory_used?: boolean;
  audio_base64?: string | null;
  audio_mime_type?: string | null;
  voice_used?: string | null;
  needs_clarification: boolean;
  clarity_reason?: string | null;
  user_attachments?: ImageAttachment[];
  generated_images?: GeneratedImageRecord[];
  image_generation_pending?: boolean;
  pending_image_prompt?: string | null;
  metrics?: PerformanceMetrics | null;
}

export interface UIMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  language: string;
  knowledgeBasis?: KnowledgeBasis | null;
  searchQuery?: string | null;
  sources?: SearchSource[];
  answerMode?: AnswerMode | null;
  researchMode?: boolean;
  actionCard?: ActionCardPayload | null;
  followUpQuestions?: string[];
  memorySuggestion?: string | null;
  memoryUsed?: boolean;
  attachments?: ImageAttachment[];
  generatedImages?: GeneratedImageRecord[];
  isGeneratingImages?: boolean;
  pendingImagePrompt?: string | null;
  imageGenerationError?: string | null;
  audioBase64?: string | null;
  audioMimeType?: string | null;
  voiceUsed?: string | null;
  isClarification?: boolean;
  isStreaming?: boolean;
  createdAt: string;
}

export type ConversationExportFormat = "txt" | "md" | "json";

export interface ConversationSummary {
  id: string;
  title: string;
  preferred_language: PreferredLanguage;
  is_pinned?: boolean;
  pinned_at?: string | null;
  title_is_custom?: boolean;
  match_snippet?: string | null;
  match_field?: "title" | "message" | "both" | null;
  created_at: string;
  updated_at: string;
  message_count: number;
}

export interface ConversationDetail {
  id: string;
  title: string;
  preferred_language: PreferredLanguage;
  is_pinned?: boolean;
  pinned_at?: string | null;
  title_is_custom?: boolean;
  created_at: string;
  updated_at: string;
  messages: Array<{
    id: string;
    conversation_id: string;
    role: "user" | "assistant";
    content: string;
    language: string;
    knowledge_basis?: KnowledgeBasis | null;
    search_query?: string | null;
    sources: SearchSource[];
    answer_mode?: AnswerMode | null;
    research_mode?: boolean;
    action_card?: ActionCardPayload | null;
    follow_up_questions?: string[];
    attachments?: ImageAttachment[];
    generated_images?: GeneratedImageRecord[];
    created_at: string;
  }>;
}

export interface MemoryItem {
  id: string;
  content: string;
  category: "preference" | "profile" | "goal" | "context";
  created_at: string;
}

export interface MemoryStateResponse {
  enabled: boolean;
  items: MemoryItem[];
}

export interface HealthResponse {
  status: string;
  providers: Record<string, string>;
  configured_keys: Record<string, boolean>;
}

export type UserRole = "user" | "creator";
export type UserPlan = "free" | "pro" | "ultra" | "creator";
export type BillingCycle = "monthly" | "yearly" | "lifetime";
export type SubscriptionStatus =
  | "active"
  | "canceled"
  | "past_due"
  | "expired"
  | "halted"
  | "inactive";
export type MembershipType = "free" | "prepaid_fixed" | "lifetime";

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  avatar_url?: string | null;
  auth_provider?: "email" | "google";
  provider?: "email" | "google";
  role?: UserRole;
  plan: UserPlan;
  is_creator?: boolean;
  created_at: string;
}

export interface PlanCatalogItem {
  id: UserPlan;
  name: string;
  tagline: string;
  recommended: boolean;
  is_creator_edition?: boolean;
  monthly_price_inr: number;
  yearly_price_inr: number;
  yearly_discount_percent: number;
  daily_chat_limit: number;
  daily_image_limit: number;
  features: string[];
  cta_label: string;
}

export interface PlanComparisonRow {
  feature: string;
  free: string;
  pro: string;
  ultra: string;
}

export interface PlansCatalogResponse {
  currency: string;
  plans: PlanCatalogItem[];
  comparison: PlanComparisonRow[];
  razorpay_configured: boolean;
  razorpay_key_id: string;
  integration_requirements: string[];
}

export interface UsageQuotaSummary {
  usage_date: string;
  chat_turns_used: number;
  chat_turns_limit: number;
  image_gens_used: number;
  image_gens_limit: number;
}

export interface BillingPaymentRecord {
  id: string;
  plan: UserPlan;
  billing_cycle: BillingCycle;
  amount_inr: number;
  currency: string;
  gateway: string;
  razorpay_order_id: string;
  razorpay_payment_id?: string | null;
  status: "created" | "paid" | "failed" | "cancelled" | "refunded";
  failure_reason?: string | null;
  created_at: string;
  paid_at?: string | null;
}

export interface SubscriptionOverviewResponse {
  role?: UserRole;
  is_creator?: boolean;
  plan: UserPlan;
  billing_cycle: BillingCycle;
  membership_type?: MembershipType;
  status: SubscriptionStatus;
  cancel_at_period_end: boolean;
  current_period_start?: string | null;
  current_period_end?: string | null;
  usage: UsageQuotaSummary;
  razorpay_configured: boolean;
  billing_history: BillingPaymentRecord[];
}

export interface AdminUserSummary {
  id: string;
  name: string;
  email: string;
  provider: "email" | "google";
  role: UserRole;
  plan: UserPlan;
  chat_turns_today: number;
  image_gens_today: number;
  created_at: string;
}

export interface AdminLimitsConfig {
  guest_max_turns: number;
  free_daily_chat_limit: number;
  free_daily_image_limit: number;
  pro_daily_chat_limit: number;
  pro_daily_image_limit: number;
  ultra_daily_chat_limit: number;
  ultra_daily_image_limit: number;
}

export interface AdminOverviewResponse {
  total_users: number;
  total_conversations: number;
  total_messages: number;
  plan_counts: Record<string, number>;
  limits: AdminLimitsConfig;
  providers: Record<string, string>;
  configured_keys: Record<string, boolean>;
  razorpay_configured: boolean;
  users: AdminUserSummary[];
}

export interface CheckoutOrderResponse {
  order_id: string;
  razorpay_key_id: string;
  amount_paise: number;
  amount_inr: number;
  currency: string;
  plan: "pro" | "ultra";
  billing_cycle: BillingCycle;
  membership_type?: MembershipType;
  duration_days?: number;
  user_name: string;
  user_email: string;
}

export interface AuthResponse {
  token: string;
  user: UserProfile;
}

export interface AuthConfigResponse {
  google_enabled: boolean;
  google_client_id: string;
  guest_max_turns: number;
}

export interface HumanChallengeResponse {
  challenge_id: string;
  question: string;
  challenge_token: string;
}

export interface GuestStatusResponse {
  guest_id: string;
  turns_used: number;
  max_turns: number;
  remaining_turns: number;
}
