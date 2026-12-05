import {
  AlertTriangle,
  Globe,
  Mic,
  MicOff,
  RotateCcw,
  Sparkles,
  Square,
} from "lucide-react";
import type { MicStatus, VoiceState } from "../types/chat";
import { vfHoverClass } from "../utils/interactiveHover";
import { LiveAudioVisualizer } from "./LiveAudioVisualizer";
import { OrbMeshCanvas } from "./OrbMeshCanvas";

interface VoiceOrbProps {
  voiceState: VoiceState;
  micLevel: number;
  micBars?: number[];
  isMuted?: boolean;
  playbackLevel: number;
  playbackBars?: number[];
  playbackProgress?: number;
  analyserConnected?: boolean;
  micStatus: MicStatus;
  hasMessages: boolean;
  liveQueryText?: string | null;
  preferredLanguageLabel: string;
  inputModeLabel?: string;
  onPrimaryAction: () => void;
  onStartConversation: () => void;
  onToggleMute?: () => void;
  onInterrupt: () => void;
  onStopSpeaking: () => void;
  onRetry?: () => void;
}

const STATE_LABELS: Record<VoiceState, { hint: string; label?: string }> = {
  idle: {
    hint: "Speak naturally in हिन्दी, मराठी, or English",
  },
  listening: {
    label: "Listening...",
    hint: "Real-time audio active — pause to send automatically",
  },
  transcribing: {
    label: "Understanding...",
    hint: "Processing your speech into multilingual text",
  },
  thinking: {
    label: "Thinking...",
    hint: "Composing your response with conversation context",
  },
  searching: {
    label: "Searching live web...",
    hint: "Verifying real-time sources and publication dates",
  },
  speaking: {
    label: "VaaniFlow is speaking",
    hint: "Tap Interrupt or press Space anytime to chime in",
  },
  interrupted: {
    label: "Paused",
    hint: "Playback stopped — tap Resume to continue speaking",
  },
  error: {
    label: "Connection interrupted",
    hint: "Tap Retry or continue typing below",
  },
};

export function VoiceOrb({
  voiceState,
  micLevel,
  micBars = [],
  isMuted = false,
  playbackLevel,
  playbackBars = [],
  playbackProgress = 0,
  analyserConnected = false,
  micStatus,
  hasMessages,
  liveQueryText,
  inputModeLabel = "Auto-Send",
  onPrimaryAction,
  onStartConversation,
  onToggleMute,
  onInterrupt,
  onStopSpeaking,
  onRetry,
}: VoiceOrbProps) {
  const meta = STATE_LABELS[voiceState];
  const micBlocked = micStatus === "denied" || micStatus === "unavailable";

  const effectiveMicLevel = isMuted && voiceState === "listening" ? 0 : micLevel;
  const activeLevel =
    voiceState === "listening"
      ? effectiveMicLevel
      : voiceState === "speaking"
        ? playbackLevel
        : 0;

  const activeBands =
    voiceState === "listening"
      ? isMuted
        ? undefined
        : micBars
      : voiceState === "speaking"
        ? playbackBars
        : undefined;

  // Dual-layered diffused atmospheric gradients (baked smooth radial falloff -> zero expensive filter animations)
  const outerHaloStyle =
    voiceState === "listening"
      ? isMuted
        ? "radial-gradient(circle, rgba(148,163,184,0.14) 0%, rgba(16,185,129,0.05) 42%, transparent 72%)"
        : "radial-gradient(circle, rgba(20,184,166,0.28) 0%, rgba(34,211,238,0.12) 38%, rgba(16,185,129,0.05) 56%, transparent 74%)"
      : voiceState === "speaking"
        ? "radial-gradient(circle, rgba(16,185,129,0.26) 0%, rgba(232,220,192,0.13) 40%, rgba(20,184,166,0.05) 58%, transparent 74%)"
        : voiceState === "transcribing" ||
            voiceState === "thinking" ||
            voiceState === "searching"
          ? "radial-gradient(circle, rgba(16,185,129,0.30) 0%, rgba(20,184,166,0.14) 44%, transparent 74%)"
          : voiceState === "error"
            ? "radial-gradient(circle, rgba(245,158,11,0.18) 0%, rgba(16,185,129,0.05) 48%, transparent 74%)"
            : "radial-gradient(circle, rgba(16,185,129,0.20) 0%, rgba(20,184,166,0.09) 44%, rgba(232,220,192,0.03) 60%, transparent 74%)";

  const innerHaloStyle =
    voiceState === "listening" && !isMuted
      ? "radial-gradient(circle, rgba(34,211,238,0.24) 0%, rgba(52,211,153,0.12) 48%, transparent 74%)"
      : voiceState === "speaking"
        ? "radial-gradient(circle, rgba(232,220,192,0.22) 0%, rgba(52,211,153,0.14) 48%, transparent 74%)"
        : voiceState === "error"
          ? "radial-gradient(circle, rgba(245,158,11,0.18) 0%, transparent 70%)"
          : "radial-gradient(circle, rgba(52,211,153,0.18) 0%, rgba(16,185,129,0.07) 50%, transparent 74%)";

  const haloOpacity =
    voiceState === "idle"
      ? 0.65
      : voiceState === "error" || voiceState === "interrupted"
        ? 0.6
        : Math.min(1, 0.72 + activeLevel * 0.28);

  const haloScale =
    voiceState === "listening" || voiceState === "speaking"
      ? 1 + activeLevel * 0.06
      : 1;

  const headingLabel =
    voiceState === "listening" && isMuted
      ? "Microphone Muted"
      : meta.label;

  const isVisualizerActive =
    voiceState === "listening" ||
    voiceState === "transcribing" ||
    voiceState === "thinking" ||
    voiceState === "searching" ||
    voiceState === "speaking";

  const renderControls = (isCompact: boolean) => (
    <div
      role="toolbar"
      aria-label="Voice controls"
      className="flex flex-wrap items-center justify-center gap-2"
    >
      {(voiceState === "idle" || voiceState === "interrupted") && !micBlocked && (
        <button
          type="button"
          onClick={onStartConversation}
          aria-label={
            voiceState === "interrupted"
              ? "Resume voice conversation"
              : hasMessages
                ? "Speak follow-up"
                : "Start voice conversation"
          }
          title={
            voiceState === "interrupted"
              ? "Resume listening (Space)"
              : hasMessages
                ? "Speak follow-up (Space)"
                : "Start listening (Space)"
          }
          className={
            isCompact
              ? `${vfHoverClass("mic")} inline-flex items-center gap-2 rounded-full bg-gradient-to-br from-[#5EEAD4] via-[#10B981] to-[#047857] px-4 py-1.5 text-xs sm:text-[13px] font-semibold text-[#03120D] shadow-[0_0_24px_rgba(52,211,153,0.45)] ring-2 ring-emerald-400/25 cursor-pointer`
              : `${vfHoverClass("mic")} inline-flex items-center gap-2.5 rounded-full bg-gradient-to-br from-[#5EEAD4] via-[#10B981] to-[#047857] px-5 py-2.5 text-sm font-semibold text-[#03120D] shadow-[0_0_32px_rgba(52,211,153,0.52),0_0_12px_rgba(232,220,192,0.35)] ring-2 ring-emerald-400/30 cursor-pointer`
          }
        >
          <Mic className="h-4 w-4 stroke-[2.2]" />
          <span>
            {voiceState === "interrupted"
              ? "Resume Voice"
              : hasMessages
                ? "Speak Follow-Up"
                : "Start Voice"}
          </span>
        </button>
      )}

      {voiceState === "listening" && (
        <>
          {onToggleMute && (
            <button
              type="button"
              onClick={onToggleMute}
              aria-pressed={isMuted}
              aria-label={isMuted ? "Unmute microphone (M)" : "Mute microphone (M)"}
              title={isMuted ? "Unmute microphone (M)" : "Mute microphone without stopping (M)"}
              className={`${vfHoverClass("chip")} inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs sm:text-[13px] font-medium ring-1 cursor-pointer ${
                isMuted
                  ? "bg-amber-400/20 text-amber-100 ring-amber-400/45 hover:bg-amber-400/30"
                  : "bg-white/[0.08] text-slate-100 ring-white/15 hover:bg-white/[0.15]"
              }`}
            >
              {isMuted ? (
                <>
                  <MicOff className="h-3.5 w-3.5 text-amber-300" />
                  <span>Unmute</span>
                </>
              ) : (
                <>
                  <Mic className="h-3.5 w-3.5 text-emerald-300" />
                  <span>Mute</span>
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={onPrimaryAction}
            aria-label="Stop listening and send"
            className={`${vfHoverClass("primary")} inline-flex items-center gap-2 rounded-full bg-emerald-400 px-4 py-1.5 text-xs sm:text-[13px] font-semibold text-[#05110E] shadow-[0_0_24px_rgba(52,211,153,0.45)] hover:bg-emerald-300 cursor-pointer`}
          >
            <Square className="h-3.5 w-3.5 fill-current" />
            <span>Stop Listening</span>
          </button>
        </>
      )}

      {(voiceState === "transcribing" ||
        voiceState === "thinking" ||
        voiceState === "searching") && (
        <button
          type="button"
          onClick={onPrimaryAction}
          aria-label="Cancel processing"
          className={`${vfHoverClass("chip")} inline-flex items-center gap-2 rounded-full bg-white/[0.09] px-4 py-1.5 text-xs sm:text-[13px] font-medium text-slate-100 ring-1 ring-white/15 hover:bg-white/15 cursor-pointer`}
        >
          <Square className="h-3.5 w-3.5 fill-current" />
          <span>Cancel</span>
        </button>
      )}

      {voiceState === "speaking" && (
        <>
          <button
            type="button"
            onClick={onInterrupt}
            aria-label="Interrupt assistant speech and speak"
            className={`${vfHoverClass("primary")} inline-flex items-center gap-2 rounded-full bg-[#F4F7F5] px-4 py-1.5 text-xs sm:text-[13px] font-semibold text-[#060908] shadow-[0_0_24px_rgba(244,247,245,0.28)] hover:bg-[#E8DCC0] cursor-pointer`}
          >
            <Sparkles className="h-3.5 w-3.5 text-emerald-700" />
            <span>Interrupt</span>
          </button>
          <button
            type="button"
            onClick={onStopSpeaking}
            aria-label="Stop assistant audio playback"
            className={`${vfHoverClass("chip")} inline-flex items-center gap-1.5 rounded-full bg-white/10 px-4 py-1.5 text-xs sm:text-[13px] font-medium text-slate-100 ring-1 ring-white/18 backdrop-blur-md hover:bg-white/16 cursor-pointer`}
          >
            <Square className="h-3.5 w-3.5 fill-current" />
            <span>Stop Speaking</span>
          </button>
        </>
      )}

      {voiceState === "error" && onRetry && (
        <button
          type="button"
          onClick={onRetry}
          aria-label="Retry last turn"
          className={`${vfHoverClass("chip")} inline-flex items-center gap-2 rounded-full bg-amber-400/15 px-4 py-1.5 text-xs sm:text-[13px] font-medium text-amber-100 ring-1 ring-amber-400/35 hover:bg-amber-400/25 cursor-pointer`}
        >
          <AlertTriangle className="h-3.5 w-3.5 text-amber-300" />
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Retry Turn</span>
        </button>
      )}
    </div>
  );

  // Compact locked orb + live audio visualizer stage when conversation is active:
  if (hasMessages) {
    return (
      <section
        aria-label="Emerald Liquid Glass Voice Orb"
        className="relative mx-auto flex h-[156px] sm:h-[168px] w-full max-w-3xl shrink-0 items-center justify-center gap-4 sm:gap-6 border-b border-white/[0.07] px-3 sm:px-5 select-none"
      >
        <span className="sr-only" aria-live="polite">
          {headingLabel || "VaaniFlow Ready"}
        </span>

        {/* Fixed-Size Anchored Orb Wrapper */}
        <div className="relative flex h-[120px] w-[120px] sm:h-[138px] sm:w-[138px] shrink-0 items-center justify-center">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-7 rounded-full transition-[opacity,transform] duration-300 ease-out"
            style={{
              background: outerHaloStyle,
              opacity: haloOpacity,
              transform: `scale(${haloScale})`,
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-2 rounded-full transition-[opacity,transform] duration-200 ease-out"
            style={{
              background: innerHaloStyle,
              opacity: haloOpacity * 0.85,
              transform: `scale(${haloScale})`,
            }}
          />
          <OrbMeshCanvas
            voiceState={voiceState}
            amplitude={activeLevel}
            bands={activeBands}
            isMuted={isMuted}
            compact
          />
          <button
            type="button"
            onClick={onPrimaryAction}
            aria-label={`${headingLabel || "VaaniFlow Ready"} — ${meta.hint}`}
            className="vf-orb-hitarea absolute h-28 w-28 sm:h-32 sm:w-32 cursor-pointer"
          />
        </div>

        {/* Fixed-Height Telemetry + Waveform + Control Dock */}
        <div className="flex min-w-0 flex-1 max-w-lg flex-col items-start justify-center text-left">
          <div className="flex w-full items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="truncate text-base sm:text-lg font-medium tracking-tight text-[#F4F7F5]">
                {voiceState === "idle" ? (
                  <>
                    VaaniFlow <span className="text-[#4ADE9E]">Ready</span>
                  </>
                ) : (
                  headingLabel
                )}
              </h2>
              {voiceState === "searching" && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/18 px-2 py-0.5 text-[10px] font-medium text-emerald-200 ring-1 ring-emerald-400/35">
                  <Globe className="h-3 w-3 animate-spin text-emerald-300" />
                  Live web
                </span>
              )}
            </div>
            <span className="hidden sm:inline-flex shrink-0 items-center rounded-full bg-white/[0.05] px-2.5 py-0.5 text-[10px] font-medium text-slate-300 ring-1 ring-white/[0.08]">
              {micBlocked ? "Text Only" : inputModeLabel}
            </span>
          </div>

          {/* Dynamic Audio Waveform Slot (hidden cleanly when idle/error with zero layout shift) */}
          <div className="relative mt-1.5 flex h-[42px] w-full items-center">
            {!isVisualizerActive && (
              <p
                className={`max-w-sm sm:max-w-md truncate text-xs sm:text-[13px] transition-opacity duration-200 ${
                  voiceState === "error"
                    ? "text-amber-200/90"
                    : liveQueryText
                      ? "text-[#E8DCC0]/95"
                      : "text-slate-300/80"
                }`}
                title={liveQueryText || meta.hint}
              >
                {micBlocked && voiceState === "idle"
                  ? "Microphone unavailable — type below to converse"
                  : liveQueryText && voiceState !== "error"
                    ? `"${liveQueryText}"`
                    : meta.hint}
              </p>
            )}
            <div className="absolute inset-0 flex items-center">
              <LiveAudioVisualizer
                visible={isVisualizerActive}
                voiceState={voiceState}
                isMuted={isMuted}
                micLevel={effectiveMicLevel}
                micBars={micBars}
                playbackLevel={playbackLevel}
                playbackBars={playbackBars}
                playbackProgress={playbackProgress}
                analyserConnected={analyserConnected}
                compact
              />
            </div>
          </div>

          <div className="mt-2 flex h-9 items-center">
            {renderControls(true)}
          </div>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Emerald Liquid Glass Voice Orb"
      className="relative flex shrink-0 flex-col items-center justify-center pt-1 pb-1.5 select-none"
    >
      <span className="sr-only" aria-live="polite">
        {headingLabel || "Hello, how can I assist you?"}
      </span>

      {/* Reserved Fixed-Size Telemetry Slot */}
      <div className="flex h-5 items-center justify-center">
        {voiceState === "searching" && (
          <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/18 px-3.5 py-0.5 text-xs font-medium text-emerald-200 ring-1 ring-emerald-400/35 backdrop-blur-md">
            <Globe className="h-3.5 w-3.5 animate-spin text-emerald-300" />
            <span>Grounding with live sources</span>
          </div>
        )}
      </div>

      {/* Fixed-Size Anchored Showcase Orb */}
      <div className="relative flex h-[208px] w-[208px] sm:h-[238px] sm:w-[238px] lg:h-[246px] lg:w-[246px] items-center justify-center">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-12 rounded-full transition-[opacity,transform] duration-300 ease-out"
          style={{
            background: outerHaloStyle,
            opacity: haloOpacity,
            transform: `scale(${haloScale})`,
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-4 rounded-full transition-[opacity,transform] duration-200 ease-out"
          style={{
            background: innerHaloStyle,
            opacity: haloOpacity * 0.88,
            transform: `scale(${haloScale})`,
          }}
        />
        <OrbMeshCanvas
          voiceState={voiceState}
          amplitude={activeLevel}
          bands={activeBands}
          isMuted={isMuted}
        />
        <button
          type="button"
          onClick={onPrimaryAction}
          aria-label={`${headingLabel || "Hello, how can I assist you?"} — ${meta.hint}`}
          className="vf-orb-hitarea absolute h-44 w-44 sm:h-52 sm:w-52 cursor-pointer"
        />
      </div>

      {/* Greeting + Live Visualizer Ribbon + Voice Control Panel */}
      <div className="flex w-full max-w-xl flex-col items-center text-center px-4">
        <div className="flex items-center gap-2.5">
          <h2 className="text-xl sm:text-[28px] lg:text-[31px] font-medium tracking-tight text-[#F4F7F5] leading-tight">
            {voiceState === "idle" ? (
              <>
                Hello, <span className="text-[#4ADE9E]">how can I assist</span> you?
              </>
            ) : (
              headingLabel
            )}
          </h2>
        </div>

        <p className="mt-1 max-w-md text-xs sm:text-sm text-slate-300/90 leading-snug truncate">
          {micBlocked && voiceState === "idle"
            ? "Microphone unavailable — type below to converse"
            : liveQueryText && voiceState !== "listening"
              ? `"${liveQueryText}"`
              : meta.hint}
        </p>

        {/* Dynamic Audio Waveform Slot Below Orb (completely invisible when idle/error; no layout jump) */}
        <div
          className={`w-full max-w-md overflow-hidden transition-all duration-300 ease-out ${
            isVisualizerActive
              ? "mt-2.5 max-h-[56px] opacity-100"
              : "mt-0 max-h-0 opacity-0 pointer-events-none"
          }`}
        >
          <LiveAudioVisualizer
            visible={isVisualizerActive}
            voiceState={voiceState}
            isMuted={isMuted}
            micLevel={effectiveMicLevel}
            micBars={micBars}
            playbackLevel={playbackLevel}
            playbackBars={playbackBars}
            playbackProgress={playbackProgress}
            analyserConnected={analyserConnected}
          />
        </div>

        {/* Floating Voice Control Panel */}
        <div className="mt-2.5 flex min-h-11 items-center justify-center gap-2.5">
          {renderControls(false)}
          <span className="hidden sm:inline-flex items-center rounded-full bg-white/[0.045] px-3 py-1.5 text-[11px] font-medium text-slate-300 ring-1 ring-white/[0.08]">
            {micBlocked ? "Text Input" : inputModeLabel}
          </span>
        </div>
      </div>
    </section>
  );
}
