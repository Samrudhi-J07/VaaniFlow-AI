import { useEffect, useMemo, useRef } from "react";
import {
  BarChart3,
  GraduationCap,
  Lightbulb,
  Loader2,
  Plane,
  Sparkles,
} from "lucide-react";
import { AssistantCard } from "./AssistantCard";
import { resolveApiUrl } from "../services/api";
import type { GeneratedImageRecord, ImageAttachment, UIMessage } from "../types/chat";
import { vfHoverClass } from "../utils/interactiveHover";

interface ConversationViewProps {
  messages: UIMessage[];
  loadingHistory?: boolean;
  activePlayingId: string | null;
  checkedStepMap: Record<string, Record<number, boolean>>;
  latestExpandedOverride?: boolean | null;
  onToggleStep: (messageId: string, stepIndex: number) => void;
  onReplayAudio: (msg: UIMessage) => void;
  onStopSpeaking: () => void;
  onFollowUp: (prompt: string) => void;
  onPromptClick: (prompt: string) => void;
  onApproveMemory: (content: string, messageId: string) => void;
  onDismissMemory: (messageId: string) => void;
  onPreviewImages?: (attachments: ImageAttachment[], startIndex: number) => void;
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

const STARTER_CHIPS: Array<{
  label: string;
  prompt: string;
  icon: "study" | "trip" | "data" | "ideas" | "marathi";
}> = [
  {
    label: "Study Plan",
    prompt: "Create a 5-step weekend study plan for Python",
    icon: "study",
  },
  {
    label: "Plan a Trip",
    prompt: "Create a 3-day travel itinerary for Pune and Lonavala",
    icon: "trip",
  },
  {
    label: "Analyze Data",
    prompt: "Compare solar vs wind energy in bullet points",
    icon: "data",
  },
  {
    label: "Get Ideas",
    prompt: "What happened in AI & tech news today?",
    icon: "ideas",
  },
  {
    label: "मराठी",
    prompt: "Explain Quantum Computing in Marathi",
    icon: "marathi",
  },
];

function renderChipIcon(kind: (typeof STARTER_CHIPS)[number]["icon"]) {
  switch (kind) {
    case "study":
      return <GraduationCap className="h-3.5 w-3.5 text-emerald-300" />;
    case "trip":
      return <Plane className="h-3.5 w-3.5 text-emerald-300" />;
    case "data":
      return <BarChart3 className="h-3.5 w-3.5 text-emerald-300" />;
    case "ideas":
      return <Lightbulb className="h-3.5 w-3.5 text-[#E8DCC0]" />;
    default:
      return <Sparkles className="h-3.5 w-3.5 text-emerald-300" />;
  }
}

export function ConversationView({
  messages,
  loadingHistory = false,
  activePlayingId,
  checkedStepMap,
  latestExpandedOverride = null,
  onToggleStep,
  onReplayAudio,
  onStopSpeaking,
  onFollowUp,
  onPromptClick,
  onApproveMemory,
  onDismissMemory,
  onPreviewImages,
  onGenerateImage,
  onPreviewGeneratedImages,
}: ConversationViewProps) {
  const streamContainerRef = useRef<HTMLDivElement | null>(null);

  const latestAssistantId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === "assistant") {
        return messages[i].id;
      }
    }
    return null;
  }, [messages]);

  // Scroll strictly the inner conversation container so the latest answer remains readable without moving the hero orb
  useEffect(() => {
    const el = streamContainerRef.current;
    if (!el || messages.length === 0) return;
    const latestCard = el.querySelector<HTMLElement>("[data-latest-card='true']");
    if (latestCard) {
      const containerRect = el.getBoundingClientRect();
      const cardRect = latestCard.getBoundingClientRect();
      const targetTop = Math.max(
        0,
        cardRect.top - containerRect.top + el.scrollTop - 8
      );
      el.scrollTo({
        top: targetTop,
        behavior: "smooth",
      });
    } else {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
  }, [messages]);

  if (loadingHistory) {
    return (
      <div className="mx-auto flex w-full max-w-xl items-center justify-center gap-2 px-4 py-8 text-xs text-slate-300">
        <Loader2 className="h-4 w-4 animate-spin text-emerald-300" />
        <span>Loading session...</span>
      </div>
    );
  }

  if (messages.length === 0) {
    return (
      <div className="vf-scroll mx-auto flex h-full w-full max-w-3xl flex-col items-center justify-start overflow-y-auto px-3 pb-3 pt-1.5">
        <div className="flex w-full flex-wrap items-center justify-center gap-2.5">
          {STARTER_CHIPS.map((chip) => (
            <button
              key={chip.label}
              type="button"
              onClick={() => onPromptClick(chip.prompt)}
              title={chip.prompt}
              className={`${vfHoverClass("chip")} vf-prompt-chip vf-tilt-card inline-flex items-center gap-2 rounded-full px-4 py-2 text-[13px] font-medium text-slate-100 hover:text-white cursor-pointer`}
            >
              {renderChipIcon(chip.icon)}
              <span>{chip.label}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={streamContainerRef}
      aria-label="Conversation stream"
      className="vf-scroll mx-auto flex h-full w-full max-w-3xl flex-col gap-3.5 overflow-y-auto px-2 sm:px-4 pt-3 pb-8"
    >
      {messages.map((msg, idx) => {
        if (msg.role === "user") {
          return (
            <div key={msg.id} className="flex justify-end vf-animate-reveal">
              <div className="max-w-[88%] sm:max-w-[78%] rounded-2xl bg-gradient-to-r from-emerald-500/16 to-[#E8DCC0]/10 px-4 sm:px-5 py-3 text-sm sm:text-[15px] leading-relaxed text-[#F4F7F5] ring-1 ring-emerald-400/25 backdrop-blur-md">
                {msg.attachments && msg.attachments.length > 0 && (
                  <div className="mb-2.5 flex flex-wrap gap-2">
                    {msg.attachments.map((att, attIdx) => (
                      <button
                        key={att.id}
                        type="button"
                        onClick={() => onPreviewImages?.(msg.attachments!, attIdx)}
                        title={`Inspect ${att.filename}`}
                        aria-label={`Inspect attached image ${att.filename}`}
                        className={`${vfHoverClass("card")} group relative h-20 w-24 sm:h-24 sm:w-28 overflow-hidden rounded-xl bg-black/35 ring-1 ring-emerald-300/35 cursor-pointer`}
                      >
                        <img
                          src={resolveApiUrl(att.url)}
                          alt={att.filename}
                          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
                        />
                        <span className="pointer-events-none absolute inset-x-0 bottom-0 truncate bg-black/65 px-1.5 py-0.5 text-[10px] text-slate-200">
                          {att.filename}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                <div>
                  <span className="mr-2 text-[11px] font-semibold uppercase text-emerald-300">
                    {msg.language}
                  </span>
                  {msg.content}
                </div>
              </div>
            </div>
          );
        }

        let pairedQuestion = "";
        for (let j = idx - 1; j >= 0; j -= 1) {
          if (messages[j].role === "user") {
            pairedQuestion = messages[j].content;
            break;
          }
        }

        const isLatest = msg.id === latestAssistantId;

        return (
          <div
            key={msg.id}
            data-latest-card={isLatest ? "true" : undefined}
            className="flex justify-start"
          >
            <AssistantCard
              message={msg}
              userQuestion={pairedQuestion}
              isLatest={isLatest}
              isPlaying={activePlayingId === msg.id}
              checkedSteps={checkedStepMap[msg.id] ?? {}}
              forceExpanded={isLatest ? latestExpandedOverride : null}
              onToggleStep={onToggleStep}
              onReplayAudio={onReplayAudio}
              onStopSpeaking={onStopSpeaking}
              onFollowUp={onFollowUp}
              onApproveMemory={onApproveMemory}
              onDismissMemory={onDismissMemory}
              onGenerateImage={onGenerateImage}
              onPreviewGeneratedImages={onPreviewGeneratedImages}
            />
          </div>
        );
      })}
    </div>
  );
}
