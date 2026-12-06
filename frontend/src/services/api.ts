import type {
  AdminLimitsConfig,
  AdminOverviewResponse,
  AnswerMode,
  AuthConfigResponse,
  AuthResponse,
  BillingCycle,
  CheckoutOrderResponse,
  ConversationDetail,
  ConversationExportFormat,
  ConversationSummary,
  GeneratedImageRecord,
  GuestStatusResponse,
  HealthResponse,
  HumanChallengeResponse,
  ImageAttachment,
  MemoryItem,
  MemoryStateResponse,
  PlansCatalogResponse,
  PreferredLanguage,
  SubscriptionOverviewResponse,
  TranscribeResponse,
  TurnResponse,
  UserPlan,
  UserProfile,
} from "../types/chat";

const RAW_ENV_BASE = (
  (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env
    ?.VITE_API_BASE_URL ?? ""
).trim();
const IS_LOCAL_HOST =
  typeof window !== "undefined" &&
  (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");
const USE_REMOTE_IN_DEV =
  (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env
    ?.VITE_USE_REMOTE_API === "true";

export const API_BASE =
  IS_LOCAL_HOST && !USE_REMOTE_IN_DEV ? "" : RAW_ENV_BASE.replace(/\/+$/, "");

export function resolveApiUrl(url: string): string {
  if (!url) return url;
  if (/^(https?:|blob:|data:)/i.test(url)) return url;
  if (url.startsWith("/") && API_BASE) {
    return `${API_BASE}${url}`;
  }
  return url;
}

async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  const url = path.startsWith("http") ? path : `${API_BASE}${path}`;
  try {
    return await fetch(url, init);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    const target =
      API_BASE || (typeof window !== "undefined" ? window.location.origin : "backend");
    throw new Error(
      `Unable to reach VaaniFlow server (${target}). If the Render backend is waking up (~30s), please wait a moment and try again.`
    );
  }
}

const AUTH_TOKEN_KEY = "vaaniflow_auth_token";
const GUEST_ID_KEY = "vaaniflow_guest_session_id";
const GUEST_ACTIVE_KEY = "vaaniflow_guest_active";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export function getStoredAuthToken(): string | null {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredAuthToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(AUTH_TOKEN_KEY, token);
      localStorage.removeItem(GUEST_ACTIVE_KEY);
    } else {
      localStorage.removeItem(AUTH_TOKEN_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function isGuestSessionActive(): boolean {
  try {
    return localStorage.getItem(GUEST_ACTIVE_KEY) === "1" && !getStoredAuthToken();
  } catch {
    return false;
  }
}

export function setGuestSessionActive(active: boolean): void {
  try {
    if (active) {
      localStorage.setItem(GUEST_ACTIVE_KEY, "1");
      if (!localStorage.getItem(GUEST_ID_KEY)) {
        localStorage.setItem(GUEST_ID_KEY, `guest_${crypto.randomUUID()}`);
      }
    } else {
      localStorage.removeItem(GUEST_ACTIVE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function getGuestSessionId(): string | null {
  try {
    if (!isGuestSessionActive()) return null;
    let id = localStorage.getItem(GUEST_ID_KEY);
    if (!id) {
      id = `guest_${crypto.randomUUID()}`;
      localStorage.setItem(GUEST_ID_KEY, id);
    }
    return id;
  } catch {
    return null;
  }
}

export function getAuthHeaders(): Record<string, string> {
  const token = getStoredAuthToken();
  if (token) {
    return { Authorization: `Bearer ${token}` };
  }
  const guestId = getGuestSessionId();
  if (guestId) {
    return { "X-Guest-Session": guestId };
  }
  return {};
}

async function throwApiError(response: Response): Promise<never> {
  let msg = `Request failed (${response.status})`;
  try {
    const data = (await response.json()) as { detail?: string };
    if (data.detail) msg = data.detail;
  } catch {
    // Ignore JSON parse error
  }
  throw new ApiError(msg, response.status);
}

export async function fetchAuthConfig(): Promise<AuthConfigResponse> {
  const res = await apiFetch(`/api/auth/config`);
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as AuthConfigResponse;
}

export async function fetchHumanChallenge(): Promise<HumanChallengeResponse> {
  const res = await apiFetch(`/api/auth/challenge`);
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as HumanChallengeResponse;
}

export async function registerUser(params: {
  name: string;
  email: string;
  password: string;
  challengeId?: string;
  challengeToken?: string;
  challengeAnswer?: string;
}): Promise<AuthResponse> {
  const res = await apiFetch(`/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: params.name,
      email: params.email,
      password: params.password,
      challenge_id: params.challengeId ?? null,
      challenge_token: params.challengeToken ?? null,
      challenge_answer: params.challengeAnswer ?? null,
    }),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as AuthResponse;
}

export async function loginUser(params: {
  email: string;
  password: string;
  challengeId?: string;
  challengeToken?: string;
  challengeAnswer?: string;
}): Promise<AuthResponse> {
  const res = await apiFetch(`/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: params.email,
      password: params.password,
      challenge_id: params.challengeId ?? null,
      challenge_token: params.challengeToken ?? null,
      challenge_answer: params.challengeAnswer ?? null,
    }),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as AuthResponse;
}

export async function startGoogleOAuth(params?: {
  challengeId?: string;
  challengeToken?: string;
  challengeAnswer?: string;
}): Promise<{ auth_url: string }> {
  const qs = new URLSearchParams();
  if (typeof window !== "undefined") {
    qs.set("frontend_origin", window.location.origin);
  }
  if (params?.challengeId && params?.challengeToken && params?.challengeAnswer) {
    qs.set("challenge_id", params.challengeId);
    qs.set("challenge_token", params.challengeToken);
    qs.set("challenge_answer", params.challengeAnswer);
  }
  const res = await apiFetch(`/api/auth/google/start?${qs.toString()}`);
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as { auth_url: string };
}

export async function exchangeGoogleOAuthCode(code: string): Promise<AuthResponse> {
  const res = await apiFetch(`/api/auth/google/exchange`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as AuthResponse;
}

export async function loginWithGoogle(params: {
  credential: string;
  challengeId?: string;
  challengeToken?: string;
  challengeAnswer?: string;
}): Promise<AuthResponse> {
  const res = await apiFetch(`/api/auth/google`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      credential: params.credential,
      challenge_id: params.challengeId ?? null,
      challenge_token: params.challengeToken ?? null,
      challenge_answer: params.challengeAnswer ?? null,
    }),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as AuthResponse;
}

export async function requestPasswordReset(email: string): Promise<{
  ok: boolean;
  message: string;
  dev_reset_code?: string | null;
}> {
  const res = await apiFetch(`/api/auth/forgot-password`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as {
    ok: boolean;
    message: string;
    dev_reset_code?: string | null;
  };
}

export async function confirmPasswordReset(params: {
  email: string;
  code: string;
  newPassword: string;
}): Promise<{ ok: boolean; message: string }> {
  const res = await apiFetch(`/api/auth/reset-password`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: params.email,
      code: params.code,
      new_password: params.newPassword,
    }),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as { ok: boolean; message: string };
}

export async function fetchCurrentUser(): Promise<UserProfile> {
  const res = await apiFetch(`/api/auth/me`, {
    headers: getAuthHeaders(),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as UserProfile;
}

export async function updateUserPlan(plan: UserPlan): Promise<UserProfile> {
  const res = await apiFetch(`/api/auth/plan`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify({ plan }),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as UserProfile;
}

export async function fetchPlansCatalog(): Promise<PlansCatalogResponse> {
  const res = await apiFetch(`/api/billing/plans`);
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as PlansCatalogResponse;
}

export async function fetchSubscriptionOverview(): Promise<SubscriptionOverviewResponse> {
  const res = await apiFetch(`/api/billing/subscription`, {
    headers: getAuthHeaders(),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as SubscriptionOverviewResponse;
}

export async function createCheckoutOrder(params: {
  plan: "pro" | "ultra";
  billingCycle: BillingCycle;
}): Promise<CheckoutOrderResponse> {
  const res = await apiFetch(`/api/billing/checkout/create`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify({
      plan: params.plan,
      billing_cycle: params.billingCycle,
    }),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as CheckoutOrderResponse;
}

export async function reportCheckoutFailure(params: {
  razorpayOrderId: string;
  status: "failed" | "cancelled";
  reason?: string;
}): Promise<{ ok: boolean }> {
  const res = await apiFetch(`/api/billing/checkout/fail`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify({
      razorpay_order_id: params.razorpayOrderId,
      status: params.status,
      reason: params.reason ?? null,
    }),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as { ok: boolean };
}

export async function verifyCheckoutPayment(params: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}): Promise<SubscriptionOverviewResponse> {
  const res = await apiFetch(`/api/billing/checkout/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify({
      razorpay_order_id: params.razorpayOrderId,
      razorpay_payment_id: params.razorpayPaymentId,
      razorpay_signature: params.razorpaySignature,
    }),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as SubscriptionOverviewResponse;
}

export async function cancelUserSubscription(
  immediate = false
): Promise<SubscriptionOverviewResponse> {
  const res = await apiFetch(`/api/billing/subscription/cancel`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify({ immediate }),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as SubscriptionOverviewResponse;
}

export async function resumeUserSubscription(): Promise<SubscriptionOverviewResponse> {
  const res = await apiFetch(`/api/billing/subscription/resume`, {
    method: "POST",
    headers: getAuthHeaders(),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as SubscriptionOverviewResponse;
}

export async function downgradeUserToFree(): Promise<SubscriptionOverviewResponse> {
  const res = await apiFetch(`/api/billing/subscription/downgrade`, {
    method: "POST",
    headers: getAuthHeaders(),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as SubscriptionOverviewResponse;
}

export async function fetchAdminOverview(): Promise<AdminOverviewResponse> {
  const res = await apiFetch(`/api/admin/overview`, {
    headers: getAuthHeaders(),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as AdminOverviewResponse;
}

export async function adminUpdateUserPlan(
  targetUserId: string,
  plan: "free" | "pro" | "ultra"
): Promise<AdminOverviewResponse> {
  const res = await apiFetch(
    `/api/admin/users/${encodeURIComponent(targetUserId)}/plan`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...getAuthHeaders() },
      body: JSON.stringify({ plan }),
    }
  );
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as AdminOverviewResponse;
}

export async function adminUpdateLimits(
  limits: AdminLimitsConfig
): Promise<AdminOverviewResponse> {
  const res = await apiFetch(`/api/admin/limits`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify(limits),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as AdminOverviewResponse;
}

export async function logoutUser(): Promise<void> {
  const headers = getAuthHeaders();
  if (headers.Authorization) {
    await apiFetch(`/api/auth/logout`, {
      method: "POST",
      headers,
    }).catch(() => undefined);
  }
  setStoredAuthToken(null);
}

export async function fetchGuestStatus(): Promise<GuestStatusResponse> {
  const res = await apiFetch(`/api/auth/guest`, {
    headers: getAuthHeaders(),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as GuestStatusResponse;
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await apiFetch(`/api/health`);
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as HealthResponse;
}

export async function listConversations(q?: string): Promise<ConversationSummary[]> {
  const qs = q && q.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
  const res = await apiFetch(`/api/conversations${qs}`, {
    headers: getAuthHeaders(),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as ConversationSummary[];
}

export async function searchConversations(
  query: string,
  signal?: AbortSignal
): Promise<ConversationSummary[]> {
  const res = await apiFetch(
    `/api/conversations/search?q=${encodeURIComponent(query.trim())}`,
    {
      headers: getAuthHeaders(),
      signal,
    }
  );
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as ConversationSummary[];
}

export async function getConversation(id: string): Promise<ConversationDetail> {
  const res = await apiFetch(`/api/conversations/${encodeURIComponent(id)}`, {
    headers: getAuthHeaders(),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as ConversationDetail;
}

export async function renameConversation(
  id: string,
  title: string
): Promise<ConversationSummary> {
  const res = await apiFetch(`/api/conversations/${encodeURIComponent(id)}/rename`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify({ title }),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as ConversationSummary;
}

export async function pinConversation(
  id: string,
  isPinned: boolean
): Promise<ConversationSummary> {
  const res = await apiFetch(`/api/conversations/${encodeURIComponent(id)}/pin`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify({ is_pinned: isPinned }),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as ConversationSummary;
}

export async function deleteConversation(id: string): Promise<void> {
  const res = await apiFetch(`/api/conversations/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: getAuthHeaders(),
  });
  if (!res.ok) await throwApiError(res);
}

export async function exportConversationFile(
  id: string,
  format: ConversationExportFormat,
  fallbackTitle = "vaaniflow-conversation"
): Promise<{ blob: Blob; filename: string }> {
  const res = await apiFetch(
    `/api/conversations/${encodeURIComponent(id)}/export?format=${encodeURIComponent(format)}`,
    { headers: getAuthHeaders() }
  );
  if (!res.ok) await throwApiError(res);
  const blob = await res.blob();
  const disp = res.headers.get("Content-Disposition") ?? "";
  const match = disp.match(/filename="([^"]+)"/i);
  const slug =
    fallbackTitle
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "vaaniflow-conversation";
  const filename = match?.[1] ?? `${slug}.${format}`;
  return { blob, filename };
}

export async function fetchMemoryState(): Promise<MemoryStateResponse> {
  const res = await apiFetch(`/api/memory`, {
    headers: getAuthHeaders(),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as MemoryStateResponse;
}

export async function updateMemorySettings(enabled: boolean): Promise<MemoryStateResponse> {
  const res = await apiFetch(`/api/memory/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify({ enabled }),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as MemoryStateResponse;
}

export async function saveMemoryItem(
  content: string,
  category: MemoryItem["category"] = "preference"
): Promise<MemoryItem> {
  const res = await apiFetch(`/api/memory`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify({ content, category }),
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as MemoryItem;
}

export async function deleteMemoryItem(id: string): Promise<void> {
  const res = await apiFetch(`/api/memory/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: getAuthHeaders(),
  });
  if (!res.ok) await throwApiError(res);
}

export async function clearAllMemories(): Promise<void> {
  const res = await apiFetch(`/api/memory`, {
    method: "DELETE",
    headers: getAuthHeaders(),
  });
  if (!res.ok) await throwApiError(res);
}

export async function generateAiImages(params: {
  prompt: string;
  caption?: string;
  messageId?: string;
  conversationId?: string | null;
  mode?: "generate" | "regenerate" | "variations";
  count?: number;
  aspectRatio?: "1:1" | "16:9" | "4:3" | "3:4" | "9:16";
  signal?: AbortSignal;
}): Promise<{
  images: GeneratedImageRecord[];
  provider: string;
  generation_ms: number;
}> {
  const res = await apiFetch(`/api/images/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify({
      prompt: params.prompt,
      caption: params.caption,
      message_id: params.messageId,
      conversation_id: params.conversationId,
      mode: params.mode ?? "generate",
      count: params.count ?? 1,
      aspect_ratio: params.aspectRatio ?? "16:9",
    }),
    signal: params.signal,
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as {
    images: GeneratedImageRecord[];
    provider: string;
    generation_ms: number;
  };
}

export function uploadImageWithProgress(
  file: File,
  onProgress: (percent: number) => void,
  signal?: AbortSignal
): Promise<ImageAttachment> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${API_BASE}/api/images/upload`);
    const authHeaders = getAuthHeaders();
    Object.entries(authHeaders).forEach(([k, v]) => {
      xhr.setRequestHeader(k, v);
    });

    const onAbort = () => {
      xhr.abort();
      reject(new DOMException("Image upload cancelled.", "AbortError"));
    };
    if (signal) {
      if (signal.aborted) {
        reject(new DOMException("Image upload cancelled.", "AbortError"));
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        const pct = Math.min(99, Math.max(5, Math.round((evt.loaded / evt.total) * 100)));
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      signal?.removeEventListener("abort", onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress(100);
        try {
          resolve(JSON.parse(xhr.responseText) as ImageAttachment);
        } catch {
          reject(new Error("Invalid response from image upload server."));
        }
        return;
      }
      let msg = `Image upload failed (${xhr.status})`;
      try {
        const parsed = JSON.parse(xhr.responseText) as { detail?: string };
        if (parsed.detail) msg = parsed.detail;
      } catch {
        // Ignore parse failure
      }
      reject(new Error(msg));
    };

    xhr.onerror = () => {
      signal?.removeEventListener("abort", onAbort);
      reject(new Error("Network error while uploading image."));
    };

    const form = new FormData();
    form.append("file", file, file.name);
    xhr.send(form);
  });
}

export async function transcribeVoice(params: {
  audioBlob: Blob;
  preferredLanguage: PreferredLanguage;
  speechLanguage?: PreferredLanguage;
  requestId?: string;
  signal?: AbortSignal;
}): Promise<TranscribeResponse> {
  const form = new FormData();
  const ext = params.audioBlob.type.includes("mp4")
    ? "mp4"
    : params.audioBlob.type.includes("ogg")
      ? "ogg"
      : "webm";
  form.append("audio", params.audioBlob, `voice.${ext}`);
  form.append("preferred_language", params.preferredLanguage);
  form.append("speech_language", params.speechLanguage ?? "auto");
  if (params.requestId) {
    form.append("request_id", params.requestId);
  }

  const res = await apiFetch(`/api/voice/transcribe`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: form,
    signal: params.signal,
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as TranscribeResponse;
}

export async function sendVoiceTurn(params: {
  audioBlob: Blob;
  conversationId: string | null;
  preferredLanguage: PreferredLanguage;
  answerMode?: AnswerMode;
  researchMode?: boolean;
  useMemory?: boolean;
  signal?: AbortSignal;
}): Promise<TurnResponse> {
  const form = new FormData();
  const ext = params.audioBlob.type.includes("mp4")
    ? "mp4"
    : params.audioBlob.type.includes("ogg")
      ? "ogg"
      : "webm";
  form.append("audio", params.audioBlob, `voice.${ext}`);
  if (params.conversationId) {
    form.append("conversation_id", params.conversationId);
  }
  form.append("preferred_language", params.preferredLanguage);
  if (params.answerMode) {
    form.append("answer_mode", params.answerMode);
  }
  if (params.researchMode !== undefined) {
    form.append("research_mode", String(params.researchMode));
  }
  if (params.useMemory !== undefined) {
    form.append("use_memory", String(params.useMemory));
  }

  const res = await apiFetch(`/api/voice/turn`, {
    method: "POST",
    headers: getAuthHeaders(),
    body: form,
    signal: params.signal,
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as TurnResponse;
}

export interface StreamedAudioChunk {
  seq: number;
  audioBase64: string;
  audioMimeType: string;
  voiceUsed?: string;
}

export async function streamTextTurn(params: {
  message: string;
  conversationId: string | null;
  preferredLanguage: PreferredLanguage;
  detectedInputLanguage?: string;
  includeAudio: boolean;
  answerMode?: AnswerMode;
  researchMode?: boolean;
  useMemory?: boolean;
  autoVisualMode?: boolean;
  generateImage?: boolean;
  attachments?: ImageAttachment[];
  requestId?: string;
  submittedAtMs?: number;
  signal?: AbortSignal;
  onStatus?: (stage: "thinking" | "searching", query?: string) => void;
  onDelta?: (textDelta: string) => void;
  onTextComplete?: (partialResponse: TurnResponse) => void;
  onAudioChunk?: (chunk: StreamedAudioChunk) => void;
  onImageComplete?: (payload: {
    assistantMessageId: string;
    images: GeneratedImageRecord[];
  }) => void;
  onImageError?: (payload: {
    assistantMessageId: string;
    detail: string;
    prompt?: string;
  }) => void;
}): Promise<TurnResponse> {
  const tStart = performance.now();
  const submitToRequestMs =
    typeof params.submittedAtMs === "number"
      ? Math.max(0, tStart - params.submittedAtMs)
      : 0;

  const res = await apiFetch(`/api/chat/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify({
      message: params.message,
      conversation_id: params.conversationId,
      preferred_language: params.preferredLanguage,
      detected_input_language: params.detectedInputLanguage,
      include_audio: params.includeAudio,
      answer_mode: params.answerMode ?? "quick",
      research_mode: params.researchMode ?? false,
      use_memory: params.useMemory,
      auto_visual_mode: params.autoVisualMode ?? true,
      generate_image: params.generateImage,
      attachments: params.attachments ?? [],
      request_id: params.requestId,
    }),
    signal: params.signal,
  });

  if (!res.ok) {
    await throwApiError(res);
  }
  if (!res.body) {
    return sendTextTurn(params);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalResponse: TurnResponse | null = null;
  let firstTokenAt: number | null = null;
  let firstAudioAt: number | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const frames = buffer.split("\n\n");
    buffer = frames.pop() ?? "";

    for (const frame of frames) {
      const lines = frame.split("\n");
      let eventType = "message";
      const dataLines: string[] = [];
      for (const line of lines) {
        if (line.startsWith("event:")) {
          eventType = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length === 0) continue;
      const payload = JSON.parse(dataLines.join("\n")) as Record<string, unknown>;

      if (eventType === "status") {
        const stage = payload.stage === "searching" ? "searching" : "thinking";
        params.onStatus?.(stage, payload.query as string | undefined);
      } else if (eventType === "delta") {
        const deltaText = String(payload.text ?? "");
        if (deltaText && firstTokenAt === null) {
          firstTokenAt = performance.now();
        }
        params.onDelta?.(deltaText);
      } else if (eventType === "text_done") {
        params.onTextComplete?.(payload as unknown as TurnResponse);
      } else if (eventType === "audio") {
        const b64 = String(payload.audio_base64 ?? "");
        if (b64) {
          if (firstAudioAt === null) {
            firstAudioAt = performance.now();
          }
          params.onAudioChunk?.({
            seq: Number(payload.seq ?? 0),
            audioBase64: b64,
            audioMimeType: String(payload.audio_mime_type ?? "audio/mpeg"),
            voiceUsed: String(payload.voice_used ?? ""),
          });
        }
      } else if (eventType === "image_done") {
        params.onImageComplete?.({
          assistantMessageId: String(payload.assistant_message_id ?? ""),
          images: (payload.images as GeneratedImageRecord[]) ?? [],
        });
      } else if (eventType === "image_error") {
        params.onImageError?.({
          assistantMessageId: String(payload.assistant_message_id ?? ""),
          detail: String(payload.detail ?? "Image generation failed."),
          prompt: payload.prompt ? String(payload.prompt) : undefined,
        });
      } else if (eventType === "done") {
        finalResponse = payload as unknown as TurnResponse;
      } else if (eventType === "error") {
        throw new Error(String(payload.detail ?? "Streaming failed."));
      }
    }
  }

  if (!finalResponse) {
    throw new Error("Connection closed before response completed.");
  }

  const isDev = Boolean(
    (import.meta as ImportMeta & { env?: { DEV?: boolean } }).env?.DEV
  );
  if (isDev) {
    const totalClientMs = Math.round(performance.now() - tStart);
    const clientTtftMs =
      firstTokenAt !== null ? Math.round(firstTokenAt - tStart) : null;
    const clientTtsStartupMs =
      firstAudioAt !== null ? Math.round(firstAudioAt - tStart) : null;
    console.info("[VaaniFlow Perf]", {
      submitToRequestMs: Math.round(submitToRequestMs),
      clientTtftMs,
      clientTtsStartupMs,
      totalClientMs,
      backend: finalResponse.metrics ?? null,
    });
  }

  return finalResponse;
}

export async function sendTextTurn(params: {
  message: string;
  conversationId: string | null;
  preferredLanguage: PreferredLanguage;
  detectedInputLanguage?: string;
  includeAudio: boolean;
  answerMode?: AnswerMode;
  researchMode?: boolean;
  useMemory?: boolean;
  attachments?: ImageAttachment[];
  requestId?: string;
  signal?: AbortSignal;
}): Promise<TurnResponse> {
  const res = await apiFetch(`/api/chat/turn`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify({
      message: params.message,
      conversation_id: params.conversationId,
      preferred_language: params.preferredLanguage,
      detected_input_language: params.detectedInputLanguage,
      include_audio: params.includeAudio,
      answer_mode: params.answerMode ?? "quick",
      research_mode: params.researchMode ?? false,
      use_memory: params.useMemory,
      attachments: params.attachments ?? [],
      request_id: params.requestId,
    }),
    signal: params.signal,
  });
  if (!res.ok) await throwApiError(res);
  return (await res.json()) as TurnResponse;
}
