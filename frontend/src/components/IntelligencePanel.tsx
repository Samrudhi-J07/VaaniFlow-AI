import { useEffect, useState } from "react";
import {
  CheckSquare,
  ChevronRight,
  Compass,
  ExternalLink,
  GitCompare,
  Globe,
  HelpCircle,
  Lightbulb,
  PanelRightClose,
  Play,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import type { IntelligenceData } from "../utils/intelligenceParser";
import { createLiquidPointerHandlers, vfHoverClass } from "../utils/interactiveHover";

interface IntelligencePanelProps {
  open: boolean;
  desktopCollapsed: boolean;
  data: IntelligenceData;
  latestMessageId?: string | null;
  checkedSteps?: Record<number, boolean>;
  onToggleStep?: (messageId: string, stepIndex: number) => void;
  serverFollowUps?: string[];
  isProcessing: boolean;
  isSearching: boolean;
  onCloseMobile: () => void;
  onToggleDesktopCollapse: () => void;
  onFollowUpClick: (prompt: string) => void;
}

function getHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "source";
  }
}

const IDLE_SUGGESTIONS = [
  {
    label: "Show me examples",
    prompt: "Show me 3 real-world examples of AI transforming everyday life",
    icon: "examples" as const,
  },
  {
    label: "Explain in simple terms",
    prompt: "Explain how voice AI assistants understand multiple languages in simple terms",
    icon: "simple" as const,
  },
  {
    label: "Give me a quiz",
    prompt: "Give me a quick 3-question interactive quiz about space exploration",
    icon: "quiz" as const,
  },
];

export function IntelligencePanel({
  open,
  desktopCollapsed,
  data,
  latestMessageId,
  checkedSteps: externalCheckedSteps,
  onToggleStep,
  serverFollowUps,
  isProcessing,
  isSearching,
  onCloseMobile,
  onToggleDesktopCollapse,
  onFollowUpClick,
}: IntelligencePanelProps) {
  const [localCheckedSteps, setLocalCheckedSteps] = useState<Record<number, boolean>>({});
  const [clickedPrompt, setClickedPrompt] = useState<string | null>(null);
  const panelHandlers = createLiquidPointerHandlers<HTMLElement>();
  const checkedSteps = externalCheckedSteps ?? localCheckedSteps;

  useEffect(() => {
    setLocalCheckedSteps({});
  }, [data.query, data.checklistSteps.length]);

  const handleSuggestionTrigger = (prompt: string) => {
    setClickedPrompt(prompt);
    window.setTimeout(() => {
      setClickedPrompt((prev) => (prev === prompt ? null : prev));
    }, 650);
    onFollowUpClick(prompt);
    onCloseMobile();
  };

  const toggleStep = (idx: number) => {
    if (latestMessageId && onToggleStep) {
      onToggleStep(latestMessageId, idx);
      return;
    }
    setLocalCheckedSteps((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const followUpList =
    serverFollowUps && serverFollowUps.length > 0
      ? serverFollowUps.map((q) => ({ label: q, prompt: q }))
      : data.followUps.slice(0, 4);

  return (
    <>
      {open && (
        <div
          onClick={onCloseMobile}
          className="fixed inset-0 z-30 bg-black/65 backdrop-blur-xs xl:hidden"
        />
      )}

      <aside
        aria-label="AI Insights and Follow-up Suggestions"
        {...panelHandlers}
        className={`fixed inset-y-3 right-3 z-40 w-[308px] sm:w-[320px] flex-col overflow-hidden vf-side-panel vf-hover-panel vf-side-panel-right transition-all duration-300 xl:static xl:inset-auto xl:z-10 xl:h-full xl:w-[296px] 2xl:w-[328px] xl:shrink-0 ${
          open ? "flex" : "hidden"
        } ${desktopCollapsed ? "xl:hidden" : "xl:flex"}`}
      >
        {/* Pinned Non-Scrolling Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-white/[0.08] px-4 pt-4 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-500/14 ring-1 ring-emerald-300/35 shadow-[0_0_14px_rgba(52,211,153,0.16),inset_0_1px_0_rgba(241,245,249,0.2)]">
              <Sparkles className="h-3.5 w-3.5 text-emerald-300" />
            </span>
            <h2 className="text-sm font-medium tracking-tight text-[#F4F7F5]">
              {data.sources.length > 0 ? "Sources & Insights" : "AI Insights"}
            </h2>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleDesktopCollapse}
              className={`${vfHoverClass("icon")} hidden xl:inline-flex h-7 w-7 items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer`}
              aria-label="Collapse AI insights drawer"
              title="Collapse"
            >
              <PanelRightClose className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onCloseMobile}
              className={`${vfHoverClass("icon")} inline-flex h-7 w-7 items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-white xl:hidden cursor-pointer`}
              aria-label="Close intelligence panel"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Independently Scrollable Body */}
        <div className="vf-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-4 pt-3.5 pb-5 space-y-4">
          {isProcessing && isSearching && (
            <div className="vf-insight-hero-card rounded-2xl p-3.5 text-[13px] text-emerald-100">
              <div className="flex items-center gap-2.5 font-medium">
                <Globe className="h-4 w-4 animate-spin text-emerald-300" />
                <span>Searching verified web sources...</span>
              </div>
            </div>
          )}

          {data.mode === "empty" ? (
            <>
              {/* Premium Glass AI Insights Explore Card with Glowing Mini Waveform */}
              <div className="vf-insight-hero-card vf-hover-panel vf-tilt-card vf-stagger-item rounded-2xl">
                <div className="px-4 pt-4 pb-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 text-[13px] font-semibold tracking-tight text-[#F4F7F5]">
                      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-[#E8DCC0]/22 to-emerald-400/18 ring-1 ring-[#E8DCC0]/40 shadow-[0_0_14px_rgba(52,211,153,0.18),inset_0_1px_0_rgba(248,250,252,0.25)]">
                        <Compass className="h-3.5 w-3.5 text-[#E8DCC0]" />
                      </span>
                      <span>Ready to explore more!</span>
                    </div>
                    <div
                      className="flex h-4 items-end gap-[3px] px-1.5 py-0.5 rounded-full bg-black/25 ring-1 ring-emerald-300/20"
                      aria-hidden="true"
                    >
                      {[0.45, 0.8, 1, 0.7, 0.5].map((h, i) => (
                        <span
                          key={i}
                          style={{
                            height: `${Math.round(h * 11)}px`,
                            animationDelay: `${i * 180}ms`,
                          }}
                          className="vf-mini-wave-bar w-[2px] rounded-full bg-gradient-to-t from-emerald-400 via-[#6EE7B7] to-slate-100 shadow-[0_0_6px_rgba(52,211,153,0.55)]"
                        />
                      ))}
                    </div>
                  </div>
                  <p className="mt-2.5 text-xs leading-relaxed text-slate-300/95">
                    Ask anything — get grounded answers with verified sources and multilingual voice replies.
                  </p>
                </div>

                {/* Flowing Emerald-Champagne Silk Wave Motif inside Card */}
                <svg
                  viewBox="0 0 280 54"
                  fill="none"
                  aria-hidden="true"
                  className="block h-12 w-full opacity-90"
                  preserveAspectRatio="none"
                >
                  <defs>
                    <linearGradient id="insightWaveA" x1="0" y1="0" x2="280" y2="54" gradientUnits="userSpaceOnUse">
                      <stop stopColor="#10B981" stopOpacity="0.1" />
                      <stop offset="0.45" stopColor="#34D399" stopOpacity="0.65" />
                      <stop offset="0.8" stopColor="#E8DCC0" stopOpacity="0.45" />
                      <stop offset="1" stopColor="#10B981" stopOpacity="0.08" />
                    </linearGradient>
                    <linearGradient id="insightWaveFill" x1="0" y1="10" x2="0" y2="54" gradientUnits="userSpaceOnUse">
                      <stop stopColor="#34D399" stopOpacity="0.24" />
                      <stop offset="1" stopColor="#04120E" stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  <path
                    d="M0 32 C 52 10, 95 46, 148 26 C 198 8, 236 42, 280 18 L 280 54 L 0 54 Z"
                    fill="url(#insightWaveFill)"
                  />
                  <path
                    d="M0 32 C 52 10, 95 46, 148 26 C 198 8, 236 42, 280 18"
                    stroke="url(#insightWaveA)"
                    strokeWidth="2"
                  />
                  <path
                    d="M0 40 C 65 26, 110 12, 168 34 C 216 48, 248 20, 280 30"
                    stroke="url(#insightWaveA)"
                    strokeWidth="1.2"
                    strokeOpacity="0.6"
                  />
                </svg>
              </div>

              {/* Idle Follow-up Suggestions */}
              <section aria-label="Follow-up suggestions" className="space-y-2.5">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300/90">
                  Follow-up Suggestions
                </p>
                <div className="space-y-2">
                  {IDLE_SUGGESTIONS.map((item, idx) => {
                    const isClicked = clickedPrompt === item.prompt;
                    return (
                      <button
                        key={item.label}
                        type="button"
                        style={{ animationDelay: `${Math.min(idx * 55, 220)}ms` }}
                        onClick={() => handleSuggestionTrigger(item.prompt)}
                        className={`vf-side-card vf-stagger-item ${vfHoverClass("card")} vf-tilt-card group flex w-full items-center justify-between gap-3 rounded-2xl px-3.5 py-3 text-left cursor-pointer ${
                          isClicked ? "vf-side-card-active" : ""
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-emerald-500/14 ring-1 ring-emerald-300/35 shadow-[0_0_12px_rgba(52,211,153,0.16),inset_0_1px_0_rgba(241,245,249,0.2)] transition-transform duration-200 group-hover:scale-105">
                            {item.icon === "examples" ? (
                              <Lightbulb className="h-3.5 w-3.5 text-emerald-300" />
                            ) : item.icon === "simple" ? (
                              <Sparkles className="h-3.5 w-3.5 text-emerald-300" />
                            ) : (
                              <HelpCircle className="h-3.5 w-3.5 text-[#E8DCC0]" />
                            )}
                          </span>
                          <span className="truncate text-[13px] font-medium text-slate-200 group-hover:text-white transition-colors">
                            {item.label}
                          </span>
                        </div>
                        <ChevronRight className="h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 group-hover:translate-x-1 group-hover:text-emerald-300" />
                      </button>
                    );
                  })}
                </div>
              </section>
            </>
          ) : (
            <>
              {/* Verified Web Citations */}
              {data.sources.length > 0 && (
                <section aria-label="Verified citations" className="space-y-2.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300/95">
                    Sources Found · {data.sources.length}
                  </p>
                  <div className="space-y-2.5">
                    {data.sources.slice(0, 4).map((src, idx) => (
                      <a
                        key={`${src.url}-${idx}`}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ animationDelay: `${Math.min(idx * 50, 200)}ms` }}
                        className={`vf-side-card vf-stagger-item ${vfHoverClass("card")} vf-tilt-card group block rounded-2xl p-3.5`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="line-clamp-1 text-[13px] font-medium text-[#F4F7F5] group-hover:text-emerald-200">
                            [{idx + 1}] {src.title}
                          </span>
                          <ExternalLink className="h-3.5 w-3.5 shrink-0 text-slate-400 group-hover:text-emerald-300" />
                        </div>
                        <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-300/85">
                          {src.snippet}
                        </p>
                        <div className="mt-2 flex items-center justify-between text-[11px] text-emerald-300/85">
                          <span className="truncate">{getHostname(src.url)}</span>
                          {src.published_date && (
                            <span className="shrink-0 text-[#E8DCC0]/90">
                              {src.published_date}
                            </span>
                          )}
                        </div>
                      </a>
                    ))}
                  </div>
                </section>
              )}

              {/* Retrieved Videos (Only when real URLs returned) */}
              {data.videoSources.length > 0 && (
                <section aria-label="Retrieved videos" className="space-y-1.5">
                  <p className="text-[10px] font-medium uppercase tracking-wider text-emerald-300/90">
                    Videos
                  </p>
                  <div className="space-y-1.5">
                    {data.videoSources.map((vid, idx) => (
                      <a
                        key={`${vid.url}-${idx}`}
                        href={vid.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`vf-side-card ${vfHoverClass("card")} vf-tilt-card flex items-center justify-between gap-2 rounded-xl p-2`}
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs text-[#F4F7F5]">{vid.title}</p>
                          <p className="text-[10px] text-slate-400">{getHostname(vid.url)}</p>
                        </div>
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-400 text-[#06120E]">
                          <Play className="h-2.5 w-2.5 fill-current ml-0.5" />
                        </span>
                      </a>
                    ))}
                  </div>
                </section>
              )}

              {/* Comparison Breakdown */}
              {data.comparisonItems.length > 0 && (
                <section aria-label="Comparison points" className="space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#E8DCC0]">
                    <GitCompare className="h-3.5 w-3.5 text-emerald-300" />
                    <span>Comparison</span>
                  </div>
                  <div className="space-y-2">
                    {data.comparisonItems.slice(0, 4).map((item, idx) => (
                      <div key={idx} className="vf-side-card rounded-2xl p-3">
                        <p className="text-xs font-semibold text-emerald-200">{item.label}</p>
                        <p className="mt-1 text-xs leading-relaxed text-slate-200">{item.detail}</p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Interactive Action Plan / Checklist */}
              {data.checklistSteps.length > 0 && (
                <section aria-label="Action checklist" className="space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-emerald-300/95">
                    <CheckSquare className="h-3.5 w-3.5" />
                    <span>Action Steps</span>
                  </div>
                  <div className="space-y-1.5">
                    {data.checklistSteps.map((step, idx) => {
                      const done = Boolean(checkedSteps[idx]);
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => toggleStep(idx)}
                          className={`vf-side-card ${vfHoverClass("card")} vf-tilt-card flex w-full items-start gap-2.5 rounded-xl p-2.5 text-left text-xs leading-relaxed cursor-pointer ${
                            done ? "opacity-55 line-through" : ""
                          }`}
                        >
                          {done ? (
                            <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
                          ) : (
                            <Square className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                          )}
                          <span className="text-slate-100">{step}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Key Insights */}
              {data.insights.length > 0 && (
                <section aria-label="Key insights" className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[#E8DCC0]">
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500/15 ring-1 ring-emerald-300/35">
                        <Lightbulb className="h-3 w-3 text-emerald-300" />
                      </span>
                      <span>Key Insights</span>
                    </div>
                    <div className="flex h-3.5 items-end gap-[2.5px]" aria-hidden="true">
                      {[0.45, 0.85, 0.65, 1].map((h, i) => (
                        <span
                          key={i}
                          style={{
                            height: `${Math.round(h * 10)}px`,
                            animationDelay: `${i * 210}ms`,
                          }}
                          className="vf-mini-wave-bar w-[2px] rounded-full bg-gradient-to-t from-emerald-400 to-slate-100"
                        />
                      ))}
                    </div>
                  </div>
                  <div className="vf-insight-hero-card vf-hover-panel rounded-2xl p-3 space-y-2">
                    {data.insights.slice(0, 3).map((insight, idx) => (
                      <div
                        key={idx}
                        style={{ animationDelay: `${Math.min(idx * 50, 180)}ms` }}
                        className="vf-stagger-item rounded-xl bg-white/[0.04] px-3 py-2 text-xs sm:text-[13px] leading-relaxed text-slate-100 ring-1 ring-white/[0.07]"
                      >
                        {insight}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* History-Anchored Follow-up Suggestions */}
              {followUpList.length > 0 && (
                <section aria-label="Follow-up suggestions" className="space-y-2.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300/90">
                    Follow-up Suggestions
                  </p>
                  <div className="space-y-2">
                    {followUpList.map((item, idx) => {
                      const isClicked = clickedPrompt === item.prompt;
                      return (
                        <button
                          key={item.label}
                          type="button"
                          style={{ animationDelay: `${Math.min(idx * 50, 220)}ms` }}
                          onClick={() => handleSuggestionTrigger(item.prompt)}
                          className={`vf-side-card vf-stagger-item ${vfHoverClass("card")} vf-tilt-card group flex w-full items-center justify-between gap-2.5 rounded-2xl px-3.5 py-2.5 text-left text-xs sm:text-[13px] leading-snug text-slate-100 hover:text-white cursor-pointer ${
                            isClicked ? "vf-side-card-active" : ""
                          }`}
                        >
                          <span className="line-clamp-2">{item.label}</span>
                          <ChevronRight className="h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 group-hover:translate-x-1 group-hover:text-emerald-300" />
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </aside>
    </>
  );
}
