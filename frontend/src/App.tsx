import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  History,
  ImagePlus,
  Mic,
  PanelLeftOpen,
  PanelRightOpen,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { AccountMenu } from "./components/AccountMenu";
import { AdminDashboardModal } from "./components/AdminDashboardModal";
import { AmbientBackdrop } from "./components/AmbientBackdrop";
import { AuthGatewayPage } from "./components/AuthGatewayPage";
import { PlansPricingModal } from "./components/PlansPricingModal";
import {
  ConnectionStatus,
  type ConnectionState,
} from "./components/ConnectionStatus";
import { ConversationView } from "./components/ConversationView";
import { HistorySidebar } from "./components/HistorySidebar";
import { ImageAttachmentStrip } from "./components/ImageAttachmentStrip";
import {
  ImageLightboxModal,
  type LightboxImageItem,
} from "./components/ImageLightboxModal";
import { IntelligenceModeBar } from "./components/IntelligenceModeBar";
import { IntelligencePanel } from "./components/IntelligencePanel";
import { LanguageSelector } from "./components/LanguageSelector";
import { LiveTranscriptStudio } from "./components/LiveTranscriptStudio";
import { MemoryPrivacyModal } from "./components/MemoryPrivacyModal";
import { MicPermissionBadge } from "./components/MicPermissionBadge";
import { SettingsPopover } from "./components/SettingsPopover";
import { StatusBanner } from "./components/StatusBanner";
import { TextFallbackBar } from "./components/TextFallbackBar";
import { VaaniLogo } from "./components/VaaniLogo";
import { VoiceOrb } from "./components/VoiceOrb";
import { createLiquidPointerHandlers, vfHoverClass } from "./utils/interactiveHover";
import { useAudioPlayer } from "./hooks/useAudioPlayer";
import { useConversations } from "./hooks/useConversations";
import { useVoiceRecorder } from "./hooks/useVoiceRecorder";
import {
  clearAllMemories,
  deleteMemoryItem,
  exchangeGoogleOAuthCode,
  fetchCurrentUser,
  fetchGuestStatus,
  fetchHealth,
  fetchMemoryState,
  generateAiImages,
  getStoredAuthToken,
  isGuestSessionActive,
  logoutUser,
  resolveApiUrl,
  saveMemoryItem,
  setGuestSessionActive,
  setStoredAuthToken,
  streamTextTurn,
  transcribeVoice,
  updateMemorySettings,
  uploadImageWithProgress,
} from "./services/api";
import type {
  AnswerMode,
  AuthResponse,
  GeneratedImageRecord,
  GuestStatusResponse,
  HealthResponse,
  ImageAttachment,
  MemoryItem,
  PendingImageItem,
  PreferredLanguage,
  TranscriptStudioDraft,
  TurnResponse,
  UIMessage,
  UserPlan,
  UserProfile,
  VoiceState,
  WordConfidence,
} from "./types/chat";
import { extractIntelligence } from "./utils/intelligenceParser";
import {
  parseVoiceWorkspaceInput,
  type WorkspaceCommand,
} from "./utils/voiceCommands";

const LANG_LABEL_MAP: Record<PreferredLanguage, string> = {
  auto: "Auto Language",
  mr: "मराठी",
  hi: "हिन्दी",
  en: "English",
};

const MAX_IMAGE_ATTACHMENTS = 4;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_IMAGE_EXT_RE = /\.(jpg|jpeg|png|webp)$/i;
const ALLOWED_IMAGE_MIME_SET = new Set(["image/jpeg", "image/png", "image/webp"]);

function validateImageCandidate(file: File): string | null {
  const mime = (file.type || "").toLowerCase();
  const validExt = ALLOWED_IMAGE_EXT_RE.test(file.name || "");
  if (!ALLOWED_IMAGE_MIME_SET.has(mime) && !validExt) {
    return `"${file.name}" is not supported. Use JPG, JPEG, PNG, or WEBP.`;
  }
  if (file.size <= 0) {
    return `"${file.name}" is empty.`;
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return `"${file.name}" exceeds the 10 MB size limit.`;
  }
  return null;
}

export default function App() {
  const [authChecking, setAuthChecking] = useState(true);
  const [hasEnteredApp, setHasEnteredApp] = useState(false);
  const [authGatewayMode, setAuthGatewayMode] = useState<"signup" | "signin">("signup");
  const [authGatewayNotice, setAuthGatewayNotice] = useState<string | null>(null);
  const [authGatewayError, setAuthGatewayError] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [isGuest, setIsGuest] = useState(false);
  const [guestStatus, setGuestStatus] = useState<GuestStatusResponse | null>(null);
  const [plansModalOpen, setPlansModalOpen] = useState(false);
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [pendingCheckoutAfterAuth, setPendingCheckoutAfterAuth] = useState(false);

  const [preferredLanguage, setPreferredLanguage] =
    useState<PreferredLanguage>("auto");
  const [autoStopOnSilence, setAutoStopOnSilence] = useState(true);
  const [speakTextReplies, setSpeakTextReplies] = useState(true);

  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);
  const [mobileIntelOpen, setMobileIntelOpen] = useState(false);
  const [desktopHistoryCollapsed, setDesktopHistoryCollapsed] = useState(false);
  const [desktopIntelCollapsed, setDesktopIntelCollapsed] = useState(false);

  const [turnStage, setTurnStage] = useState<
    "idle" | "transcribing" | "thinking" | "searching"
  >("idle");
  const [answerMode, setAnswerMode] = useState<AnswerMode>("quick");
  const [researchMode, setResearchMode] = useState(false);
  const [autoVisualMode, setAutoVisualMode] = useState(true);
  const [memoryEnabled, setMemoryEnabled] = useState(false);
  const [memoryItems, setMemoryItems] = useState<MemoryItem[]>([]);
  const [memoryModalOpen, setMemoryModalOpen] = useState(false);
  const [checkedStepMap, setCheckedStepMap] = useState<
    Record<string, Record<number, boolean>>
  >({});
  const [latestExpandedOverride, setLatestExpandedOverride] = useState<
    boolean | null
  >(null);
  const [wasInterrupted, setWasInterrupted] = useState(false);
  const [hasTurnError, setHasTurnError] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState<string | null>(null);
  const [reviewBeforeSend, setReviewBeforeSend] = useState(false);
  const [studioDraft, setStudioDraft] = useState<TranscriptStudioDraft | null>(null);
  const [liveEditableText, setLiveEditableText] = useState("");
  const [hasEditedLiveText, setHasEditedLiveText] = useState(false);
  const [canRetryTurn, setCanRetryTurn] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [pendingImages, setPendingImages] = useState<PendingImageItem[]>([]);
  const [isDragOverChat, setIsDragOverChat] = useState(false);
  const [lightboxState, setLightboxState] = useState<{
    images: LightboxImageItem[];
    index: number;
  } | null>(null);
  const [connectionState, setConnectionState] =
    useState<ConnectionState>("checking");
  const [health, setHealth] = useState<HealthResponse | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const inputCapsuleHandlers = createLiquidPointerHandlers<HTMLDivElement>();
  const pendingImagesRef = useRef<PendingImageItem[]>(pendingImages);
  const dragDepthRef = useRef(0);
  const inFlightRef = useRef(false);
  const lastAudioBlobRef = useRef<Blob | null>(null);
  const lastFailedTextRef = useRef<string | null>(null);
  const lastAutoPlayedIdRef = useRef<string | null>(null);
  const interruptTimerRef = useRef<number | null>(null);
  const reviewBeforeSendRef = useRef(reviewBeforeSend);
  const forceSendNextStopRef = useRef(false);
  const forceReviewNextStopRef = useRef(false);
  const liveEditableRef = useRef("");
  const hasEditedLiveRef = useRef(false);
  const liveSpeechCombinedRef = useRef("");
  const liveWordConfRef = useRef<WordConfidence[]>([]);
  const liveConfidenceRef = useRef<number | null>(null);
  const waveSnapRef = useRef<number[]>([]);
  const elapsedMsRef = useRef(0);

  useEffect(() => {
    reviewBeforeSendRef.current = reviewBeforeSend;
  }, [reviewBeforeSend]);

  useEffect(() => {
    pendingImagesRef.current = pendingImages;
  }, [pendingImages]);

  const startImageUpload = useCallback((file: File, replaceLocalId?: string) => {
    const localId =
      replaceLocalId ??
      `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const previewUrl = URL.createObjectURL(file);

    setPendingImages((prev) => {
      if (replaceLocalId) {
        return prev.map((item) => {
          if (item.localId !== replaceLocalId) return item;
          if (item.previewUrl.startsWith("blob:")) {
            URL.revokeObjectURL(item.previewUrl);
          }
          return {
            localId,
            previewUrl,
            filename: file.name,
            mimeType: file.type || "image/png",
            sizeBytes: file.size,
            status: "uploading",
            progress: 8,
          };
        });
      }
      return [
        ...prev,
        {
          localId,
          previewUrl,
          filename: file.name,
          mimeType: file.type || "image/png",
          sizeBytes: file.size,
          status: "uploading",
          progress: 8,
        },
      ];
    });

    void uploadImageWithProgress(file, (progress) => {
      setPendingImages((prev) =>
        prev.map((item) =>
          item.localId === localId ? { ...item, progress } : item
        )
      );
    })
      .then((uploaded) => {
        setPendingImages((prev) =>
          prev.map((item) =>
            item.localId === localId
              ? { ...item, status: "uploaded", progress: 100, uploaded }
              : item
          )
        );
      })
      .catch((err: Error) => {
        const msg = err.message || `Failed to upload ${file.name}.`;
        setBannerMessage(msg);
        setPendingImages((prev) =>
          prev.map((item) =>
            item.localId === localId
              ? { ...item, status: "error", progress: 0, errorMessage: msg }
              : item
          )
        );
      });
  }, []);

  const handleSelectImages = useCallback(
    (files: FileList | File[]) => {
      const list = Array.from(files);
      if (list.length === 0) return;

      const currentCount = pendingImagesRef.current.length;
      const remainingSlots = Math.max(0, MAX_IMAGE_ATTACHMENTS - currentCount);
      if (remainingSlots <= 0) {
        setBannerMessage(
          `You can attach up to ${MAX_IMAGE_ATTACHMENTS} images per message.`
        );
        return;
      }

      const validFiles: File[] = [];
      let rejectedReason: string | null = null;
      for (const file of list) {
        const err = validateImageCandidate(file);
        if (err) {
          if (!rejectedReason) rejectedReason = err;
          continue;
        }
        if (validFiles.length < remainingSlots) {
          validFiles.push(file);
        } else if (!rejectedReason) {
          rejectedReason = `Maximum ${MAX_IMAGE_ATTACHMENTS} images attached; extra files skipped.`;
        }
      }

      if (rejectedReason) {
        setBannerMessage(rejectedReason);
      } else {
        setBannerMessage(null);
      }

      for (const file of validFiles) {
        startImageUpload(file);
      }
    },
    [startImageUpload]
  );

  const handleRemovePendingImage = useCallback((localId: string) => {
    setPendingImages((prev) => {
      const target = prev.find((item) => item.localId === localId);
      if (target && target.previewUrl.startsWith("blob:")) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((item) => item.localId !== localId);
    });
  }, []);

  const handleReplacePendingImage = useCallback(
    (localId: string, file: File) => {
      const err = validateImageCandidate(file);
      if (err) {
        setBannerMessage(err);
        return;
      }
      setBannerMessage(null);
      startImageUpload(file, localId);
    },
    [startImageUpload]
  );

  const handlePreviewPendingImage = useCallback((index: number) => {
    const items = pendingImagesRef.current;
    if (items.length === 0) return;
    setLightboxState({
      index,
      images: items.map((item) => ({
        id: item.localId,
        src: item.uploaded?.url ? resolveApiUrl(item.uploaded.url) : item.previewUrl,
        filename: item.filename,
        sizeBytes: item.sizeBytes,
        mimeType: item.mimeType,
      })),
    });
  }, []);

  const handlePreviewHistoryImages = useCallback(
    (attachments: ImageAttachment[], index: number) => {
      if (attachments.length === 0) return;
      setLightboxState({
        index,
        images: attachments.map((att) => ({
          id: att.id,
          src: resolveApiUrl(att.url),
          filename: att.filename,
          sizeBytes: att.size_bytes,
          mimeType: att.mime_type,
        })),
      });
    },
    []
  );

  const handlePreviewGeneratedImages = useCallback(
    (images: GeneratedImageRecord[], index: number) => {
      if (images.length === 0) return;
      setLightboxState({
        index,
        images: images.map((img) => ({
          id: img.id,
          src: resolveApiUrl(img.url),
          filename: img.caption || "VaaniFlow Visual",
          mimeType: img.mime_type,
        })),
      });
    },
    []
  );

  const {
    conversations,
    activeConversationId,
    setActiveConversationId,
    messages,
    setMessages,
    loadingHistory,
    searchQuery,
    setSearchQuery,
    searchResults,
    searchingHistory,
    searchError,
    refreshConversations,
    selectConversation,
    startNewConversation,
    renameConversationItem,
    togglePinConversation,
    removeConversation,
    clearAllConversations,
    exportConversation,
  } = useConversations();

  const handleMessageGenerateImage = useCallback(
    async (
      messageId: string,
      prompt: string,
      mode: "generate" | "regenerate" | "variations",
      count = 1
    ) => {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                isGeneratingImages: true,
                pendingImagePrompt: prompt,
                imageGenerationError: null,
              }
            : m
        )
      );
      try {
        const result = await generateAiImages({
          prompt,
          caption: prompt.slice(0, 120),
          messageId,
          conversationId: activeConversationId,
          mode,
          count,
          aspectRatio: "16:9",
        });
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== messageId) return m;
            const existing = m.generatedImages ?? [];
            const nextImages =
              mode === "regenerate"
                ? result.images
                : [...existing, ...result.images];
            return {
              ...m,
              isGeneratingImages: false,
              imageGenerationError: null,
              generatedImages: nextImages,
            };
          })
        );
      } catch (err) {
        const msg =
          (err as Error).message || "Unable to generate visual right now.";
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? {
                  ...m,
                  isGeneratingImages: false,
                  imageGenerationError: msg,
                }
              : m
          )
        );
      }
    },
    [activeConversationId, setMessages]
  );

  const {
    isSpeaking,
    playbackLevel,
    playbackBars,
    playbackProgress,
    analyserConnected,
    activeMessageId,
    playBase64,
    enqueueBase64,
    bindMessageId,
    stop: stopSpeaking,
  } = useAudioPlayer();

  const triggerInterruptedBadge = useCallback(() => {
    if (interruptTimerRef.current !== null) {
      window.clearTimeout(interruptTimerRef.current);
    }
    setWasInterrupted(true);
    interruptTimerRef.current = window.setTimeout(() => {
      setWasInterrupted(false);
      interruptTimerRef.current = null;
    }, 1500);
  }, []);

  useEffect(() => {
    return () => {
      if (interruptTimerRef.current !== null) {
        window.clearTimeout(interruptTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    const bootstrapAuth = async () => {
      // Handle Google OAuth callback hash fragment (#oauth_code=... or #auth_error=...)
      if (typeof window !== "undefined" && window.location.hash) {
        const hashParams = new URLSearchParams(window.location.hash.slice(1));
        const oauthCode = hashParams.get("oauth_code");
        const authErr = hashParams.get("auth_error");
        if (oauthCode || authErr) {
          window.history.replaceState(
            null,
            "",
            `${window.location.pathname}${window.location.search}`
          );
        }
        if (authErr) {
          if (!active) return;
          setAuthGatewayMode("signin");
          setAuthGatewayError(authErr);
          setHasEnteredApp(false);
          setAuthChecking(false);
          return;
        }
        if (oauthCode) {
          try {
            const auth = await exchangeGoogleOAuthCode(oauthCode);
            if (!active) return;
            setStoredAuthToken(auth.token);
            setGuestSessionActive(false);
            setCurrentUser(auth.user);
            setIsGuest(false);
            setGuestStatus(null);
            setAuthGatewayError(null);
            setAuthGatewayNotice(null);
            setHasEnteredApp(true);
            setBannerMessage(`Welcome to VaaniFlow, ${auth.user.name}!`);
          } catch (err) {
            if (!active) return;
            setAuthGatewayMode("signin");
            setAuthGatewayError(
              err instanceof Error ? err.message : "Google authentication failed."
            );
            setHasEnteredApp(false);
          } finally {
            if (active) setAuthChecking(false);
          }
          return;
        }
      }

      const token = getStoredAuthToken();
      if (token) {
        try {
          const user = await fetchCurrentUser();
          if (!active) return;
          setCurrentUser(user);
          setIsGuest(false);
          setHasEnteredApp(true);
        } catch {
          if (!active) return;
          setStoredAuthToken(null);
          setCurrentUser(null);
          setIsGuest(false);
          setHasEnteredApp(false);
        } finally {
          if (active) setAuthChecking(false);
        }
        return;
      }

      if (isGuestSessionActive()) {
        setIsGuest(true);
        setHasEnteredApp(true);
        void fetchGuestStatus()
          .then((status) => {
            if (active) setGuestStatus(status);
          })
          .catch(() => undefined);
      }
      if (active) setAuthChecking(false);
    };
    void bootstrapAuth();
    return () => {
      active = false;
    };
  }, []);

  const loadMemoryState = useCallback(async () => {
    try {
      const state = await fetchMemoryState();
      setMemoryEnabled(state.enabled);
      setMemoryItems(state.items);
    } catch {
      // Backend offline or initializing
    }
  }, []);

  useEffect(() => {
    if (!currentUser?.id) return;
    void refreshConversations();
    void loadMemoryState();
  }, [currentUser?.id, loadMemoryState, refreshConversations]);

  const checkConnection = useCallback(async () => {
    setConnectionState("checking");
    try {
      const h = await fetchHealth();
      setHealth(h);
      setConnectionState("connected");
      void refreshConversations();
      void loadMemoryState();
      if (!h.configured_keys.gemini && !h.configured_keys.openai_compat) {
        setBannerMessage(
          "Backend connected, but no LLM API key is configured in backend/.env yet."
        );
      } else {
        setBannerMessage((prev) =>
          prev && (prev.includes("unreachable") || prev.includes("API key"))
            ? null
            : prev
        );
      }
    } catch {
      setConnectionState("disconnected");
      setHealth(null);
      setBannerMessage(
        "Unable to reach the VaaniFlow backend on port 8000. Start FastAPI and click Reconnect."
      );
    }
  }, [loadMemoryState, refreshConversations]);

  useEffect(() => {
    void checkConnection();
    const handleOnline = () => {
      setBannerMessage("Network connection restored. Reconnecting...");
      void checkConnection();
    };
    const handleOffline = () => {
      setConnectionState("disconnected");
      setBannerMessage("You appear to be offline. Waiting for network connection...");
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [checkConnection]);

  const applyTurnResponse = useCallback(
    (res: TurnResponse, replaceIds: string[] = [], skipAudioPlayback = false) => {
      setActiveConversationId(res.conversation_id);
      if (
        res.switched_language === "en" ||
        res.switched_language === "hi" ||
        res.switched_language === "mr"
      ) {
        setPreferredLanguage(res.switched_language);
      }

      const now = new Date().toISOString();
      const additions: UIMessage[] = [];

      if (!res.needs_clarification && res.transcript.trim()) {
        additions.push({
          id: res.user_message_id || `u-${Date.now()}`,
          role: "user",
          content: res.transcript,
          language: res.detected_input_language || "auto",
          attachments: res.user_attachments ?? [],
          createdAt: now,
        });
      }

      const assistantMsgId = res.assistant_message_id || `a-${Date.now()}`;
      setLatestExpandedOverride(null);
      additions.push({
        id: assistantMsgId,
        role: "assistant",
        content: res.reply_text,
        language: res.response_language,
        knowledgeBasis: res.knowledge_basis,
        searchQuery: res.search_query,
        sources: res.sources,
        answerMode: res.answer_mode ?? null,
        researchMode: res.research_mode ?? false,
        actionCard: res.action_card ?? null,
        followUpQuestions: res.follow_up_questions ?? [],
        memorySuggestion: res.memory_suggestion ?? null,
        memoryUsed: res.memory_used ?? false,
        generatedImages: res.generated_images ?? [],
        isGeneratingImages: Boolean(res.image_generation_pending),
        pendingImagePrompt: res.pending_image_prompt ?? null,
        audioBase64: res.audio_base64,
        audioMimeType: res.audio_mime_type,
        voiceUsed: res.voice_used,
        isClarification: res.needs_clarification,
        createdAt: now,
      });

      setMessages((prev) => {
        const removeSet = new Set(replaceIds);
        const existingAssistant = prev.find(
          (m) =>
            m.id === assistantMsgId ||
            (removeSet.has(m.id) && m.role === "assistant")
        );
        const mergedAdditions = additions.map((item) => {
          if (item.role !== "assistant" || !existingAssistant) return item;
          const hasExistingImgs =
            existingAssistant.generatedImages &&
            existingAssistant.generatedImages.length > 0;
          const itemHasImgs =
            item.generatedImages && item.generatedImages.length > 0;
          return {
            ...item,
            generatedImages: itemHasImgs
              ? item.generatedImages
              : hasExistingImgs
                ? existingAssistant.generatedImages
                : [],
            isGeneratingImages:
              item.isGeneratingImages ||
              Boolean(
                existingAssistant.isGeneratingImages &&
                  !itemHasImgs &&
                  !existingAssistant.imageGenerationError
              ),
            pendingImagePrompt:
              item.pendingImagePrompt ?? existingAssistant.pendingImagePrompt ?? null,
            imageGenerationError: existingAssistant.imageGenerationError ?? null,
          };
        });
        const filtered =
          removeSet.size > 0 ? prev.filter((m) => !removeSet.has(m.id)) : prev;
        return [...filtered, ...mergedAdditions];
      });
      void refreshConversations();
      if (isGuestSessionActive()) {
        void fetchGuestStatus()
          .then((status) => setGuestStatus(status))
          .catch(() => undefined);
      }

      if (skipAudioPlayback) {
        lastAutoPlayedIdRef.current = assistantMsgId;
        bindMessageId(assistantMsgId);
      } else if (res.audio_base64 && lastAutoPlayedIdRef.current !== assistantMsgId) {
        lastAutoPlayedIdRef.current = assistantMsgId;
        void playBase64(
          res.audio_base64,
          res.audio_mime_type ?? "audio/mpeg",
          assistantMsgId
        );
      }
    },
    [bindMessageId, playBase64, refreshConversations, setActiveConversationId, setMessages]
  );

  const runStreamingTurn = useCallback(
    async (params: {
      message: string;
      detectedInputLanguage: string;
      includeAudio: boolean;
      controller: AbortController;
      existingOptimisticUserId?: string;
      answerModeOverride?: AnswerMode;
      researchModeOverride?: boolean;
      useMemoryOverride?: boolean;
      attachments?: ImageAttachment[];
    }) => {
      const submittedAtMs = performance.now();
      const reqId =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `turn-${Date.now()}`;
      const optimisticUserId =
        params.existingOptimisticUserId ?? `pending-u-${reqId}`;
      const streamingAssistantId = `stream-a-${reqId}`;
      const effectiveAnswerMode = params.answerModeOverride ?? answerMode;
      const effectiveResearchMode = params.researchModeOverride ?? researchMode;
      const effectiveUseMemory = params.useMemoryOverride ?? memoryEnabled;
      const turnAttachments = params.attachments ?? [];
      let streamedAudioStarted = false;

      if (!params.existingOptimisticUserId) {
        setMessages((prev) => [
          ...prev,
          {
            id: optimisticUserId,
            role: "user",
            content: params.message,
            language: params.detectedInputLanguage,
            attachments: turnAttachments,
            createdAt: new Date().toISOString(),
          },
        ]);
      }

      try {
        const res = await streamTextTurn({
          message: params.message,
          conversationId: activeConversationId,
          preferredLanguage,
          detectedInputLanguage: params.detectedInputLanguage,
          includeAudio: params.includeAudio,
          answerMode: effectiveAnswerMode,
          researchMode: effectiveResearchMode,
          useMemory: effectiveUseMemory,
          autoVisualMode,
          attachments: turnAttachments,
          requestId: reqId,
          submittedAtMs,
          signal: params.controller.signal,
          onStatus: (stage) => {
            setTurnStage(stage === "searching" ? "searching" : "thinking");
          },
          onDelta: (delta) => {
            if (!delta) return;
            setMessages((prev) => {
              const idx = prev.findIndex((m) => m.id === streamingAssistantId);
              if (idx === -1) {
                return [
                  ...prev,
                  {
                    id: streamingAssistantId,
                    role: "assistant",
                    content: delta,
                    language: preferredLanguage,
                    answerMode: effectiveAnswerMode,
                    researchMode: effectiveResearchMode,
                    isStreaming: true,
                    createdAt: new Date().toISOString(),
                  },
                ];
              }
              const updated = [...prev];
              updated[idx] = {
                ...updated[idx],
                content: updated[idx].content + delta,
              };
              return updated;
            });
          },
          onAudioChunk: (chunk) => {
            if (params.controller.signal.aborted) return;
            streamedAudioStarted = true;
            void enqueueBase64(
              chunk.audioBase64,
              chunk.audioMimeType,
              streamingAssistantId
            );
          },
          onTextComplete: (textReadyRes) => {
            if (params.controller.signal.aborted) return;
            setTurnStage("idle");
            setConnectionState("connected");
            applyTurnResponse(textReadyRes, [optimisticUserId, streamingAssistantId], true);
          },
          onImageComplete: ({ assistantMessageId, images }) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMessageId
                  ? {
                      ...m,
                      generatedImages: images,
                      isGeneratingImages: false,
                      imageGenerationError: null,
                    }
                  : m
              )
            );
          },
          onImageError: ({ assistantMessageId, detail, prompt }) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMessageId
                  ? {
                      ...m,
                      isGeneratingImages: false,
                      imageGenerationError: detail,
                      pendingImagePrompt: prompt ?? m.pendingImagePrompt ?? null,
                    }
                  : m
              )
            );
          },
        });
        setConnectionState("connected");
        // Final update reconciles audioBase64 onto the saved assistant card once done finishes
        applyTurnResponse(res, [res.user_message_id, res.assistant_message_id, optimisticUserId, streamingAssistantId], streamedAudioStarted);
      } catch (err) {
        if (streamedAudioStarted) {
          stopSpeaking();
        }
        setMessages((prev) =>
          prev.filter(
            (m) => m.id !== optimisticUserId && m.id !== streamingAssistantId
          )
        );
        throw err;
      }
    },
    [
      activeConversationId,
      answerMode,
      applyTurnResponse,
      enqueueBase64,
      memoryEnabled,
      preferredLanguage,
      researchMode,
      setMessages,
      stopSpeaking,
    ]
  );

  const handleToggleStep = useCallback(
    (messageId: string, stepIndex: number, explicitValue?: boolean) => {
      setCheckedStepMap((prev) => {
        const current = prev[messageId] ?? {};
        const nextVal =
          explicitValue !== undefined ? explicitValue : !current[stepIndex];
        return {
          ...prev,
          [messageId]: { ...current, [stepIndex]: nextVal },
        };
      });
    },
    []
  );

  const handleToggleMemoryEnabled = useCallback(async (enabled: boolean) => {
    try {
      const updated = await updateMemorySettings(enabled);
      setMemoryEnabled(updated.enabled);
      setMemoryItems(updated.items);
    } catch {
      setBannerMessage("Unable to update conversational memory setting right now.");
    }
  }, []);

  const handleAddMemory = useCallback(
    async (
      content: string,
      category: MemoryItem["category"] = "preference",
      fromMessageId?: string
    ) => {
      try {
        const saved = await saveMemoryItem(content, category);
        setMemoryItems((prev) => {
          if (prev.some((m) => m.id === saved.id)) return prev;
          return [saved, ...prev];
        });
        if (fromMessageId) {
          if (!memoryEnabled) {
            const updated = await updateMemorySettings(true);
            setMemoryEnabled(updated.enabled);
          }
          setMessages((prev) =>
            prev.map((m) =>
              m.id === fromMessageId ? { ...m, memorySuggestion: null } : m
            )
          );
          setBannerMessage(`Saved to approved memory: "${saved.content}"`);
        }
      } catch {
        setBannerMessage("Could not save memory item. Please try again.");
      }
    },
    [memoryEnabled, setMessages]
  );

  const handleDismissMemorySuggestion = useCallback(
    (messageId: string) => {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId ? { ...m, memorySuggestion: null } : m
        )
      );
    },
    [setMessages]
  );

  const handleDeleteMemory = useCallback(async (id: string) => {
    try {
      await deleteMemoryItem(id);
      setMemoryItems((prev) => prev.filter((item) => item.id !== id));
    } catch {
      setBannerMessage("Could not delete memory item.");
    }
  }, []);

  const handleClearAllMemories = useCallback(async () => {
    try {
      await clearAllMemories();
      setMemoryItems([]);
    } catch {
      setBannerMessage("Could not clear memories.");
    }
  }, []);

  const latestAssistantMessage = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === "assistant") {
        return messages[i];
      }
    }
    return null;
  }, [messages]);

  const applyWorkspaceCommands = useCallback(
    (
      commands: WorkspaceCommand[]
    ): {
      nextAnswerMode?: AnswerMode;
      nextResearchMode?: boolean;
      nextUseMemory?: boolean;
    } => {
      const overrides: {
        nextAnswerMode?: AnswerMode;
        nextResearchMode?: boolean;
        nextUseMemory?: boolean;
      } = {};
      for (const cmd of commands) {
        switch (cmd.type) {
          case "open_history":
            setDesktopHistoryCollapsed(false);
            if (window.innerWidth < 1024) {
              setMobileIntelOpen(false);
              setMobileHistoryOpen(true);
            }
            break;
          case "close_history":
            setMobileHistoryOpen(false);
            setDesktopHistoryCollapsed(true);
            break;
          case "open_intelligence":
            setDesktopIntelCollapsed(false);
            if (window.innerWidth < 1280) {
              setMobileHistoryOpen(false);
              setMobileIntelOpen(true);
            }
            break;
          case "close_intelligence":
            setMobileIntelOpen(false);
            setDesktopIntelCollapsed(true);
            break;
          case "open_memory":
            setMemoryModalOpen(true);
            break;
          case "set_memory_enabled":
            overrides.nextUseMemory = cmd.enabled;
            void handleToggleMemoryEnabled(cmd.enabled);
            break;
          case "clear_memory":
            void handleClearAllMemories();
            break;
          case "stop_speaking":
            stopSpeaking();
            triggerInterruptedBadge();
            break;
          case "replay_audio":
            if (latestAssistantMessage?.audioBase64) {
              void playBase64(
                latestAssistantMessage.audioBase64,
                latestAssistantMessage.audioMimeType ?? "audio/mpeg",
                latestAssistantMessage.id
              );
            }
            break;
          case "copy_answer":
            if (latestAssistantMessage?.content) {
              void navigator.clipboard
                ?.writeText(latestAssistantMessage.content)
                .catch(() => {});
            }
            break;
          case "expand_answer":
            setLatestExpandedOverride(cmd.expanded);
            break;
          case "toggle_step":
            if (latestAssistantMessage) {
              handleToggleStep(latestAssistantMessage.id, cmd.stepIndex, cmd.checked);
            }
            break;
          case "set_research_mode":
            setResearchMode(cmd.enabled);
            overrides.nextResearchMode = cmd.enabled;
            break;
          case "set_answer_mode":
            setAnswerMode(cmd.mode);
            overrides.nextAnswerMode = cmd.mode;
            break;
          case "set_language":
            setPreferredLanguage(cmd.language);
            break;
          case "new_conversation":
            stopSpeaking();
            startNewConversation();
            setCheckedStepMap({});
            setLatestExpandedOverride(null);
            break;
        }
      }
      return overrides;
    },
    [
      handleClearAllMemories,
      handleToggleMemoryEnabled,
      handleToggleStep,
      latestAssistantMessage,
      playBase64,
      startNewConversation,
      stopSpeaking,
      triggerInterruptedBadge,
    ]
  );

  const submitTranscriptTurn = useCallback(
    async (params: {
      transcript: string;
      detectedLanguage: string;
      requestId?: string;
    }) => {
      const cleanTranscript = params.transcript.trim();
      if (!cleanTranscript) return;

      const parsedVoice = parseVoiceWorkspaceInput(cleanTranscript);
      const modeOverrides = applyWorkspaceCommands(parsedVoice.commands);
      if (parsedVoice.handledDirectly) {
        lastAudioBlobRef.current = null;
        setBannerMessage(
          parsedVoice.statusFeedback || `Executed: ${cleanTranscript}`
        );
        return;
      }

      if (inFlightRef.current) return;
      inFlightRef.current = true;
      lastFailedTextRef.current = cleanTranscript;
      setWasInterrupted(false);
      setHasTurnError(false);
      setCanRetryTurn(false);
      setBannerMessage(null);

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const reqId =
        params.requestId ??
        (typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `voice-${Date.now()}`);

      setLiveTranscript(cleanTranscript);
      setTurnStage("thinking");
      const optimisticUserId = `pending-${reqId}`;
      const readyAttachments = pendingImagesRef.current
        .filter((item) => item.status === "uploaded" && item.uploaded)
        .map((item) => item.uploaded!);

      setMessages((prev) => [
        ...prev,
        {
          id: optimisticUserId,
          role: "user",
          content: cleanTranscript,
          language: params.detectedLanguage || "auto",
          attachments: readyAttachments,
          createdAt: new Date().toISOString(),
        },
      ]);

      try {
        await runStreamingTurn({
          message: cleanTranscript,
          detectedInputLanguage: params.detectedLanguage || "auto",
          includeAudio: speakTextReplies,
          controller,
          existingOptimisticUserId: optimisticUserId,
          answerModeOverride: modeOverrides.nextAnswerMode,
          researchModeOverride: modeOverrides.nextResearchMode,
          useMemoryOverride: modeOverrides.nextUseMemory,
          attachments: readyAttachments,
        });
        if (readyAttachments.length > 0) {
          setPendingImages((prev) => {
            prev.forEach((item) => {
              if (item.status === "uploaded" && item.previewUrl.startsWith("blob:")) {
                URL.revokeObjectURL(item.previewUrl);
              }
            });
            return prev.filter((item) => item.status !== "uploaded");
          });
        }
        lastAudioBlobRef.current = null;
        lastFailedTextRef.current = null;
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setCanRetryTurn(true);
          setHasTurnError(true);
          if ((err as Error).message.toLowerCase().includes("failed to fetch")) {
            setConnectionState("disconnected");
          }
          setBannerMessage(
            (err as Error).message ||
              "Unable to complete voice turn. Tap Retry or edit below."
          );
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        inFlightRef.current = false;
        setLiveTranscript(null);
        setTurnStage("idle");
      }
    },
    [applyWorkspaceCommands, runStreamingTurn, setMessages, speakTextReplies]
  );

  const handleRecordingComplete = useCallback(
    async (audioBlob: Blob) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      lastAudioBlobRef.current = audioBlob;
      lastFailedTextRef.current = null;
      setWasInterrupted(false);
      setHasTurnError(false);
      setCanRetryTurn(false);

      const forceSend = forceSendNextStopRef.current;
      const forceReview = forceReviewNextStopRef.current;
      forceSendNextStopRef.current = false;
      forceReviewNextStopRef.current = false;
      const shouldReview = forceReview || (!forceSend && reviewBeforeSendRef.current);

      const capturedEditedText = liveEditableRef.current.trim();
      const capturedWasManuallyEdited = hasEditedLiveRef.current;
      const capturedSpeechFallback = liveSpeechCombinedRef.current.trim();
      const capturedSpeechWords = liveWordConfRef.current;
      const capturedSpeechConf = liveConfidenceRef.current ?? 0.82;
      const capturedWave = waveSnapRef.current;
      const capturedDuration = elapsedMsRef.current;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setTurnStage("transcribing");
      setBannerMessage(null);
      setLiveTranscript(null);

      const sttRequestId =
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `stt-${Date.now()}`;

      try {
        const stt = await transcribeVoice({
          audioBlob,
          preferredLanguage,
          speechLanguage: preferredLanguage,
          requestId: sttRequestId,
          signal: controller.signal,
        });
        setConnectionState("connected");

        const sttText = (stt.transcript || "").trim();
        const fallbackUsable =
          capturedWasManuallyEdited && capturedEditedText.length >= 2
            ? capturedEditedText
            : capturedSpeechFallback.length >= 2
              ? capturedSpeechFallback
              : "";

        if ((!stt.is_clear || !sttText) && !fallbackUsable) {
          const retryable = stt.reason !== "audio_too_short";
          setCanRetryTurn(retryable);
          setHasTurnError(retryable);
          setBannerMessage(
            stt.clarification_message ||
              "Could not hear clear speech. Please tap Retry or speak again."
          );
          return;
        }

        const chosenTranscript =
          capturedWasManuallyEdited && capturedEditedText
            ? capturedEditedText
            : sttText || fallbackUsable;
        const originalText = sttText || fallbackUsable;
        const wordList: WordConfidence[] =
          stt.word_confidences && stt.word_confidences.length > 0
            ? stt.word_confidences
            : capturedSpeechWords.length > 0
              ? capturedSpeechWords
              : chosenTranscript.split(/\s+/).map((w) => ({
                  word: w,
                  confidence: stt.confidence || capturedSpeechConf,
                }));

        const parsedVoice = parseVoiceWorkspaceInput(chosenTranscript);

        // If Review-Before-Send is active (and user did not click Send Now),
        // open editable review so misheard words and language can be corrected before sending!
        if (shouldReview && !parsedVoice.handledDirectly) {
          inFlightRef.current = false;
          setTurnStage("idle");
          setStudioDraft({
            transcript: chosenTranscript,
            originalTranscript: originalText,
            detectedLanguage: stt.detected_language || preferredLanguage || "auto",
            confidence:
              typeof stt.confidence === "number" && stt.confidence > 0
                ? stt.confidence
                : capturedSpeechConf,
            wordConfidences: wordList,
            provider: stt.provider || "whisper",
            waveformSnapshot: capturedWave,
            durationMs: capturedDuration,
          });
          setHasEditedLiveText(false);
          setLiveEditableText("");
          hasEditedLiveRef.current = false;
          liveEditableRef.current = "";
          return;
        }

        // Release guard so submitTranscriptTurn acquires cleanly
        inFlightRef.current = false;
        setHasEditedLiveText(false);
        setLiveEditableText("");
        hasEditedLiveRef.current = false;
        liveEditableRef.current = "";

        await submitTranscriptTurn({
          transcript: chosenTranscript,
          detectedLanguage: stt.detected_language || "auto",
          requestId: sttRequestId,
        });
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          const salvage =
            capturedWasManuallyEdited && capturedEditedText
              ? capturedEditedText
              : capturedSpeechFallback;
          if (salvage.length >= 2) {
            setStudioDraft({
              transcript: salvage,
              originalTranscript: salvage,
              detectedLanguage: preferredLanguage || "auto",
              confidence: capturedSpeechConf,
              wordConfidences: capturedSpeechWords,
              provider: "live browser speech (review recommended)",
              waveformSnapshot: capturedWave,
              durationMs: capturedDuration,
            });
            setBannerMessage(
              "Whisper refinement failed — review your live transcript below and click Send."
            );
          } else {
            setCanRetryTurn(true);
            setHasTurnError(true);
            if ((err as Error).message.toLowerCase().includes("failed to fetch")) {
              setConnectionState("disconnected");
            }
            setBannerMessage(
              (err as Error).message ||
                "Network or speech error occurred. Tap Retry or type below."
            );
          }
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        inFlightRef.current = false;
        setTurnStage("idle");
      }
    },
    [preferredLanguage, submitTranscriptTurn]
  );

  const {
    isRecording,
    isMuted,
    audioLevel,
    waveformBars,
    waveformSnapshotRef,
    elapsedMs,
    elapsedRef,
    liveFinalText,
    liveInterimText,
    liveWordConfidences,
    liveConfidence,
    liveSpeechSupported,
    micStatus,
    startRecording,
    stopRecording,
    cancelRecording,
    toggleMute,
    resetLiveTranscript,
  } = useVoiceRecorder({
    autoStopOnSilence,
    pauseAutoStop: hasEditedLiveText,
    preferredLanguage,
    onRecordingComplete: handleRecordingComplete,
    onError: setBannerMessage,
  });

  useEffect(() => {
    liveSpeechCombinedRef.current = [liveFinalText, liveInterimText]
      .filter(Boolean)
      .join(" ")
      .trim();
    liveWordConfRef.current = liveWordConfidences;
    liveConfidenceRef.current = liveConfidence;
  }, [liveConfidence, liveFinalText, liveInterimText, liveWordConfidences]);

  useEffect(() => {
    waveSnapRef.current = waveformSnapshotRef.current;
    elapsedMsRef.current = elapsedRef.current;
  }, [waveformBars, elapsedMs, elapsedRef, waveformSnapshotRef]);

  const handleChangeLiveEditableText = useCallback((next: string) => {
    setHasEditedLiveText(true);
    setLiveEditableText(next);
    hasEditedLiveRef.current = true;
    liveEditableRef.current = next;
  }, []);

  const handleStartFreshRecording = useCallback(async () => {
    setStudioDraft(null);
    setHasEditedLiveText(false);
    setLiveEditableText("");
    hasEditedLiveRef.current = false;
    liveEditableRef.current = "";
    forceSendNextStopRef.current = false;
    forceReviewNextStopRef.current = false;
    await startRecording();
  }, [startRecording]);

  const handleSendStudioDraft = useCallback(async () => {
    if (!studioDraft || !studioDraft.transcript.trim()) return;
    const draftToSend = studioDraft;
    setStudioDraft(null);
    resetLiveTranscript();
    await submitTranscriptTurn({
      transcript: draftToSend.transcript,
      detectedLanguage: draftToSend.detectedLanguage,
    });
  }, [resetLiveTranscript, studioDraft, submitTranscriptTurn]);

  const isProcessing = turnStage !== "idle";
  const isSearchActive = turnStage === "searching";

  const voiceState: VoiceState = useMemo(() => {
    if (isRecording) return "listening";
    if (turnStage === "transcribing") return "transcribing";
    if (turnStage === "searching") return "searching";
    if (turnStage === "thinking") return "thinking";
    if (isSpeaking) return "speaking";
    if (wasInterrupted) return "interrupted";
    if (hasTurnError) return "error";
    return "idle";
  }, [hasTurnError, isRecording, isSpeaking, turnStage, wasInterrupted]);

  const handleTextSubmit = useCallback(
    async (text: string) => {
      const parsedText = parseVoiceWorkspaceInput(text);
      const modeOverrides = applyWorkspaceCommands(parsedText.commands);
      if (parsedText.handledDirectly) {
        if (parsedText.statusFeedback) {
          setBannerMessage(parsedText.statusFeedback);
        }
        return;
      }

      if (inFlightRef.current) return;
      inFlightRef.current = true;
      lastAudioBlobRef.current = null;
      lastFailedTextRef.current = text;
      setWasInterrupted(false);
      setHasTurnError(false);
      setStudioDraft(null);
      stopSpeaking();
      if (isRecording) cancelRecording();
      abortRef.current?.abort();

      const controller = new AbortController();
      abortRef.current = controller;
      setTurnStage("thinking");
      setCanRetryTurn(false);
      setBannerMessage(null);

      const readyAttachments = pendingImagesRef.current
        .filter((item) => item.status === "uploaded" && item.uploaded)
        .map((item) => item.uploaded!);

      try {
        await runStreamingTurn({
          message: text,
          detectedInputLanguage: "auto",
          includeAudio: speakTextReplies,
          controller,
          answerModeOverride: modeOverrides.nextAnswerMode,
          researchModeOverride: modeOverrides.nextResearchMode,
          useMemoryOverride: modeOverrides.nextUseMemory,
          attachments: readyAttachments,
        });
        if (readyAttachments.length > 0) {
          setPendingImages((prev) => {
            prev.forEach((item) => {
              if (item.status === "uploaded" && item.previewUrl.startsWith("blob:")) {
                URL.revokeObjectURL(item.previewUrl);
              }
            });
            return prev.filter((item) => item.status !== "uploaded");
          });
        }
        lastFailedTextRef.current = null;
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          setCanRetryTurn(true);
          setHasTurnError(true);
          if ((err as Error).message.toLowerCase().includes("failed to fetch")) {
            setConnectionState("disconnected");
          }
          setBannerMessage(
            (err as Error).message || "Unable to complete request. Tap Retry."
          );
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        inFlightRef.current = false;
        setTurnStage("idle");
      }
    },
    [
      applyWorkspaceCommands,
      cancelRecording,
      isRecording,
      runStreamingTurn,
      speakTextReplies,
      stopSpeaking,
    ]
  );

  const handleRetryTurn = useCallback(() => {
    setHasTurnError(false);
    if (canRetryTurn && lastAudioBlobRef.current && !inFlightRef.current) {
      void handleRecordingComplete(lastAudioBlobRef.current);
      return;
    }
    if (canRetryTurn && lastFailedTextRef.current && !inFlightRef.current) {
      void handleTextSubmit(lastFailedTextRef.current);
      return;
    }
    setBannerMessage(null);
    if (micStatus !== "denied" && micStatus !== "unavailable") {
      void startRecording();
    }
  }, [canRetryTurn, handleRecordingComplete, handleTextSubmit, micStatus, startRecording]);

  const handleStopSpeaking = useCallback(() => {
    stopSpeaking();
    triggerInterruptedBadge();
  }, [stopSpeaking, triggerInterruptedBadge]);

  const handleInterrupt = useCallback(async () => {
    stopSpeaking();
    abortRef.current?.abort();
    abortRef.current = null;
    inFlightRef.current = false;
    setTurnStage("idle");
    setHasTurnError(false);
    triggerInterruptedBadge();
    await handleStartFreshRecording();
  }, [handleStartFreshRecording, stopSpeaking, triggerInterruptedBadge]);

  const handlePrimaryOrbAction = useCallback(async () => {
    setBannerMessage(null);
    setHasTurnError(false);
    if (voiceState === "listening") {
      stopRecording();
      return;
    }
    if (voiceState === "speaking") {
      await handleInterrupt();
      return;
    }
    if (
      voiceState === "transcribing" ||
      voiceState === "thinking" ||
      voiceState === "searching"
    ) {
      abortRef.current?.abort();
      abortRef.current = null;
      inFlightRef.current = false;
      setTurnStage("idle");
      triggerInterruptedBadge();
      return;
    }
    setWasInterrupted(false);
    await handleStartFreshRecording();
  }, [
    handleInterrupt,
    handleStartFreshRecording,
    stopRecording,
    triggerInterruptedBadge,
    voiceState,
  ]);

  const handleResetConversation = useCallback(() => {
    stopSpeaking();
    if (isRecording) cancelRecording();
    abortRef.current?.abort();
    abortRef.current = null;
    inFlightRef.current = false;
    lastAudioBlobRef.current = null;
    lastFailedTextRef.current = null;
    lastAutoPlayedIdRef.current = null;
    setStudioDraft(null);
    setHasEditedLiveText(false);
    setLiveEditableText("");
    hasEditedLiveRef.current = false;
    liveEditableRef.current = "";
    resetLiveTranscript();
    setWasInterrupted(false);
    setHasTurnError(false);
    setCanRetryTurn(false);
    setLiveTranscript(null);
    setTurnStage("idle");
    setBannerMessage(null);
    startNewConversation();
  }, [cancelRecording, isRecording, resetLiveTranscript, startNewConversation, stopSpeaking]);

  const handleSelectConversation = async (id: string) => {
    stopSpeaking();
    setStudioDraft(null);
    setWasInterrupted(false);
    setHasTurnError(false);
    setLiveTranscript(null);
    const lang = await selectConversation(id);
    if (lang) setPreferredLanguage(lang);
  };

  const handleReplayAudio = (msg: UIMessage) => {
    if (!msg.audioBase64) return;
    if (activeMessageId === msg.id && isSpeaking) {
      handleStopSpeaking();
      return;
    }
    void playBase64(msg.audioBase64, msg.audioMimeType ?? "audio/mpeg", msg.id);
  };

  // Spacebar and Escape shortcuts when not typing in inputs
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Escape") {
        if (isSpeaking) {
          handleStopSpeaking();
        } else if (isRecording) {
          cancelRecording();
        } else if (isProcessing) {
          abortRef.current?.abort();
          abortRef.current = null;
          inFlightRef.current = false;
          setTurnStage("idle");
          triggerInterruptedBadge();
        } else if (studioDraft !== null) {
          setStudioDraft(null);
          resetLiveTranscript();
        } else if (memoryModalOpen) {
          setMemoryModalOpen(false);
        }
        return;
      }
      if (e.code === "KeyM" && isRecording) {
        const tag = (document.activeElement?.tagName || "").toUpperCase();
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        e.preventDefault();
        toggleMute();
        return;
      }
      if (e.code !== "Space") return;
      const tag = (document.activeElement?.tagName || "").toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "BUTTON" || tag === "SELECT") return;
      e.preventDefault();
      void handlePrimaryOrbAction();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    cancelRecording,
    handlePrimaryOrbAction,
    handleStopSpeaking,
    isProcessing,
    isRecording,
    isSpeaking,
    memoryModalOpen,
    resetLiveTranscript,
    studioDraft,
    toggleMute,
    triggerInterruptedBadge,
  ]);

  const activeConversationTitle = useMemo(() => {
    if (!activeConversationId) return "New Session";
    return (
      conversations.find((c) => c.id === activeConversationId)?.title ??
      "Active Session"
    );
  }, [activeConversationId, conversations]);

  const intelligenceData = useMemo(
    () => extractIntelligence(messages, preferredLanguage),
    [messages, preferredLanguage]
  );

  const handleAuthSuccess = useCallback(
    (auth: AuthResponse) => {
      setStoredAuthToken(auth.token);
      setGuestSessionActive(false);
      setCurrentUser(auth.user);
      setIsGuest(false);
      setGuestStatus(null);
      setAuthGatewayNotice(null);
      setAuthGatewayError(null);
      setHasEnteredApp(true);
      startNewConversation();
      void refreshConversations();
      void loadMemoryState();
      setBannerMessage(`Welcome to VaaniFlow, ${auth.user.name}!`);
      if (pendingCheckoutAfterAuth) {
        setPendingCheckoutAfterAuth(false);
        setPlansModalOpen(true);
      }
    },
    [loadMemoryState, pendingCheckoutAfterAuth, refreshConversations, startNewConversation]
  );

  const handleContinueAsGuest = useCallback(() => {
    setStoredAuthToken(null);
    setGuestSessionActive(true);
    setCurrentUser(null);
    setIsGuest(true);
    setAuthGatewayNotice(null);
    setPendingCheckoutAfterAuth(false);
    setHasEnteredApp(true);
    setSearchQuery("");
    startNewConversation();
    void refreshConversations();
    void fetchGuestStatus()
      .then((status) => setGuestStatus(status))
      .catch(() => undefined);
    setBannerMessage(
      "Guest Mode active — try VaaniFlow free for up to 5 turns. Sign in anytime to save history & generate visuals."
    );
  }, [refreshConversations, startNewConversation]);

  const handleOpenAuthGateway = useCallback(
    (mode: "signin" | "signup" = "signin", notice: string | null = null) => {
      setAuthGatewayMode(mode);
      setAuthGatewayNotice(notice);
      setAuthGatewayError(null);
      setHasEnteredApp(false);
    },
    []
  );

  const handleUserPlanSynced = useCallback((nextPlan: UserPlan) => {
    setCurrentUser((prev) => (prev ? { ...prev, plan: nextPlan } : null));
  }, []);

  const handleSignOut = useCallback(async () => {
    await logoutUser();
    setCurrentUser(null);
    setIsGuest(false);
    setGuestSessionActive(false);
    setGuestStatus(null);
    setPlansModalOpen(false);
    setAdminModalOpen(false);
    setMemoryEnabled(false);
    setMemoryItems([]);
    setSearchQuery("");
    startNewConversation();
    setAuthGatewayMode("signin");
    setAuthGatewayNotice("Signed out cleanly. Sign back in or continue as Guest anytime.");
    setAuthGatewayError(null);
    setHasEnteredApp(false);
  }, [setSearchQuery, startNewConversation]);

  const latestUserQuestion = useMemo(() => {
    if (isRecording || turnStage === "transcribing" || studioDraft !== null) return null;
    if (liveTranscript) return liveTranscript;
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    return lastUser?.content ?? null;
  }, [isRecording, liveTranscript, messages, studioDraft, turnStage]);

  if (authChecking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#030705] text-emerald-200 text-sm">
        Loading VaaniFlow...
      </div>
    );
  }

  const sharedPlansModal = (
    <>
      <PlansPricingModal
        open={plansModalOpen}
        currentUser={currentUser}
        onClose={() => setPlansModalOpen(false)}
        onContinueFree={handleContinueAsGuest}
        onRequireSignInForCheckout={(preferredPlan, cycle) => {
          setPendingCheckoutAfterAuth(true);
          handleOpenAuthGateway(
            "signup",
            `Create an account or sign in to continue your VaaniFlow ${preferredPlan.toUpperCase()} (${cycle}) checkout.`
          );
        }}
        onUserPlanSynced={handleUserPlanSynced}
        onOpenAdmin={() => {
          setPlansModalOpen(false);
          setAdminModalOpen(true);
        }}
      />
      <AdminDashboardModal
        open={adminModalOpen}
        currentUser={currentUser}
        onClose={() => setAdminModalOpen(false)}
      />
    </>
  );

  if (!hasEnteredApp) {
    return (
      <>
        <AuthGatewayPage
          initialMode={authGatewayMode}
          notice={authGatewayNotice}
          externalError={authGatewayError}
          onAuthSuccess={handleAuthSuccess}
          onContinueAsGuest={handleContinueAsGuest}
          onOpenPlans={() => setPlansModalOpen(true)}
        />
        {sharedPlansModal}
      </>
    );
  }

  return (
    <div
      onDragEnter={(e) => {
        if (!e.dataTransfer?.types?.includes("Files")) return;
        e.preventDefault();
        dragDepthRef.current += 1;
        setIsDragOverChat(true);
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer?.types?.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={(e) => {
        if (!e.dataTransfer?.types?.includes("Files")) return;
        e.preventDefault();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) {
          setIsDragOverChat(false);
        }
      }}
      onDrop={(e) => {
        if (!e.dataTransfer?.files?.length) {
          dragDepthRef.current = 0;
          setIsDragOverChat(false);
          return;
        }
        e.preventDefault();
        dragDepthRef.current = 0;
        setIsDragOverChat(false);
        handleSelectImages(e.dataTransfer.files);
      }}
      className="vf-space-root relative flex h-dvh w-full flex-col overflow-hidden text-slate-50"
    >
      <AmbientBackdrop
        voiceState={voiceState}
        activeLevel={isRecording ? (isMuted ? 0 : audioLevel) : isSpeaking ? playbackLevel : 0}
      />

      {isDragOverChat && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed inset-4 z-50 flex flex-col items-center justify-center rounded-3xl border-2 border-dashed border-emerald-400/60 bg-[#05120E]/82 backdrop-blur-md vf-animate-reveal"
        >
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/20 ring-1 ring-emerald-300/45 shadow-[0_0_28px_rgba(16,185,129,0.28)]">
            <ImagePlus className="h-7 w-7 text-emerald-300" />
          </div>
          <p className="mt-3 text-base font-medium text-[#F4F7F5]">
            Drop images to attach to VaaniFlow
          </p>
          <p className="mt-1 text-xs text-slate-300">
            Supports JPG, JPEG, PNG, and WEBP · Up to {MAX_IMAGE_ATTACHMENTS} images
          </p>
        </div>
      )}

      {/* Minimal Spatial Top Header (transparent, pinned non-scrolling) */}
      <header className="relative z-20 flex shrink-0 flex-wrap items-center justify-between gap-2 px-4 sm:px-6 pt-2.5 pb-1.5">
        <div className="flex items-center gap-2.5 min-w-0">
          {desktopHistoryCollapsed && (
            <button
              type="button"
              onClick={() => setDesktopHistoryCollapsed(false)}
              className={`${vfHoverClass("icon")} hidden lg:inline-flex items-center gap-1 rounded-full bg-white/[0.045] px-2.5 py-1.5 text-xs font-medium text-slate-200 ring-1 ring-white/[0.08] hover:bg-white/10 cursor-pointer backdrop-blur-md`}
              title="Show history drawer"
            >
              <PanelLeftOpen className="h-3.5 w-3.5 text-emerald-300" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setMobileHistoryOpen(true)}
            aria-label="Open conversation history"
            className={`${vfHoverClass("icon")} hidden sm:inline-flex lg:hidden items-center gap-1 rounded-full bg-white/[0.045] px-2.5 py-1.5 text-xs font-medium text-slate-200 ring-1 ring-white/[0.08] cursor-pointer`}
          >
            <History className="h-3.5 w-3.5 text-emerald-300" />
          </button>

          <VaaniLogo />

          {activeConversationId && (
            <span className="hidden md:inline-block max-w-[170px] truncate rounded-full bg-white/[0.04] px-2.5 py-0.5 text-[11px] font-normal text-slate-300/90 ring-1 ring-white/[0.07]">
              {activeConversationTitle}
            </span>
          )}
        </div>

        {/* Centered Compact Language Pill */}
        <div className="order-3 flex w-full justify-center md:order-2 md:w-auto">
          <LanguageSelector
            value={preferredLanguage}
            onChange={setPreferredLanguage}
            disabled={isProcessing}
          />
        </div>

        {/* Compact Floating Right Controls */}
        <div className="order-2 flex items-center gap-1.5 sm:gap-2 md:order-3">
          <MicPermissionBadge
            status={micStatus}
            onRequestAccess={() => void startRecording()}
          />
          <ConnectionStatus
            state={connectionState}
            providerLabel={health?.providers?.llm}
            onReconnect={() => void checkConnection()}
          />
          <SettingsPopover
            autoStopOnSilence={autoStopOnSilence}
            reviewBeforeSend={reviewBeforeSend}
            speakTextReplies={speakTextReplies}
            autoVisualMode={autoVisualMode}
            health={health}
            onToggleAutoStop={() => setAutoStopOnSilence((v) => !v)}
            onToggleReviewBeforeSend={() => setReviewBeforeSend((v) => !v)}
            onToggleSpeakReplies={() => setSpeakTextReplies((v) => !v)}
            onToggleAutoVisualMode={() => setAutoVisualMode((v) => !v)}
            onResetSession={handleResetConversation}
          />
          <button
            type="button"
            onClick={handleResetConversation}
            title="New conversation"
            aria-label="New conversation"
            className={`${vfHoverClass("chip")} inline-flex h-9 w-9 sm:w-auto items-center justify-center gap-2 rounded-full bg-white/[0.055] sm:px-3.5 text-[13px] font-medium text-slate-100 ring-1 ring-white/[0.1] hover:bg-white/12 cursor-pointer`}
          >
            <RotateCcw className="h-4 w-4 text-emerald-300" />
            <span className="hidden sm:inline">New</span>
          </button>
          {desktopIntelCollapsed && (
            <button
              type="button"
              onClick={() => setDesktopIntelCollapsed(false)}
              className={`${vfHoverClass("chip")} hidden xl:inline-flex h-9 items-center gap-1.5 rounded-full bg-white/[0.055] px-3 text-[13px] font-medium text-emerald-200 ring-1 ring-emerald-400/28 hover:bg-white/12 cursor-pointer`}
              title="Show AI Insights drawer"
            >
              <PanelRightOpen className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setMobileIntelOpen(true)}
            aria-label="Open AI insights"
            className={`${vfHoverClass("chip")} hidden sm:inline-flex xl:hidden h-9 items-center gap-1.5 rounded-full bg-white/[0.055] px-3 text-[13px] font-medium text-emerald-200 ring-1 ring-emerald-400/28 cursor-pointer`}
          >
            <Sparkles className="h-4 w-4" />
            <span>Insights</span>
          </button>
          <AccountMenu
            user={currentUser}
            isGuest={isGuest}
            guestStatus={guestStatus}
            onOpenAuthGateway={(m) => handleOpenAuthGateway(m ?? "signin")}
            onOpenPlans={() => setPlansModalOpen(true)}
            onOpenAdmin={() => setAdminModalOpen(true)}
            onSignOut={handleSignOut}
          />
        </div>
      </header>

      {/* Main Spatial Workspace: Left History Panel | Center Orb + Stream + Dock | Right Insights Panel */}
      <div className="relative z-10 flex min-h-0 flex-1 gap-3 lg:gap-4 px-2 sm:px-4 lg:px-5 pb-2 overflow-hidden">
        {/* Left Collapsible History Drawer */}
        <HistorySidebar
          open={mobileHistoryOpen}
          desktopCollapsed={desktopHistoryCollapsed}
          isGuest={isGuest}
          conversations={conversations}
          activeId={activeConversationId}
          activeMessages={messages}
          searchQuery={searchQuery}
          searchResults={searchResults}
          searchingHistory={searchingHistory}
          searchError={searchError}
          onSearchChange={setSearchQuery}
          onCloseMobile={() => setMobileHistoryOpen(false)}
          onToggleDesktopCollapse={() => setDesktopHistoryCollapsed(true)}
          onSelect={(id) => void handleSelectConversation(id)}
          onReset={handleResetConversation}
          onRename={renameConversationItem}
          onTogglePin={togglePinConversation}
          onExport={exportConversation}
          onDelete={removeConversation}
          onClearAll={clearAllConversations}
          onReuseQuestion={(q) => void handleTextSubmit(q)}
        />

        {/* Center Locked Hero Liquid-Glass Sculpture + Dedicated Scrollable Conversation Area + In-Flow Input Dock */}
        <div className="flex min-w-0 min-h-0 flex-1 flex-col overflow-hidden">
          <main className="flex min-h-0 flex-1 flex-col overflow-hidden px-1 sm:px-3 pt-0.5">
            {/* Fixed Non-Scrolling Hero Orb Stage */}
            <div className="shrink-0">
              <VoiceOrb
                voiceState={voiceState}
                micLevel={audioLevel}
                micBars={waveformBars}
                isMuted={isMuted}
                playbackLevel={playbackLevel}
                playbackBars={playbackBars}
                playbackProgress={playbackProgress}
                analyserConnected={analyserConnected}
                micStatus={micStatus}
                hasMessages={messages.length > 0}
                liveQueryText={latestUserQuestion}
                preferredLanguageLabel={LANG_LABEL_MAP[preferredLanguage]}
                inputModeLabel={
                  reviewBeforeSend ? "Voice · Review First" : "Voice · Auto-Send"
                }
                onPrimaryAction={() => void handlePrimaryOrbAction()}
                onStartConversation={() => {
                  setWasInterrupted(false);
                  setHasTurnError(false);
                  void handleStartFreshRecording();
                }}
                onToggleMute={toggleMute}
                onInterrupt={() => void handleInterrupt()}
                onStopSpeaking={handleStopSpeaking}
                onRetry={canRetryTurn ? handleRetryTurn : undefined}
              />
            </div>

            {/* Independent Scrollable Stream Below Locked Hero Orb */}
            <div className="min-h-0 flex-1 overflow-hidden">
              <ConversationView
                messages={messages}
                loadingHistory={loadingHistory}
                activePlayingId={isSpeaking ? activeMessageId : null}
                checkedStepMap={checkedStepMap}
                latestExpandedOverride={latestExpandedOverride}
                onToggleStep={(msgId, idx) => handleToggleStep(msgId, idx)}
                onReplayAudio={handleReplayAudio}
                onStopSpeaking={handleStopSpeaking}
                onFollowUp={(prompt) => void handleTextSubmit(prompt)}
                onPromptClick={(prompt) => void handleTextSubmit(prompt)}
                onApproveMemory={(content, msgId) =>
                  void handleAddMemory(content, "preference", msgId)
                }
                onDismissMemory={handleDismissMemorySuggestion}
                onPreviewImages={handlePreviewHistoryImages}
                onGenerateImage={(msgId, prompt, mode, count) =>
                  void handleMessageGenerateImage(msgId, prompt, mode, count)
                }
                onPreviewGeneratedImages={handlePreviewGeneratedImages}
              />
            </div>
          </main>

          {/* In-Flow Voice Input & Live Transcript Studio Dock (never obscures scrollable response content above) */}
          <footer className="shrink-0 px-1 sm:px-3 pb-1.5 pt-2">
            {(isRecording || turnStage === "transcribing" || studioDraft !== null) && (
              <LiveTranscriptStudio
                mode={
                  isRecording
                    ? "listening"
                    : turnStage === "transcribing"
                      ? "transcribing"
                      : "review"
                }
                isMuted={isMuted}
                elapsedMs={elapsedMs}
                liveFinalText={liveFinalText}
                liveInterimText={liveInterimText}
                liveWordConfidences={liveWordConfidences}
                liveConfidence={liveConfidence}
                liveSpeechSupported={liveSpeechSupported}
                preferredLanguage={preferredLanguage}
                reviewBeforeSend={reviewBeforeSend}
                draft={studioDraft}
                liveEditableText={liveEditableText}
                hasEditedLiveText={hasEditedLiveText}
                onChangeLiveEditableText={handleChangeLiveEditableText}
                onToggleReviewBeforeSend={() => setReviewBeforeSend((v) => !v)}
                onToggleMute={toggleMute}
                onStopToReview={() => {
                  forceReviewNextStopRef.current = true;
                  forceSendNextStopRef.current = false;
                  stopRecording();
                }}
                onSendImmediately={() => {
                  forceSendNextStopRef.current = true;
                  forceReviewNextStopRef.current = false;
                  stopRecording();
                }}
                onCancel={() => {
                  if (isRecording) {
                    cancelRecording();
                  } else if (turnStage === "transcribing") {
                    abortRef.current?.abort();
                    abortRef.current = null;
                    inFlightRef.current = false;
                    setTurnStage("idle");
                    triggerInterruptedBadge();
                  }
                  setStudioDraft(null);
                  setHasEditedLiveText(false);
                  setLiveEditableText("");
                  hasEditedLiveRef.current = false;
                  liveEditableRef.current = "";
                }}
                onUpdateDraftText={(next) =>
                  setStudioDraft((prev) =>
                    prev ? { ...prev, transcript: next } : null
                  )
                }
                onUpdateDraftLanguage={(lang) =>
                  setStudioDraft((prev) =>
                    prev ? { ...prev, detectedLanguage: lang } : null
                  )
                }
                onSendDraft={() => void handleSendStudioDraft()}
                onRerecord={() => void handleStartFreshRecording()}
                onDiscardDraft={() => {
                  setStudioDraft(null);
                  resetLiveTranscript();
                }}
              />
            )}
            <StatusBanner
              message={bannerMessage}
              showReconnect={connectionState === "disconnected"}
              onReconnect={() => void checkConnection()}
              retryLabel="Retry"
              onRetry={
                bannerMessage && canRetryTurn && connectionState === "connected"
                  ? handleRetryTurn
                  : undefined
              }
              onDismiss={() => {
                setBannerMessage(null);
                setCanRetryTurn(false);
              }}
            />
            <div
              {...inputCapsuleHandlers}
              className="vf-glass-capsule vf-hover-panel vf-hover-input mx-auto w-full max-w-3xl rounded-3xl transition focus-within:ring-1 focus-within:ring-emerald-400/45"
            >
              <ImageAttachmentStrip
                items={pendingImages}
                maxImages={MAX_IMAGE_ATTACHMENTS}
                disabled={isProcessing}
                onRemove={handleRemovePendingImage}
                onReplaceFile={handleReplacePendingImage}
                onAddMoreFiles={handleSelectImages}
                onPreview={handlePreviewPendingImage}
              />
              <TextFallbackBar
                disabled={isProcessing}
                voiceState={voiceState}
                micStatus={micStatus}
                isMuted={isMuted}
                speakTextReplies={speakTextReplies}
                attachmentCount={
                  pendingImages.filter((item) => item.status === "uploaded").length
                }
                hasUploadingAttachments={pendingImages.some(
                  (item) => item.status === "uploading"
                )}
                onToggleSpeakReplies={() => setSpeakTextReplies((v) => !v)}
                onToggleMute={toggleMute}
                onVoiceAction={() => void handlePrimaryOrbAction()}
                onStopSpeaking={handleStopSpeaking}
                onSelectImages={handleSelectImages}
                onSubmitText={(msg) => void handleTextSubmit(msg)}
              />
              <IntelligenceModeBar
                answerMode={answerMode}
                researchMode={researchMode}
                autoVisualMode={autoVisualMode}
                memoryEnabled={memoryEnabled}
                memoryCount={memoryItems.length}
                disabled={isProcessing}
                onChangeAnswerMode={setAnswerMode}
                onToggleResearchMode={() => setResearchMode((v) => !v)}
                onToggleAutoVisualMode={() => setAutoVisualMode((v) => !v)}
                onOpenMemoryModal={() => setMemoryModalOpen(true)}
              />
            </div>
          </footer>
        </div>

        {/* Right Translucent Intelligence Panel (Only Opens When Relevant) */}
        <IntelligencePanel
          open={mobileIntelOpen}
          desktopCollapsed={desktopIntelCollapsed}
          data={intelligenceData}
          latestMessageId={latestAssistantMessage?.id ?? null}
          checkedSteps={
            latestAssistantMessage
              ? checkedStepMap[latestAssistantMessage.id]
              : undefined
          }
          onToggleStep={(msgId, idx) => handleToggleStep(msgId, idx)}
          serverFollowUps={latestAssistantMessage?.followUpQuestions}
          isProcessing={isProcessing}
          isSearching={isSearchActive}
          onCloseMobile={() => setMobileIntelOpen(false)}
          onToggleDesktopCollapse={() => setDesktopIntelCollapsed(true)}
          onFollowUpClick={(prompt) => void handleTextSubmit(prompt)}
        />
      </div>

      <MemoryPrivacyModal
        open={memoryModalOpen}
        enabled={memoryEnabled}
        items={memoryItems}
        onClose={() => setMemoryModalOpen(false)}
        onToggleEnabled={(next) => void handleToggleMemoryEnabled(next)}
        onAddMemory={(content, category) =>
          void handleAddMemory(content, category)
        }
        onDeleteMemory={(id) => void handleDeleteMemory(id)}
        onClearAll={() => void handleClearAllMemories()}
      />

      <ImageLightboxModal
        images={lightboxState?.images ?? []}
        activeIndex={lightboxState?.index ?? -1}
        onChangeIndex={(nextIndex) =>
          setLightboxState((prev) =>
            prev ? { ...prev, index: nextIndex } : null
          )
        }
        onClose={() => setLightboxState(null)}
      />

      {sharedPlansModal}

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile panel navigation"
        className="relative z-20 flex shrink-0 items-center justify-around border-t border-white/[0.07] bg-[#060908]/95 py-1.5 text-[11px] font-medium text-slate-300 lg:hidden"
      >
        <button
          type="button"
          onClick={() => {
            setMobileIntelOpen(false);
            setMobileHistoryOpen(true);
          }}
          className={`${vfHoverClass("nav")} flex items-center gap-1.5 rounded-lg px-3 py-1 cursor-pointer ${
            mobileHistoryOpen ? "text-emerald-300" : ""
          }`}
        >
          <History className="h-3.5 w-3.5" />
          History
        </button>
        <button
          type="button"
          onClick={() => {
            setMobileHistoryOpen(false);
            setMobileIntelOpen(false);
          }}
          className={`${vfHoverClass("nav")} flex items-center gap-1.5 rounded-lg px-3 py-1 cursor-pointer ${
            !mobileHistoryOpen && !mobileIntelOpen ? "text-[#F4F7F5] font-semibold" : ""
          }`}
        >
          <Mic className="h-3.5 w-3.5 text-emerald-300" />
          Voice
        </button>
        <button
          type="button"
          onClick={() => {
            setMobileHistoryOpen(false);
            setMobileIntelOpen(true);
          }}
          className={`${vfHoverClass("nav")} flex items-center gap-1.5 rounded-lg px-3 py-1 cursor-pointer ${
            mobileIntelOpen ? "text-emerald-300" : ""
          }`}
        >
          <Sparkles className="h-3.5 w-3.5 text-[#E8DCC0]" />
          Insights
        </button>
      </nav>
    </div>
  );
}
