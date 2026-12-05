import { Mic, MicOff, ShieldAlert } from "lucide-react";
import type { MicStatus } from "../types/chat";
import { vfHoverClass } from "../utils/interactiveHover";

interface MicPermissionBadgeProps {
  status: MicStatus;
  onRequestAccess: () => void;
}

export function MicPermissionBadge({
  status,
  onRequestAccess,
}: MicPermissionBadgeProps) {
  if (status === "granted") {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/12 px-2.5 py-1 text-xs font-medium text-emerald-300 ring-1 ring-emerald-400/25"
        title="Microphone access granted"
      >
        <Mic className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Mic Ready</span>
      </span>
    );
  }

  if (status === "denied") {
    return (
      <button
        type="button"
        onClick={onRequestAccess}
        className={`${vfHoverClass("chip")} inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-medium text-amber-200 ring-1 ring-amber-400/35 hover:bg-amber-500/25 cursor-pointer`}
        title="Microphone access denied — allow mic in browser site settings or click to retry"
      >
        <MicOff className="h-3.5 w-3.5" />
        <span>Mic Blocked</span>
      </button>
    );
  }

  if (status === "unavailable") {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-200 ring-1 ring-amber-400/30"
        title="No microphone available — text fallback is active"
      >
        <MicOff className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">No Mic</span>
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={onRequestAccess}
      className={`${vfHoverClass("chip")} inline-flex items-center gap-1.5 rounded-full bg-white/[0.045] px-2.5 py-1 text-xs font-medium text-[#E8DCC0] ring-1 ring-white/[0.1] hover:bg-emerald-500/15 hover:text-emerald-200 cursor-pointer`}
      title="Click to enable microphone access"
    >
      <ShieldAlert className="h-3.5 w-3.5 text-emerald-300" />
      <span className="hidden sm:inline">Mic</span>
    </button>
  );
}
