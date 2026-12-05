import { AlertTriangle, RefreshCw, RotateCcw, X } from "lucide-react";
import { vfHoverClass } from "../utils/interactiveHover";

interface StatusBannerProps {
  message: string | null;
  showReconnect?: boolean;
  onReconnect?: () => void;
  retryLabel?: string;
  onRetry?: () => void;
  onDismiss: () => void;
}

export function StatusBanner({
  message,
  showReconnect = false,
  onReconnect,
  retryLabel = "Retry",
  onRetry,
  onDismiss,
}: StatusBannerProps) {
  if (!message) return null;

  return (
    <div
      role="alert"
      className="mx-auto mb-2.5 flex w-full max-w-2xl items-center justify-between gap-3 rounded-2xl border border-amber-400/25 bg-amber-500/10 px-3.5 py-2 text-xs sm:text-sm text-amber-100 backdrop-blur-md"
    >
      <div className="flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
        <span>{message}</span>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className={`${vfHoverClass("chip")} inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 px-2.5 py-1 text-xs font-medium text-emerald-100 ring-1 ring-emerald-400/35 hover:bg-emerald-500/30 cursor-pointer`}
          >
            <RotateCcw className="h-3 w-3" />
            {retryLabel}
          </button>
        )}
        {showReconnect && onReconnect && (
          <button
            type="button"
            onClick={onReconnect}
            className={`${vfHoverClass("chip")} inline-flex items-center gap-1 rounded-lg bg-amber-400/20 px-2.5 py-1 text-xs font-medium text-amber-100 hover:bg-amber-400/30 cursor-pointer`}
          >
            <RefreshCw className="h-3 w-3" />
            Reconnect
          </button>
        )}
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss alert"
          className={`${vfHoverClass("icon")} rounded p-1 text-amber-200/80 hover:bg-amber-400/20 hover:text-white cursor-pointer`}
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
