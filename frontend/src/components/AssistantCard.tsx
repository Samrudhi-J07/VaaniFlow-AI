import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  Brain,
  Calendar,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Copy,
  CopyPlus,
  Download,
  ExternalLink,
  GitCompare,
  Globe,
  Image as ImageIcon,
  ListChecks,
  Loader2,
  Maximize2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Square,
  Volume2,
  Wand2,
} from "lucide-react";
import { resolveApiUrl } from "../services/api";
import type { AnswerMode, GeneratedImageRecord, UIMessage } from "../types/chat";
import { analyzeMessageContent } from "../utils/intelligenceParser";
import { vfHoverClass } from "../utils/interactiveHover";

interface AssistantCardProps {
  message: UIMessage;
  userQuestion?: string;
  isLatest?: boolean;
  isPlaying: boolean;
  checkedSteps?: Record<number, boolean>;
  forceExpanded?: boolean | null;
  onToggleStep?: (messageId: string, stepIndex: number) => void;
  onReplayAudio: (msg: UIMessage) => void;
  onStopSpeaking?: () => void;
  onFollowUp?: (prompt: string) => void;
  onApproveMemory?: (content: string, messageId: string) => void;
  onDismissMemory?: (messageId: string) => void;
  onGenerateImage?: (
    messageId: string,
    prompt: string,
    mode: "generate" | "regenerate" | "variations",
    count?: number
  ) => void;
  onPreviewGeneratedImages?: (
    images: GeneratedImageRecord[],
    startIndex: number
  ) => void;
}

const ANSWER_MODE_BADGE: Record<AnswerMode, string> = {
  quick: "Quick",
  detailed: "Detailed",
  beginner: "Beginner",
  step_by_step: "Step-by-Step",
};

function formatLanguageLabel(code: string): string {
  const map: Record<string, string> = {
    en: "English",
    hi: "हिन्दी",
    mr: "मराठी",
    auto: "Auto",
  };
  return map[code.toLowerCase()] ?? code.toUpperCase();
}

function formatDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function AssistantCard({
  message,
  userQuestion = "",
  isLatest = false,
  isPlaying,
  checkedSteps = {},
  forceExpanded = null,
  onToggleStep,
  onReplayAudio,
  onStopSpeaking,
  onFollowUp,
  onApproveMemory,
  onDismissMemory,
  onGenerateImage,
  onPreviewGeneratedImages,
}: AssistantCardProps) {
  const isLongAnswer =
    message.content.length > 520 || message.content.split(/\n+/).length > 7;

  const [isExpanded, setIsExpanded] = useState<boolean>(isLatest || !isLongAnswer);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (isLatest && forceExpanded !== null) {
      setIsExpanded(forceExpanded);
    }
  }, [forceExpanded, isLatest]);

  const fallbackIntel = useMemo(
    () =>
      analyzeMessageContent(
        message.content,
        userQuestion,
        message.sources ?? [],
        message.language
      ),
    [message.content, userQuestion, message.sources, message.language]
  );

  const serverCard = message.actionCard;
  const cardType = serverCard?.card_type ?? fallbackIntel.mode;
  const comparisonEntries =
    serverCard && serverCard.comparisons.length > 0
      ? serverCard.comparisons
      : fallbackIntel.comparisonItems;
  const checklistItems =
    serverCard && (cardType === "plan" || cardType === "checklist")
      ? serverCard.items
      : fallbackIntel.checklistSteps;
  const summaryPoints =
    serverCard && (cardType === "summary" || cardType === "explanation")
      ? serverCard.items
      : [];

  const followUpPrompts = useMemo(() => {
    if (message.followUpQuestions && message.followUpQuestions.length > 0) {
      return message.followUpQuestions.map((q) => ({ label: q, prompt: q }));
    }
    return fallbackIntel.followUps.slice(0, 4);
  }, [fallbackIntel.followUps, message.followUpQuestions]);

  const showCollapsedPreview = isLongAnswer && !isExpanded && !message.isStreaming;
  const displayedText = showCollapsedPreview
    ? `${message.content.slice(0, 420).trimEnd()}…`
    : message.content;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  return (
    <article
      className={`vf-glass-tile vf-hover-panel vf-animate-reveal w-full max-w-3xl p-5 sm:p-6 text-[#F4F7F5] transition-all ${
        isLatest
          ? "ring-1 ring-emerald-400/28 shadow-[0_24px_60px_rgba(0,0,0,0.7),0_0_36px_rgba(16,185,129,0.11)]"
          : "opacity-92 hover:opacity-100"
      }`}
    >
      {/* Card Header + Quick Controls */}
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
        <span className="text-[13px] font-semibold tracking-wide text-emerald-200">
          VaaniFlow
        </span>
        <span className="rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[11px] text-slate-200">
          {formatLanguageLabel(message.language)}
        </span>

        {message.answerMode && (
          <span className="rounded-full bg-white/[0.05] px-2.5 py-0.5 text-[11px] text-[#E8DCC0] ring-1 ring-white/[0.08]">
            {ANSWER_MODE_BADGE[message.answerMode]}
          </span>
        )}

        {message.knowledgeBasis === "web_search" && (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/18 px-2.5 py-0.5 text-[11px] font-medium text-emerald-200">
            <Globe className="h-3.5 w-3.5" />
            {message.researchMode ? "Research Grounded" : "Web Grounded"}
          </span>
        )}

        {message.knowledgeBasis === "model_knowledge" && (
          <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.06] px-2.5 py-0.5 text-[11px] font-medium text-[#E8DCC0]">
            <Sparkles className="h-3.5 w-3.5 text-emerald-300" />
            AI Knowledge
          </span>
        )}

        {message.knowledgeBasis === "clarification" && (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-200">
            <AlertCircle className="h-3.5 w-3.5" />
            Clarification
          </span>
        )}

        {message.memoryUsed && (
          <span
            className="inline-flex items-center gap-1 rounded-full bg-[#E8DCC0]/14 px-2.5 py-0.5 text-[11px] font-medium text-[#E8DCC0]"
            title="Personalized with user-approved conversational memory"
          >
            <Brain className="h-3.5 w-3.5" />
            Memory
          </span>
        )}

        <div className="ml-auto flex items-center gap-2">
          {isPlaying && onStopSpeaking ? (
            <button
              type="button"
              onClick={onStopSpeaking}
              className={`${vfHoverClass("primary")} inline-flex items-center gap-1.5 rounded-full bg-emerald-400 px-3.5 py-1.5 text-xs font-semibold text-[#05110E] hover:bg-emerald-300 cursor-pointer`}
              title="Stop speaking"
            >
              <Square className="h-3 w-3 fill-current" />
              Stop
            </button>
          ) : message.audioBase64 ? (
            <button
              type="button"
              onClick={() => onReplayAudio(message)}
              className={`${vfHoverClass("chip")} inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-1.5 text-xs font-medium text-slate-100 hover:bg-white/[0.15] cursor-pointer`}
              title={message.voiceUsed ? `Voice: ${message.voiceUsed}` : "Listen"}
            >
              <Volume2 className="h-3.5 w-3.5 text-emerald-300" />
              Listen
            </button>
          ) : null}

          {!message.isStreaming && message.content && (
            <button
              type="button"
              onClick={() => void handleCopy()}
              className={`${vfHoverClass("chip")} inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3.5 py-1.5 text-xs text-slate-200 hover:bg-white/[0.14] hover:text-white cursor-pointer`}
              title="Copy response"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-300" />
                  <span className="text-emerald-200">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Copy</span>
                </>
              )}
            </button>
          )}

          {!message.isStreaming &&
            !message.isClarification &&
            message.content &&
            onGenerateImage &&
            !(message.generatedImages && message.generatedImages.length > 0) &&
            !message.isGeneratingImages && (
              <button
                type="button"
                onClick={() =>
                  onGenerateImage(
                    message.id,
                    userQuestion || message.content.slice(0, 220),
                    "generate",
                    1
                  )
                }
                className={`${vfHoverClass("chip")} inline-flex items-center gap-1.5 rounded-full bg-emerald-500/14 px-3 py-1.5 text-xs font-medium text-emerald-200 ring-1 ring-emerald-400/30 hover:bg-emerald-500/22 cursor-pointer`}
                title="Generate an AI visual illustrating this answer"
              >
                <Wand2 className="h-3.5 w-3.5 text-emerald-300" />
                <span className="hidden sm:inline">Generate image</span>
              </button>
            )}

          {isLongAnswer && !message.isStreaming && (
            <button
              type="button"
              onClick={() => setIsExpanded((v) => !v)}
              className={`${vfHoverClass("chip")} inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3.5 py-1.5 text-xs text-slate-200 hover:bg-white/[0.14] hover:text-white cursor-pointer`}
              aria-expanded={isExpanded}
            >
              {isExpanded ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" />
                  <span>Collapse</span>
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" />
                  <span>Expand</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Linked User Question Context */}
      {userQuestion && (
        <div className="mb-3.5 rounded-xl bg-black/30 px-4 py-2.5 text-xs sm:text-sm text-[#E8DCC0]/95 ring-1 ring-white/[0.06]">
          <span className="mr-2 text-[11px] font-semibold uppercase tracking-wider text-emerald-300/90">
            Prompt
          </span>
          <span>{userQuestion}</span>
        </div>
      )}

      {/* Primary Answer Text (~16-17px comfortable reading size & spacing) */}
      <div className="whitespace-pre-wrap text-base sm:text-[17px] leading-[1.72] text-[#F4F7F5]/95 break-words">
        {displayedText}
        {message.isStreaming && (
          <span className="ml-1 inline-block h-4.5 w-2 animate-pulse rounded-xs bg-emerald-300 align-middle" />
        )}
      </div>

      {/* AI-Generated Visual Companion Gallery (strictly positioned below AI response text) */}
      {(message.isGeneratingImages ||
        (message.generatedImages && message.generatedImages.length > 0) ||
        message.imageGenerationError) && (
        <div className="mt-4 space-y-3 border-t border-white/[0.08] pt-3.5">
          {message.generatedImages && message.generatedImages.length > 0 && (
            <div
              className={`grid gap-3 ${
                message.generatedImages.length === 1
                  ? "grid-cols-1 max-w-xl"
                  : "grid-cols-1 sm:grid-cols-2"
              }`}
            >
              {message.generatedImages.map((img, imgIdx) => (
                <div
                  key={img.id}
                  style={{ animationDelay: `${Math.min(imgIdx * 65, 200)}ms` }}
                  className="vf-side-card vf-stagger-item vf-hover vf-hover-card vf-tilt-card group overflow-hidden rounded-2xl border border-emerald-400/25 bg-[#06130F]/80"
                >
                  <div className="relative aspect-video w-full overflow-hidden bg-black/40">
                    <button
                      type="button"
                      onClick={() =>
                        onPreviewGeneratedImages?.(message.generatedImages!, imgIdx)
                      }
                      aria-label={`Expand visual: ${img.caption || img.prompt}`}
                      className="block h-full w-full cursor-pointer focus-visible:outline-2 focus-visible:outline-emerald-300"
                    >
                      <img
                        src={resolveApiUrl(img.url)}
                        alt={img.caption || img.prompt}
                        loading="lazy"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onPreviewGeneratedImages?.(message.generatedImages!, imgIdx)
                      }
                      aria-label="Expand image preview"
                      title="Expand preview"
                      className={`${vfHoverClass("icon")} absolute top-2.5 right-2.5 flex h-8 w-8 items-center justify-center rounded-full bg-black/70 text-slate-100 ring-1 ring-white/20 backdrop-blur-md opacity-90 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 cursor-pointer`}
                    >
                      <Maximize2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 border-t border-white/[0.06]">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-emerald-100">
                        {img.caption || "AI Visual"}
                      </p>
                      <p className="truncate text-[10px] text-slate-400">
                        Generated via {img.provider}
                      </p>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <a
                        href={resolveApiUrl(img.url)}
                        download={img.stored_name || "vaaniflow-visual.png"}
                        title="Download image"
                        aria-label="Download generated image"
                        className={`${vfHoverClass("icon")} inline-flex h-7 w-7 items-center justify-center rounded-full bg-white/[0.06] text-slate-200 ring-1 ring-white/[0.1] hover:text-emerald-200 cursor-pointer`}
                      >
                        <Download className="h-3.5 w-3.5" />
                      </a>
                      {onGenerateImage && (
                        <>
                          <button
                            type="button"
                            disabled={Boolean(message.isGeneratingImages)}
                            onClick={() =>
                              onGenerateImage(message.id, img.prompt, "regenerate", 1)
                            }
                            title="Regenerate image"
                            aria-label="Regenerate image"
                            className={`${vfHoverClass("icon")} inline-flex h-7 items-center gap-1 rounded-full bg-white/[0.06] px-2.5 text-[11px] font-medium text-slate-200 ring-1 ring-white/[0.1] hover:text-emerald-200 disabled:opacity-40 cursor-pointer`}
                          >
                            <RefreshCw className="h-3 w-3" />
                            <span className="hidden md:inline">Regenerate</span>
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(message.isGeneratingImages)}
                            onClick={() =>
                              onGenerateImage(message.id, img.prompt, "variations", 2)
                            }
                            title="Generate variations"
                            aria-label="Generate image variations"
                            className={`${vfHoverClass("chip")} inline-flex h-7 items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 text-[11px] font-medium text-emerald-200 ring-1 ring-emerald-400/30 hover:bg-emerald-500/25 disabled:opacity-40 cursor-pointer`}
                          >
                            <CopyPlus className="h-3 w-3" />
                            <span>Variations</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {message.isGeneratingImages && (
            <div
              aria-live="polite"
              className="vf-insight-hero-card max-w-xl overflow-hidden rounded-2xl p-3"
            >
              <div className="relative flex aspect-video w-full flex-col items-center justify-center overflow-hidden rounded-xl bg-gradient-to-br from-emerald-500/14 via-white/[0.04] to-emerald-950/50 ring-1 ring-emerald-400/25">
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-500/20 ring-1 ring-emerald-300/40 shadow-[0_0_24px_rgba(52,211,153,0.28)]">
                  <Loader2 className="h-5 w-5 animate-spin text-emerald-300" />
                </div>
                <p className="mt-2.5 text-xs font-medium text-emerald-100">
                  Rendering AI visual...
                </p>
                {(message.pendingImagePrompt || userQuestion) && (
                  <p className="mt-1 max-w-xs truncate px-4 text-[11px] text-slate-300/85">
                    {message.pendingImagePrompt || userQuestion}
                  </p>
                )}
                <div className="mt-3 h-1 w-36 overflow-hidden rounded-full bg-white/10">
                  <div className="h-full w-2/3 animate-pulse rounded-full bg-gradient-to-r from-emerald-400 via-[#E8DCC0] to-cyan-300" />
                </div>
              </div>
            </div>
          )}

          {message.imageGenerationError && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100 ring-1 ring-amber-400/30">
              <div className="flex items-center gap-2">
                <ImageIcon className="h-4 w-4 shrink-0 text-amber-300" />
                <span>{message.imageGenerationError}</span>
              </div>
              {onGenerateImage && (
                <button
                  type="button"
                  onClick={() =>
                    onGenerateImage(
                      message.id,
                      message.pendingImagePrompt || userQuestion || message.content.slice(0, 220),
                      "generate",
                      1
                    )
                  }
                  className={`${vfHoverClass("chip")} inline-flex items-center gap-1.5 rounded-full bg-emerald-500/20 px-3 py-1 text-[11px] font-medium text-emerald-200 ring-1 ring-emerald-400/35 cursor-pointer`}
                >
                  <RotateCcw className="h-3 w-3" />
                  Retry Generate
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Optional User-Approved Memory Suggestion Banner */}
      {!message.isStreaming &&
        message.memorySuggestion &&
        onApproveMemory &&
        onDismissMemory && (
          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#E8DCC0]/10 px-3.5 py-2.5 ring-1 ring-[#E8DCC0]/25">
            <div className="flex items-center gap-2 text-xs text-[#E8DCC0]">
              <Brain className="h-4 w-4 shrink-0" />
              <span>
                Save to approved memory:{" "}
                <strong className="font-medium text-white">
                  &ldquo;{message.memorySuggestion}&rdquo;
                </strong>
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  onApproveMemory(message.memorySuggestion!, message.id)
                }
                className={`${vfHoverClass("primary")} rounded-full bg-emerald-400 px-3 py-1 text-[11px] font-semibold text-[#05110E] hover:bg-emerald-300 cursor-pointer`}
              >
                Approve &amp; Save
              </button>
              <button
                type="button"
                onClick={() => onDismissMemory(message.id)}
                className={`${vfHoverClass("chip")} rounded-full bg-white/[0.08] px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/[0.14] cursor-pointer`}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

      {/* Interactive Action Card: Comparison */}
      {!message.isStreaming &&
        cardType === "comparison" &&
        comparisonEntries.length >= 2 && (
          <div className="mt-4 border-t border-white/[0.08] pt-4">
            <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#E8DCC0]">
              <GitCompare className="h-4 w-4 text-emerald-300" />
              <span>Comparison Card</span>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {comparisonEntries.slice(0, 4).map((item, idx) => (
                <div
                  key={`${item.label}-${idx}`}
                  className="rounded-xl bg-white/[0.04] p-3.5 ring-1 ring-emerald-400/18"
                >
                  <div className="text-xs sm:text-[13px] font-semibold text-emerald-200">
                    {item.label}
                  </div>
                  <p className="mt-1 text-xs sm:text-[13px] leading-relaxed text-slate-200">
                    {item.detail}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

      {/* Interactive Action Card: Plan / Checklist */}
      {!message.isStreaming &&
        (cardType === "plan" || cardType === "checklist") &&
        checklistItems.length >= 2 && (
          <div className="mt-4 space-y-2 border-t border-white/[0.08] pt-4">
            <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-[#E8DCC0]">
              <span className="inline-flex items-center gap-2">
                <ListChecks className="h-4 w-4 text-emerald-300" />
                {cardType === "checklist" ? "Interactive Checklist" : "Action Plan"}
              </span>
              <span className="text-[11px] text-slate-400 font-normal normal-case">
                Say &ldquo;Check step 1&rdquo; or click
              </span>
            </div>
            {checklistItems.slice(0, 6).map((step, idx) => {
              const checked = !!checkedSteps[idx];
              return (
                <button
                  key={`${step.slice(0, 20)}-${idx}`}
                  type="button"
                  onClick={() => onToggleStep?.(message.id, idx)}
                  className={`${vfHoverClass("card")} flex w-full items-start gap-2.5 rounded-xl bg-white/[0.035] px-3.5 py-2.5 text-left text-sm leading-relaxed ring-1 ring-white/[0.06] hover:bg-white/[0.07] cursor-pointer`}
                >
                  {checked ? (
                    <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
                  ) : (
                    <Square className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                  )}
                  <span
                    className={
                      checked ? "line-through text-slate-400" : "text-slate-100"
                    }
                  >
                    <span className="mr-2 text-xs font-semibold text-emerald-300/90">
                      {idx + 1}.
                    </span>
                    {step}
                  </span>
                </button>
              );
            })}
          </div>
        )}

      {/* Interactive Action Card: Summary / Explanation Highlights */}
      {isLatest &&
        !message.isStreaming &&
        (cardType === "summary" || cardType === "explanation") &&
        summaryPoints.length >= 2 && (
          <div className="mt-4 space-y-2 border-t border-white/[0.08] pt-4">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-300">
              <BookOpen className="h-4 w-4" />
              <span>
                {cardType === "summary" ? "Key Summary Points" : "Concept Breakdown"}
              </span>
            </div>
            <ul className="space-y-1.5">
              {summaryPoints.slice(0, 4).map((pt, idx) => (
                <li
                  key={`${pt.slice(0, 18)}-${idx}`}
                  className="rounded-xl bg-white/[0.035] px-3.5 py-2.5 text-sm leading-relaxed text-slate-100"
                >
                  {pt}
                </li>
              ))}
            </ul>
          </div>
        )}

      {/* Readable Grounded Citations with Source Dates */}
      {message.sources && message.sources.length > 0 && (
        <div className="mt-4 border-t border-white/[0.08] pt-4">
          <div className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-emerald-300/95">
            Verified Sources
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {message.sources.slice(0, 4).map((src, idx) => (
              <a
                key={`${src.url}-${idx}`}
                href={src.url}
                target="_blank"
                rel="noopener noreferrer"
                className={`${vfHoverClass("card")} group flex flex-col gap-1.5 rounded-xl bg-emerald-500/[0.07] p-3.5 ring-1 ring-emerald-400/25 hover:bg-emerald-500/[0.14] hover:ring-emerald-300/45`}
              >
                <div className="flex items-center justify-between gap-2 text-[13px] font-medium text-[#F4F7F5] group-hover:text-emerald-200">
                  <span className="truncate">
                    [{idx + 1}] {src.title}
                  </span>
                  <ExternalLink className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-emerald-300/85">
                  <span className="truncate">{formatDomain(src.url)}</span>
                  {src.published_date && (
                    <span className="inline-flex shrink-0 items-center gap-1 text-[#E8DCC0]">
                      <Calendar className="h-3 w-3 text-emerald-300" />
                      {src.published_date}
                    </span>
                  )}
                </div>
                {src.snippet && (
                  <p className="line-clamp-2 text-xs leading-relaxed text-slate-300/90">
                    {src.snippet}
                  </p>
                )}
              </a>
            ))}
          </div>
        </div>
      )}

      {/* History-Aware Contextual Follow-up Actions (compact on mobile/tablet; shown in AI Insights on xl+) */}
      {isLatest && !message.isStreaming && onFollowUp && followUpPrompts.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/[0.08] pt-3.5 xl:hidden">
          <span className="mr-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Follow-up
          </span>
          {followUpPrompts.map((action) => (
            <button
              key={action.label}
              type="button"
              onClick={() => onFollowUp(action.prompt)}
              className={`${vfHoverClass("chip")} rounded-full bg-white/[0.06] px-3.5 py-1.5 text-xs text-slate-100 ring-1 ring-white/[0.1] hover:bg-emerald-500/18 hover:text-emerald-100 hover:ring-emerald-400/35 cursor-pointer text-left`}
            >
              {action.label}
            </button>
          ))}
        </div>
      )}
    </article>
  );
}
