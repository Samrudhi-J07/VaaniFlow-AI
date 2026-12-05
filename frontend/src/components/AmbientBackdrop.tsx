import type { VoiceState } from "../types/chat";

interface AmbientBackdropProps {
  voiceState?: VoiceState;
  activeLevel?: number;
}

export function AmbientBackdrop({
  voiceState = "idle",
  activeLevel = 0,
}: AmbientBackdropProps) {
  const isListening = voiceState === "listening";
  const isSpeaking = voiceState === "speaking";
  const isProcessing =
    voiceState === "transcribing" ||
    voiceState === "thinking" ||
    voiceState === "searching";
  const isError = voiceState === "error";

  // Restrained atmospheric opacity lift based strictly on voice/AI state (never flashes or jumps)
  const centerBloomOpacity = isListening
    ? 0.72 + activeLevel * 0.24
    : isSpeaking
      ? 0.76 + activeLevel * 0.22
      : isProcessing
        ? 0.68
        : isError
          ? 0.45
          : 0.56;

  const secondaryWashOpacity = isListening
    ? 0.68
    : isSpeaking
      ? 0.72
      : isProcessing
        ? 0.62
        : 0.52;

  return (
    <div
      aria-hidden="true"
      className="vf-ambient-layer pointer-events-none fixed inset-0 z-0 overflow-hidden select-none"
    >
      {/* Layer 1: Ultra-slow GPU-composited upper emerald veil */}
      <div
        className="vf-ambient-drift-a absolute -inset-[12%] transition-opacity duration-700 ease-out"
        style={{
          opacity: centerBloomOpacity,
          background: isSpeaking
            ? "radial-gradient(48% 42% at 50% 34%, rgba(16, 185, 129, 0.14) 0%, rgba(232, 220, 192, 0.045) 45%, transparent 74%)"
            : isListening
              ? "radial-gradient(48% 42% at 50% 34%, rgba(20, 184, 166, 0.15) 0%, rgba(34, 211, 238, 0.04) 44%, transparent 74%)"
              : isError
                ? "radial-gradient(46% 40% at 50% 34%, rgba(245, 158, 11, 0.08) 0%, rgba(16, 185, 129, 0.05) 48%, transparent 74%)"
                : "radial-gradient(48% 42% at 50% 34%, rgba(16, 185, 129, 0.11) 0%, rgba(11, 41, 34, 0.12) 46%, transparent 74%)",
        }}
      />

      {/* Layer 2: Staggered deep teal-emerald horizon atmosphere */}
      <div
        className="vf-ambient-drift-b absolute -inset-[10%] transition-opacity duration-1000 ease-out"
        style={{
          opacity: secondaryWashOpacity,
          background:
            "radial-gradient(42% 38% at 18% 78%, rgba(13, 148, 136, 0.095) 0%, transparent 70%), radial-gradient(44% 38% at 84% 24%, rgba(16, 185, 129, 0.085) 0%, transparent 72%)",
        }}
      />

      {/* Layer 3: Soft edge vignette preserving dark obsidian contrast */}
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(78% 72% at 50% 45%, transparent 45%, rgba(3, 6, 5, 0.62) 100%)",
        }}
      />
    </div>
  );
}
