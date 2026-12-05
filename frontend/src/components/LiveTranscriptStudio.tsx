import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Edit3,
  Globe,
  Loader2,
  Mic,
  MicOff,
  RotateCcw,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import type {
  PreferredLanguage,
  TranscriptStudioDraft,
  WordConfidence,
} from "../types/chat";
import {
  detectLiveLanguage,
  formatLanguageDisplay,
} from "../utils/languageDetect";
import { vfHoverClass } from "../utils/interactiveHover";

interface LiveTranscriptStudioProps {
  mode: "listening" | "transcribing" | "review";
  isMuted?: boolean;
  elapsedMs: number;
  liveFinalText: string;
  liveInterimText: string;
  liveWordConfidences: WordConfidence[];
  liveConfidence: number | null;
  liveSpeechSupported: boolean;
  preferredLanguage: PreferredLanguage;
  reviewBeforeSend: boolean;
  draft: TranscriptStudioDraft | null;
  liveEditableText: string;
  hasEditedLiveText: boolean;
  onChangeLiveEditableText: (next: string) => void;
  onToggleReviewBeforeSend: () => void;
  onToggleMute?: () => void;
  onStopToReview: () => void;
  onSendImmediately: () => void;
  onCancel: () => void;
  onUpdateDraftText: (next: string) => void;
  onUpdateDraftLanguage: (lang: string) => void;
  onSendDraft: () => void;
  onRerecord: () => void;
  onDiscardDraft: () => void;
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

function getConfidenceBadge(score: number | null): {
  label: string;
  percentText: string;
  tier: "high" | "medium" | "low" | "pending";
} {
  if (score === null) {
    return { label: "Analyzing speech", percentText: "Live", tier: "pending" };
  }
  const pct = Math.round(score * 100);
  if (pct >= 82) {
    return { label: "High clarity", percentText: `${pct}%`, tier: "high" };
  }
  if (pct >= 62) {
    return { label: "Medium clarity", percentText: `${pct}%`, tier: "medium" };
  }
  return { label: "Check words", percentText: `${pct}%`, tier: "low" };
}

export function LiveTranscriptStudio({
  mode,
  isMuted = false,
  elapsedMs,
  liveFinalText,
  liveInterimText,
  liveWordConfidences,
  liveConfidence,
  liveSpeechSupported,
  preferredLanguage,
  reviewBeforeSend,
  draft,
  liveEditableText,
  hasEditedLiveText,
  onChangeLiveEditableText,
  onToggleReviewBeforeSend,
  onToggleMute,
  onStopToReview,
  onSendImmediately,
  onCancel,
  onUpdateDraftText,
  onUpdateDraftLanguage,
  onSendDraft,
  onRerecord,
  onDiscardDraft,
}: LiveTranscriptStudioProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [editingWhileRecording, setEditingWhileRecording] = useState(false);

  // Reset inline live-edit toggle cleanly whenever recording stops/restarts
  useEffect(() => {
    if (mode !== "listening") {
      setEditingWhileRecording(false);
    }
  }, [mode]);

  // Autofocus editable review box when entering review stage
  useEffect(() => {
    if (mode === "review" && textareaRef.current) {
      textareaRef.current.focus();
      const len = textareaRef.current.value.length;
      textareaRef.current.setSelectionRange(len, len);
    }
  }, [mode]);

  const combinedLiveSpeech = [liveFinalText, liveInterimText]
    .filter(Boolean)
    .join(" ")
    .trim();

  const effectiveLiveText = hasEditedLiveText
    ? liveEditableText
    : combinedLiveSpeech;

  const detectedLang = useMemo(() => {
    if (mode === "review" && draft) {
      return {
        code: draft.detectedLanguage,
        label: formatLanguageDisplay(draft.detectedLanguage),
        confidence: draft.confidence,
      };
    }
    const clientDet = detectLiveLanguage(effectiveLiveText, preferredLanguage);
    return {
      code: clientDet.code,
      label: clientDet.nativeLabel,
      confidence: clientDet.confidence,
    };
  }, [draft, effectiveLiveText, mode, preferredLanguage]);

  const activeConfidence =
    mode === "review" && draft ? draft.confidence : liveConfidence;
  const confBadge = getConfidenceBadge(activeConfidence);

  const activeWordTokens =
    mode === "review" && draft ? draft.wordConfidences : liveWordConfidences;

  const displayedDuration =
    mode === "review" && draft ? draft.durationMs : elapsedMs;

  const lowConfCount = useMemo(
    () => activeWordTokens.filter((w) => w.confidence < 0.72).length,
    [activeWordTokens]
  );

  // Clicking any word token focuses and highlights that exact word in the editable textarea
  const handleSelectWordToken = (wordText: string, occurrenceHint = 0) => {
    if (mode === "listening" && !editingWhileRecording) {
      onChangeLiveEditableText(combinedLiveSpeech);
      setEditingWhileRecording(true);
    }
    window.requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      const value = el.value;
      const cleanToken = wordText.replace(/^[.,!?;:"'()]+|[.,!?;:"'()]+$/g, "");
      if (!cleanToken) return;

      let searchFrom = 0;
      let foundIdx = -1;
      for (let i = 0; i <= occurrenceHint; i += 1) {
        const nextIdx = value.toLowerCase().indexOf(cleanToken.toLowerCase(), searchFrom);
        if (nextIdx === -1) break;
        foundIdx = nextIdx;
        searchFrom = nextIdx + cleanToken.length;
      }
      if (foundIdx === -1) {
        foundIdx = value.toLowerCase().indexOf(cleanToken.toLowerCase());
      }
      if (foundIdx !== -1) {
        el.setSelectionRange(foundIdx, foundIdx + cleanToken.length);
      }
    });
  };

  return (
    <section
      aria-label="Live Voice Transcript Studio"
      className="vf-glass-capsule vf-hover-panel vf-hover-input vf-animate-reveal mx-auto mb-2 w-full max-w-3xl rounded-2xl border border-emerald-400/25 px-4 py-3 shadow-[0_22px_56px_rgba(0,0,0,0.72),0_0_32px_rgba(16,185,129,0.12)]"
    >
      {/* Top Studio Header Bar: Status · Timer · Language Detection · Confidence · Review Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/[0.07]">
        <div className="flex flex-wrap items-center gap-2">
          {mode === "listening" && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider ring-1 ${
                isMuted
                  ? "bg-amber-500/20 text-amber-200 ring-amber-400/40"
                  : "bg-emerald-500/20 text-emerald-200 ring-emerald-400/35"
              }`}
            >
              {isMuted ? (
                <MicOff className="h-3 w-3 text-amber-300" />
              ) : (
                <span className="h-2 w-2 rounded-full bg-emerald-300 animate-ping" />
              )}
              {isMuted ? "Muted" : "Live Transcript"}
            </span>
          )}
          {mode === "transcribing" && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/18 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-emerald-200 ring-1 ring-emerald-400/30">
              <Loader2 className="h-3 w-3 animate-spin text-emerald-300" />
              Understanding
            </span>
          )}
          {mode === "review" && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E8DCC0]/15 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#E8DCC0] ring-1 ring-[#E8DCC0]/30">
              <Edit3 className="h-3 w-3" />
              Edit Before Send
            </span>
          )}

          <span className="font-mono text-xs font-medium text-slate-300 tabular-nums">
            {formatDuration(displayedDuration)}
          </span>

          {/* Language Detection Pill (clickable selector in Review mode) */}
          {mode === "review" && draft ? (
            <label className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 py-1 text-[11px] text-slate-200 ring-1 ring-white/[0.1] cursor-pointer hover:ring-emerald-400/35 transition">
              <Globe className="h-3 w-3 text-emerald-300" />
              <select
                aria-label="Override detected transcript language"
                value={draft.detectedLanguage}
                onChange={(e) => onUpdateDraftLanguage(e.target.value)}
                className="bg-transparent text-[11px] font-medium text-[#F4F7F5] focus:outline-none cursor-pointer"
              >
                <option value="en" className="bg-[#091512]">
                  English
                </option>
                <option value="hi" className="bg-[#091512]">
                  हिन्दी (Hindi)
                </option>
                <option value="mr" className="bg-[#091512]">
                  मराठी (Marathi)
                </option>
                <option value="mixed" className="bg-[#091512]">
                  Mixed (Multilingual)
                </option>
                <option value="auto" className="bg-[#091512]">
                  Auto Detect
                </option>
              </select>
            </label>
          ) : (
            <span
              className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-slate-200 ring-1 ring-white/[0.09]"
              title="Real-time detected spoken language"
            >
              <Globe className="h-3 w-3 text-emerald-300" />
              <span>{detectedLang.label}</span>
            </span>
          )}

          {/* Acoustic & Word Confidence Indicator */}
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 ${
              confBadge.tier === "high"
                ? "bg-emerald-500/15 text-emerald-200 ring-emerald-400/30"
                : confBadge.tier === "medium"
                  ? "bg-[#E8DCC0]/14 text-[#E8DCC0] ring-[#E8DCC0]/30"
                  : confBadge.tier === "low"
                    ? "bg-amber-500/18 text-amber-200 ring-amber-400/40"
                    : "bg-white/[0.05] text-slate-300 ring-white/[0.08]"
            }`}
            title="Speech recognition confidence score"
          >
            {confBadge.tier === "high" && (
              <CheckCircle2 className="h-3 w-3 text-emerald-300" />
            )}
            {confBadge.tier === "low" && (
              <AlertTriangle className="h-3 w-3 text-amber-300" />
            )}
            {confBadge.tier === "medium" && (
              <Sparkles className="h-3 w-3 text-[#E8DCC0]" />
            )}
            <span>
              {confBadge.percentText} · {confBadge.label}
            </span>
          </span>
        </div>

        {/* Controls: Mute (when listening) + Review Toggle */}
        <div className="flex items-center gap-1.5">
          {mode === "listening" && onToggleMute && (
            <button
              type="button"
              onClick={onToggleMute}
              aria-pressed={isMuted}
              title={isMuted ? "Unmute mic (M)" : "Mute mic without releasing stream (M)"}
              className={`${vfHoverClass("chip")} inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 cursor-pointer ${
                isMuted
                  ? "bg-amber-400/20 text-amber-100 ring-amber-400/45"
                  : "bg-white/[0.06] text-slate-200 ring-white/[0.1] hover:text-white"
              }`}
            >
              {isMuted ? (
                <MicOff className="h-3 w-3 text-amber-300" />
              ) : (
                <Mic className="h-3 w-3 text-emerald-300" />
              )}
              <span>{isMuted ? "Unmute" : "Mute"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onToggleReviewBeforeSend}
            aria-pressed={reviewBeforeSend}
            title="When ON, stops to let you edit misheard words before sending to AI"
            className={`${vfHoverClass("chip")} inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
              reviewBeforeSend
                ? "bg-emerald-500/18 text-emerald-200 ring-1 ring-emerald-400/35"
                : "bg-white/[0.05] text-slate-300 ring-1 ring-white/[0.08] hover:text-white"
            }`}
          >
            <Edit3 className="h-3 w-3" />
            <span>{reviewBeforeSend ? "Review: On" : "Auto-Send: On"}</span>
          </button>
        </div>
      </div>

      {/* Streaming Words Display OR Editable Transcript Textarea (compact surface above composer) */}
      <div className="mt-2.5">
      {mode === "review" && draft ? (
        <div className="space-y-2">
          <div className="relative">
            <textarea
              ref={textareaRef}
              value={draft.transcript}
              onChange={(e) => onUpdateDraftText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  if (draft.transcript.trim()) onSendDraft();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  onDiscardDraft();
                }
              }}
              rows={2}
              placeholder="Correct any misheard words before sending..."
              aria-label="Editable voice transcript"
              className="vf-scroll w-full resize-none rounded-xl bg-black/35 px-3.5 py-2.5 text-sm sm:text-[15px] leading-relaxed text-[#F4F7F5] placeholder:text-slate-500 ring-1 ring-white/[0.12] focus:outline-none focus:ring-emerald-400/50"
            />
            {draft.transcript !== draft.originalTranscript && (
              <button
                type="button"
                onClick={() => onUpdateDraftText(draft.originalTranscript)}
                title="Revert to original recognized transcript"
                className={`${vfHoverClass("icon")} absolute right-2.5 bottom-2.5 inline-flex items-center gap-1 rounded-full bg-white/[0.08] px-2.5 py-0.5 text-[11px] text-slate-300 hover:bg-white/[0.15] hover:text-white cursor-pointer`}
              >
                <RotateCcw className="h-3 w-3" />
                Reset
              </button>
            )}
          </div>

          {/* Per-Word Confidence Chips — click any flagged/misheard word to fix it immediately */}
          {activeWordTokens.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <span className="mr-1 text-[11px] font-medium text-slate-400">
                {lowConfCount > 0
                  ? `${lowConfCount} uncertain word${lowConfCount > 1 ? "s" : ""} (tap to fix):`
                  : "Word confidence (tap word to edit):"}
              </span>
              {activeWordTokens.map((tok, idx) => {
                const pct = Math.round(tok.confidence * 100);
                const isLow = tok.confidence < 0.65;
                const isMed = tok.confidence >= 0.65 && tok.confidence < 0.82;
                return (
                  <button
                    key={`${tok.word}-${idx}`}
                    type="button"
                    onClick={() => handleSelectWordToken(tok.word, idx)}
                    title={`Word confidence: ${pct}% — click to edit`}
                    className={`${vfHoverClass("chip")} inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-xs cursor-pointer ${
                      isLow
                        ? "bg-amber-500/20 text-amber-100 ring-1 ring-amber-400/50 underline decoration-amber-300/80 decoration-dashed underline-offset-2 hover:bg-amber-500/30"
                        : isMed
                          ? "bg-[#E8DCC0]/12 text-[#E8DCC0] ring-1 ring-[#E8DCC0]/30 hover:bg-[#E8DCC0]/20"
                          : "bg-white/[0.05] text-slate-200 ring-1 ring-white/[0.08] hover:bg-emerald-500/18 hover:text-emerald-100"
                    }`}
                  >
                    <span>{tok.word}</span>
                    <span className="text-[10px] opacity-75">{pct}%</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : editingWhileRecording ? (
        <textarea
          ref={textareaRef}
          value={liveEditableText}
          onChange={(e) => onChangeLiveEditableText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              onSendImmediately();
            } else if (e.key === "Escape") {
              e.preventDefault();
              onCancel();
            }
          }}
          rows={2}
          placeholder="Correct words while recording (Enter to send)..."
          aria-label="Editable live transcript"
          className="vf-scroll w-full resize-none rounded-xl bg-black/35 px-3.5 py-2.5 text-sm sm:text-[15px] leading-relaxed text-[#F4F7F5] placeholder:text-slate-500 ring-1 ring-emerald-400/35 focus:outline-none"
        />
      ) : (
        <div
          onClick={() => {
            if (mode === "listening") {
              onChangeLiveEditableText(combinedLiveSpeech);
              setEditingWhileRecording(true);
            }
          }}
          title={mode === "listening" ? "Click anywhere to edit transcript live" : undefined}
          className={`min-h-[54px] rounded-xl bg-black/30 px-3.5 py-2.5 text-sm sm:text-[15px] leading-relaxed ring-1 ring-white/[0.07] ${
            mode === "listening" ? "cursor-text hover:ring-emerald-400/30" : ""
          }`}
        >
          {combinedLiveSpeech ? (
            <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1">
              {liveWordConfidences.length > 0 ? (
                liveWordConfidences.map((tok, i) => (
                  <span
                    key={`${tok.word}-${i}`}
                    className={
                      tok.confidence < 0.65
                        ? "text-amber-200 underline decoration-amber-400/75 decoration-dashed underline-offset-4"
                        : tok.confidence < 0.8
                          ? "text-[#E8DCC0]"
                          : "text-[#F4F7F5]"
                    }
                  >
                    {tok.word}
                  </span>
                ))
              ) : (
                <span className="text-[#F4F7F5]">{liveFinalText}</span>
              )}
              {liveInterimText && (
                <span className="text-emerald-300/85 italic">
                  {liveInterimText}
                </span>
              )}
              {mode === "listening" && (
                <span className="inline-block h-4 w-0.5 animate-pulse bg-emerald-300 align-middle" />
              )}
            </div>
          ) : (
            <p className="text-slate-400 text-xs sm:text-sm">
              {mode === "transcribing"
                ? "Transcribing recorded audio with Whisper..."
                : isMuted
                  ? "Microphone muted — click Unmute or press M to continue speaking"
                  : liveSpeechSupported
                    ? "Speak naturally — your words appear here in real time..."
                    : "Listening via microphone... Live transcript updates once speech completes."}
            </p>
          )}
        </div>
      )}
      </div>

      {/* Studio Bottom Action Row */}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
        {mode === "listening" && (
          <>
            <span className="text-[11px] text-slate-400">
              {editingWhileRecording
                ? "Auto-send paused while editing — press Enter or Stop & Send"
                : reviewBeforeSend
                  ? "Review before send is ON — stops in editor first"
                  : "Auto-send active · tap transcript or Edit First to fix words"}
            </span>
            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={onCancel}
                className={`${vfHoverClass("chip")} inline-flex items-center gap-1 rounded-full bg-white/[0.06] px-3 py-1.5 text-xs text-slate-300 hover:bg-white/[0.12] hover:text-white cursor-pointer`}
              >
                <X className="h-3.5 w-3.5" />
                Cancel
              </button>
              <button
                type="button"
                onClick={onStopToReview}
                className={`${vfHoverClass("chip")} inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3 py-1.5 text-xs font-medium text-[#E8DCC0] ring-1 ring-white/[0.12] hover:bg-white/[0.15] cursor-pointer`}
              >
                <Edit3 className="h-3 w-3" />
                Edit First
              </button>
              <button
                type="button"
                onClick={onSendImmediately}
                className={`${vfHoverClass("primary")} inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#34D399] to-[#10B981] px-4 py-1.5 text-xs font-semibold text-[#05110E] shadow-[0_0_20px_rgba(16,185,129,0.35)] cursor-pointer`}
              >
                <Square className="h-3 w-3 fill-current" />
                <span>Stop &amp; Send</span>
              </button>
            </div>
          </>
        )}

        {mode === "transcribing" && (
          <>
            <span className="text-[11px] text-slate-400">
              Generating high-accuracy multilingual words &amp; confidence...
            </span>
            <button
              type="button"
              onClick={onCancel}
              className={`${vfHoverClass("chip")} ml-auto inline-flex items-center gap-1 rounded-full bg-white/[0.06] px-3 py-1.5 text-xs text-slate-300 hover:bg-white/[0.12] hover:text-white cursor-pointer`}
            >
              <X className="h-3.5 w-3.5" />
              Cancel
            </button>
          </>
        )}

        {mode === "review" && draft && (
          <>
            <span className="text-[11px] text-slate-400">
              Enter to send · Esc to discard · Source: {draft.provider}
            </span>
            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={onDiscardDraft}
                className={`${vfHoverClass("chip")} inline-flex items-center gap-1 rounded-full bg-white/[0.06] px-3 py-1.5 text-xs text-slate-300 hover:bg-white/[0.12] hover:text-white cursor-pointer`}
              >
                <X className="h-3.5 w-3.5" />
                Discard
              </button>
              <button
                type="button"
                onClick={onRerecord}
                className={`${vfHoverClass("chip")} inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-1.5 text-xs font-medium text-slate-100 ring-1 ring-white/[0.12] hover:bg-white/[0.14] cursor-pointer`}
              >
                <Mic className="h-3.5 w-3.5 text-emerald-300" />
                Re-record
              </button>
              <button
                type="button"
                disabled={!draft.transcript.trim()}
                onClick={onSendDraft}
                className={`${vfHoverClass("primary")} inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-[#34D399] to-[#10B981] px-4 py-1.5 text-xs font-semibold text-[#05110E] shadow-[0_0_22px_rgba(16,185,129,0.4)] disabled:opacity-40 cursor-pointer`}
              >
                <span>Send Transcript</span>
                <ArrowRight className="h-3.5 w-3.5 stroke-[2.25]" />
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
