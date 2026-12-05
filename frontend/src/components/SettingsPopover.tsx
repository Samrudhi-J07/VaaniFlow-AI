import { useEffect, useRef, useState } from "react";
import { RotateCcw, Settings, X } from "lucide-react";
import type { HealthResponse } from "../types/chat";
import { vfHoverClass } from "../utils/interactiveHover";

interface SettingsPopoverProps {
  autoStopOnSilence: boolean;
  reviewBeforeSend: boolean;
  speakTextReplies: boolean;
  autoVisualMode: boolean;
  health: HealthResponse | null;
  onToggleAutoStop: () => void;
  onToggleReviewBeforeSend: () => void;
  onToggleSpeakReplies: () => void;
  onToggleAutoVisualMode: () => void;
  onResetSession: () => void;
}

export function SettingsPopover({
  autoStopOnSilence,
  reviewBeforeSend,
  speakTextReplies,
  autoVisualMode,
  health,
  onToggleAutoStop,
  onToggleReviewBeforeSend,
  onToggleSpeakReplies,
  onToggleAutoVisualMode,
  onResetSession,
}: SettingsPopoverProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="Voice and session settings"
        title="Settings"
        className={`${vfHoverClass("icon")} inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.045] text-slate-200 ring-1 ring-white/[0.08] hover:bg-white/10 hover:text-emerald-200 cursor-pointer`}
      >
        <Settings className="h-3.5 w-3.5 text-emerald-300" />
      </button>

      {open && (
        <div className="vf-hover-panel absolute right-0 mt-2 w-72 rounded-2xl border border-white/10 bg-[#0A1512]/95 p-3.5 shadow-2xl backdrop-blur-2xl z-50">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#E8DCC0]">
              Voice Settings
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className={`${vfHoverClass("icon")} rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer`}
              aria-label="Close settings"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="space-y-2.5 text-xs">
            <label className={`${vfHoverClass("nav")} flex items-center justify-between gap-2 rounded-xl bg-white/[0.04] px-3 py-2 cursor-pointer`}>
              <span className="text-slate-200">Auto-send on pause</span>
              <input
                type="checkbox"
                checked={autoStopOnSilence}
                onChange={onToggleAutoStop}
                className="h-4 w-4 accent-emerald-400"
              />
            </label>

            <label className={`${vfHoverClass("nav")} flex items-center justify-between gap-2 rounded-xl bg-white/[0.04] px-3 py-2 cursor-pointer`}>
              <span className="text-slate-200">Review transcript before sending</span>
              <input
                type="checkbox"
                checked={reviewBeforeSend}
                onChange={onToggleReviewBeforeSend}
                className="h-4 w-4 accent-emerald-400"
              />
            </label>

            <label className={`${vfHoverClass("nav")} flex items-center justify-between gap-2 rounded-xl bg-white/[0.04] px-3 py-2 cursor-pointer`}>
              <span className="text-slate-200">Speak replies aloud</span>
              <input
                type="checkbox"
                checked={speakTextReplies}
                onChange={onToggleSpeakReplies}
                className="h-4 w-4 accent-emerald-400"
              />
            </label>

            <label className={`${vfHoverClass("nav")} flex items-center justify-between gap-2 rounded-xl bg-white/[0.04] px-3 py-2 cursor-pointer`}>
              <span className="text-slate-200">Auto-generate helpful visuals</span>
              <input
                type="checkbox"
                checked={autoVisualMode}
                onChange={onToggleAutoVisualMode}
                className="h-4 w-4 accent-emerald-400"
              />
            </label>

            {health && (
              <div className="rounded-xl bg-black/35 p-2.5 text-[11px] text-slate-400 ring-1 ring-white/[0.06]">
                <p className="font-semibold text-slate-300 mb-1">Active Providers</p>
                <p>
                  STT: <span className="text-emerald-300">{health.providers.stt}</span> • LLM:{" "}
                  <span className="text-[#E8DCC0]">{health.providers.llm}</span>
                </p>
                <p>
                  TTS: <span className="text-emerald-300">{health.providers.tts}</span> • Search:{" "}
                  <span className="text-[#E8DCC0]">{health.providers.search}</span>
                </p>
                {health.providers.image && (
                  <p>
                    Image: <span className="text-emerald-300">{health.providers.image}</span>
                  </p>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                onResetSession();
                setOpen(false);
              }}
              className={`${vfHoverClass("chip")} flex w-full items-center justify-center gap-1.5 rounded-xl bg-white/[0.05] py-2 font-medium text-slate-200 hover:bg-white/10 cursor-pointer`}
            >
              <RotateCcw className="h-3.5 w-3.5 text-emerald-300" />
              Reset Current Session
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
