import { FormEvent, useRef, useState } from "react";
import {
  ArrowRight,
  ImagePlus,
  Mic,
  MicOff,
  Square,
  Volume2,
  VolumeX,
} from "lucide-react";
import type { MicStatus, VoiceState } from "../types/chat";
import { vfHoverClass } from "../utils/interactiveHover";

interface TextFallbackBarProps {
  disabled: boolean;
  voiceState: VoiceState;
  micStatus: MicStatus;
  isMuted?: boolean;
  speakTextReplies: boolean;
  attachmentCount?: number;
  hasUploadingAttachments?: boolean;
  onToggleSpeakReplies: () => void;
  onToggleMute?: () => void;
  onVoiceAction: () => void;
  onStopSpeaking: () => void;
  onSelectImages?: (files: FileList | File[]) => void;
  onSubmitText: (message: string) => void;
}

export function TextFallbackBar({
  disabled,
  voiceState,
  micStatus,
  isMuted = false,
  speakTextReplies,
  attachmentCount = 0,
  hasUploadingAttachments = false,
  onToggleSpeakReplies,
  onToggleMute,
  onVoiceAction,
  onStopSpeaking,
  onSelectImages,
  onSubmitText,
}: TextFallbackBarProps) {
  const [text, setText] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const micBlocked = micStatus === "denied" || micStatus === "unavailable";

  const canSubmit =
    !disabled &&
    !hasUploadingAttachments &&
    (text.trim().length > 0 || attachmentCount > 0);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    const trimmed = text.trim();
    const effectiveMessage =
      trimmed || "Please examine the attached image(s) and explain what you see.";
    onSubmitText(effectiveMessage);
    setText("");
  };

  const isListening = voiceState === "listening";
  const isSpeaking = voiceState === "speaking";
  const isError = voiceState === "error";

  const floatingMicStyle = isListening
    ? isMuted
      ? "bg-gradient-to-br from-[#FBBF24] via-[#F59E0B] to-[#D97706] text-[#1A1002] shadow-[0_6px_22px_rgba(245,158,11,0.42)] ring-1 ring-amber-200/45"
      : "bg-gradient-to-br from-[#34D399] via-[#2DD4BF] to-[#06B6D4] text-[#041512] shadow-[0_6px_26px_rgba(34,211,238,0.52),0_0_0_3px_rgba(45,212,191,0.28)] ring-1 ring-white/30"
    : isSpeaking
      ? "bg-gradient-to-br from-[#38BDF8] via-[#22D3EE] to-[#2DD4BF] text-[#041512] shadow-[0_6px_24px_rgba(56,189,248,0.45)] ring-1 ring-cyan-200/40"
      : isError
        ? "bg-gradient-to-br from-[#FB7185] to-[#F43F5E] text-[#1C060A] shadow-[0_6px_20px_rgba(244,63,94,0.38)] ring-1 ring-rose-200/35"
        : "bg-gradient-to-br from-[#22D3EE] via-[#2DD4BF] to-[#10B981] text-[#041512] shadow-[0_6px_22px_rgba(34,211,238,0.40)] ring-1 ring-white/25";

  const gripTabStyle =
    isListening && isMuted
      ? "bg-gradient-to-b from-[#FBBF24] to-[#D97706] shadow-[0_4px_14px_rgba(245,158,11,0.34)]"
      : isError
        ? "bg-gradient-to-b from-[#FB7185] to-[#E11D48] shadow-[0_4px_14px_rgba(244,63,94,0.32)]"
        : "bg-gradient-to-b from-[#2DD4BF] to-[#06B6D4] shadow-[0_4px_16px_rgba(34,211,238,0.36)]";

  const handleGripAction = () => {
    if (isListening && onToggleMute) {
      onToggleMute();
      return;
    }
    onVoiceAction();
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="flex w-full items-center gap-2.5 px-3.5 py-2.5 transition"
    >
      {voiceState === "speaking" ? (
        <button
          type="button"
          onClick={onStopSpeaking}
          aria-label="Stop speaking"
          className={`${vfHoverClass("chip")} flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-amber-400/18 px-3.5 text-xs font-medium text-amber-100 ring-1 ring-amber-400/35 hover:bg-amber-400/28 cursor-pointer`}
        >
          <Square className="h-3.5 w-3.5 fill-current" />
          <span className="hidden sm:inline">Stop</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={onToggleSpeakReplies}
          title={speakTextReplies ? "Voice output ON" : "Voice output OFF"}
          aria-label={speakTextReplies ? "Mute voice output" : "Enable voice output"}
          aria-pressed={speakTextReplies}
          className={`${vfHoverClass("icon")} flex h-10 w-10 shrink-0 items-center justify-center rounded-full cursor-pointer ${
            speakTextReplies
              ? "bg-white/[0.07] text-[#E8DCC0] ring-1 ring-white/[0.1] hover:text-white"
              : "bg-transparent text-slate-500 hover:text-slate-300"
          }`}
        >
          {speakTextReplies ? (
            <Volume2 className="h-4.5 w-4.5" />
          ) : (
            <VolumeX className="h-4.5 w-4.5" />
          )}
        </button>
      )}

      <input
        type="text"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={
          attachmentCount > 0
            ? "Ask anything about the attached image(s)..."
            : micBlocked
              ? "Type your question in मराठी, हिन्दी, or English..."
              : "Speak or type your question..."
        }
        maxLength={2000}
        onPaste={(e) => {
          const files = e.clipboardData?.files;
          if (files && files.length > 0 && onSelectImages) {
            const imgs = Array.from(files).filter((f) =>
              /^image\/(jpeg|png|webp)$/i.test(f.type)
            );
            if (imgs.length > 0) {
              e.preventDefault();
              onSelectImages(imgs);
            }
          }
        }}
        className="min-w-0 w-full bg-transparent px-2 text-sm sm:text-base text-[#F4F7F5] placeholder:text-slate-400/80 focus:outline-none"
      />

      {onSelectImages && (
        <>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onSelectImages(e.target.files);
              }
              e.target.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={disabled}
            title="Insert image (JPG, JPEG, PNG, WEBP) or drag & drop anywhere"
            aria-label="Insert image"
            aria-pressed={attachmentCount > 0}
            className={`${vfHoverClass("icon")} relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full backdrop-blur-md cursor-pointer disabled:opacity-35 ${
              attachmentCount > 0
                ? "bg-emerald-500/22 text-emerald-200 ring-1 ring-emerald-300/45 shadow-[0_0_16px_rgba(16,185,129,0.28),inset_0_1px_0_rgba(241,245,249,0.22)]"
                : "bg-white/[0.06] text-slate-200 ring-1 ring-white/[0.12] hover:text-emerald-200 shadow-[inset_0_1px_0_rgba(241,245,249,0.12)]"
            }`}
          >
            <ImagePlus className="h-4.5 w-4.5" />
            {attachmentCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-400 px-1 text-[10px] font-bold text-[#041512] shadow-[0_0_8px_rgba(52,211,153,0.75)]">
                {attachmentCount}
              </span>
            )}
          </button>
        </>
      )}

      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={handleGripAction}
          disabled={micBlocked && voiceState === "idle"}
          title={
            isListening
              ? isMuted
                ? "Unmute microphone"
                : "Mute microphone"
              : "Quick voice trigger"
          }
          aria-label={
            isListening
              ? isMuted
                ? "Unmute microphone"
                : "Mute microphone"
              : "Quick voice trigger"
          }
          aria-pressed={isListening ? isMuted : undefined}
          className={`${vfHoverClass("icon")} flex h-8 w-4 shrink-0 items-center justify-center rounded-md ring-1 ring-white/25 hover:brightness-110 disabled:opacity-35 cursor-pointer ${gripTabStyle}`}
        >
          <span className="grid grid-cols-2 gap-[2.5px]" aria-hidden="true">
            {Array.from({ length: 8 }).map((_, idx) => (
              <span
                key={idx}
                className="h-[2.5px] w-[2.5px] rounded-full bg-[#041512]/90"
              />
            ))}
          </span>
        </button>

        <button
          type="button"
          onClick={onVoiceAction}
          disabled={micBlocked && voiceState === "idle"}
          title={
            isListening
              ? "Stop & send voice"
              : isSpeaking
                ? "Interrupt & speak"
                : "Start voice input"
          }
          aria-label="Toggle voice input"
          aria-pressed={isListening}
          className={`${vfHoverClass("mic")} vf-tilt-card flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:brightness-105 disabled:opacity-35 cursor-pointer ${floatingMicStyle}`}
        >
          {isListening && isMuted ? (
            <MicOff className="h-5 w-5 stroke-[2.2]" />
          ) : isListening ? (
            <Square className="h-4 w-4 fill-current" />
          ) : (
            <Mic className="h-5 w-5 stroke-[2.2]" />
          )}
        </button>
      </div>

      <button
        type="submit"
        disabled={!canSubmit}
        aria-label="Send message"
        className={`${vfHoverClass("primary")} vf-tilt-card flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#34D399] to-[#10B981] text-[#05110E] shadow-[0_0_22px_rgba(16,185,129,0.34)] hover:brightness-105 disabled:opacity-30 cursor-pointer`}
      >
        <ArrowRight className="h-5 w-5 stroke-[2.25]" />
      </button>
    </form>
  );
}
