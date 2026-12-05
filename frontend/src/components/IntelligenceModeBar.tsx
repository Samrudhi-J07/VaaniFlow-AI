import { Brain, Globe, Image as ImageIcon } from "lucide-react";
import type { AnswerMode } from "../types/chat";
import { vfHoverClass } from "../utils/interactiveHover";

interface IntelligenceModeBarProps {
  answerMode: AnswerMode;
  researchMode: boolean;
  autoVisualMode: boolean;
  memoryEnabled: boolean;
  memoryCount: number;
  disabled?: boolean;
  onChangeAnswerMode: (mode: AnswerMode) => void;
  onToggleResearchMode: () => void;
  onToggleAutoVisualMode: () => void;
  onOpenMemoryModal: () => void;
}

const MODE_OPTIONS: Array<{ id: AnswerMode; label: string; title: string }> = [
  { id: "quick", label: "Quick", title: "Concise 2-4 sentence spoken reply" },
  { id: "detailed", label: "Detailed", title: "Comprehensive in-depth breakdown" },
  { id: "beginner", label: "Beginner", title: "Simple explanations without jargon" },
  { id: "step_by_step", label: "Step-by-Step", title: "Sequential numbered action steps" },
];

export function IntelligenceModeBar({
  answerMode,
  researchMode,
  autoVisualMode,
  memoryEnabled,
  memoryCount,
  disabled,
  onChangeAnswerMode,
  onToggleResearchMode,
  onToggleAutoVisualMode,
  onOpenMemoryModal,
}: IntelligenceModeBarProps) {
  return (
    <div
      className="flex w-full flex-wrap items-center justify-center gap-2 border-t border-white/[0.06] px-4 py-2 sm:justify-between"
      aria-label="Universal Voice Intelligence controls"
    >
      {/* Adaptive Answer Modes */}
      <div
        role="group"
        aria-label="Adaptive answer mode"
        className="inline-flex flex-wrap items-center gap-1 rounded-full bg-black/25 p-1"
      >
        {MODE_OPTIONS.map((opt) => {
          const active = answerMode === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              disabled={disabled}
              title={opt.title}
              aria-pressed={active}
              onClick={() => onChangeAnswerMode(opt.id)}
              className={`${vfHoverClass("chip")} rounded-full px-3 py-1 text-xs font-medium cursor-pointer disabled:opacity-50 ${
                active
                  ? "bg-emerald-500/24 text-[#6EE7B7] ring-1 ring-emerald-400/40"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {/* Research Grounding & Privacy Memory Controls */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={disabled}
          aria-pressed={researchMode}
          onClick={onToggleResearchMode}
          title="Grounded Research Mode: Always verify with live web sources & publication dates"
          className={`${vfHoverClass("chip")} inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium cursor-pointer disabled:opacity-50 ${
            researchMode
              ? "bg-emerald-500/22 text-[#6EE7B7] ring-1 ring-emerald-400/42"
              : "bg-white/[0.04] text-slate-300 hover:text-white"
          }`}
        >
          <Globe className={`h-3.5 w-3.5 ${researchMode ? "text-emerald-300" : "text-slate-400"}`} />
          <span>Research</span>
        </button>

        <button
          type="button"
          disabled={disabled}
          aria-pressed={autoVisualMode}
          onClick={onToggleAutoVisualMode}
          title="Automatically generate contextual AI illustrations for visual topics"
          className={`${vfHoverClass("chip")} inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium cursor-pointer disabled:opacity-50 ${
            autoVisualMode
              ? "bg-emerald-500/20 text-[#6EE7B7] ring-1 ring-emerald-400/38"
              : "bg-white/[0.04] text-slate-300 hover:text-white"
          }`}
        >
          <ImageIcon className={`h-3.5 w-3.5 ${autoVisualMode ? "text-emerald-300" : "text-slate-400"}`} />
          <span className="hidden sm:inline">Visuals</span>
        </button>

        <button
          type="button"
          onClick={onOpenMemoryModal}
          title="Privacy & Opt-in Conversational Memory"
          className={`${vfHoverClass("chip")} inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium cursor-pointer ${
            memoryEnabled
              ? "bg-[#E8DCC0]/18 text-[#E8DCC0] ring-1 ring-[#E8DCC0]/40"
              : "bg-white/[0.04] text-slate-300 hover:text-white"
          }`}
        >
          <Brain className={`h-3.5 w-3.5 ${memoryEnabled ? "text-[#E8DCC0]" : "text-slate-400"}`} />
          <span>{memoryEnabled ? `Memory (${memoryCount})` : "Memory Off"}</span>
        </button>
      </div>
    </div>
  );
}
