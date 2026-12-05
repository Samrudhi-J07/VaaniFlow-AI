import { RefreshCw, Wifi, WifiOff } from "lucide-react";
import { vfHoverClass } from "../utils/interactiveHover";

export type ConnectionState = "checking" | "connected" | "disconnected";

interface ConnectionStatusProps {
  state: ConnectionState;
  providerLabel?: string;
  onReconnect: () => void;
}

export function ConnectionStatus({
  state,
  providerLabel,
  onReconnect,
}: ConnectionStatusProps) {
  if (state === "connected") {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.04] px-2.5 py-1 text-xs font-medium text-slate-200 ring-1 ring-white/[0.08]"
        title={providerLabel ? `Connected (${providerLabel})` : "Connected to backend"}
      >
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
        <Wifi className="h-3 w-3 text-emerald-300 hidden md:inline" />
        <span className="hidden md:inline">{providerLabel || "Online"}</span>
      </span>
    );
  }

  if (state === "checking") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.04] px-2.5 py-1 text-xs font-medium text-[#E8DCC0] ring-1 ring-[#E8DCC0]/20">
        <RefreshCw className="h-3 w-3 animate-spin" />
        <span className="hidden sm:inline">Connecting...</span>
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={onReconnect}
      className={`${vfHoverClass("chip")} inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-1 text-xs font-medium text-amber-200 ring-1 ring-amber-400/35 hover:bg-amber-500/25 cursor-pointer`}
      title="Backend disconnected — click to reconnect"
    >
      <WifiOff className="h-3.5 w-3.5" />
      <span>Reconnect</span>
    </button>
  );
}
