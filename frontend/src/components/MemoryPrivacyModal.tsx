import { useState } from "react";
import { Plus, ShieldCheck, Trash2, X } from "lucide-react";
import type { MemoryItem } from "../types/chat";
import { vfHoverClass } from "../utils/interactiveHover";

interface MemoryPrivacyModalProps {
  open: boolean;
  enabled: boolean;
  items: MemoryItem[];
  onClose: () => void;
  onToggleEnabled: (enabled: boolean) => void;
  onAddMemory: (content: string, category: MemoryItem["category"]) => void;
  onDeleteMemory: (id: string) => void;
  onClearAll: () => void;
}

export function MemoryPrivacyModal({
  open,
  enabled,
  items,
  onClose,
  onToggleEnabled,
  onAddMemory,
  onDeleteMemory,
  onClearAll,
}: MemoryPrivacyModalProps) {
  const [draft, setDraft] = useState("");
  const [category, setCategory] = useState<MemoryItem["category"]>("preference");
  const [confirmClear, setConfirmClear] = useState(false);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (trimmed.length < 2) return;
    onAddMemory(trimmed, category);
    setDraft("");
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label="Conversational memory and privacy controls"
    >
      <div className="vf-floating-panel vf-hover-panel w-full max-w-lg rounded-3xl p-5 text-slate-100 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-emerald-500/15 ring-1 ring-emerald-400/30">
              <ShieldCheck className="h-4 w-4 text-emerald-300" />
            </div>
            <div>
              <h2 className="text-sm font-medium text-[#F4F7F5]">
                Conversational Memory &amp; Privacy
              </h2>
              <p className="text-[11px] text-slate-400">
                Opt-in only. Stored locally in SQLite strictly with your approval.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close privacy controls"
            className={`${vfHoverClass("icon")} rounded-full p-1.5 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Opt-in Master Switch */}
        <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl bg-white/[0.04] p-3.5 ring-1 ring-white/[0.08]">
          <div>
            <p className="text-xs font-medium text-[#F4F7F5]">
              Use Approved Memory in Responses
            </p>
            <p className="mt-0.5 text-[11px] text-slate-400">
              {enabled
                ? "Active: Approved preferences personalize replies across sessions."
                : "Paused: Nothing from saved memory is sent to the AI model."}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            onClick={() => onToggleEnabled(!enabled)}
            className={`${vfHoverClass("chip")} relative inline-flex h-6 w-11 shrink-0 items-center rounded-full cursor-pointer ${
              enabled
                ? "bg-gradient-to-r from-emerald-400 to-[#E8DCC0]"
                : "bg-slate-700"
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-[#060908] transition ${
                enabled ? "translate-x-6" : "translate-x-1"
              }`}
            />
          </button>
        </div>

        {/* Explicit Add Form */}
        <form onSubmit={handleSubmit} className="mt-3.5 flex flex-wrap gap-2">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            maxLength={200}
            placeholder="Add approved preference (e.g., I prefer concise examples)..."
            className="min-w-0 flex-1 rounded-xl bg-black/35 px-3 py-2 text-xs text-white placeholder-slate-400 ring-1 ring-white/10 focus:outline-none focus:ring-emerald-400/50"
          />
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as MemoryItem["category"])}
            aria-label="Memory category"
            className="rounded-xl bg-black/45 px-2.5 py-2 text-xs text-slate-200 ring-1 ring-white/10 focus:outline-none"
          >
            <option value="preference">Preference</option>
            <option value="goal">Goal</option>
            <option value="profile">Profile</option>
            <option value="context">Context</option>
          </select>
          <button
            type="submit"
            disabled={draft.trim().length < 2}
            className={`${vfHoverClass("primary")} inline-flex items-center gap-1 rounded-xl bg-emerald-400 px-3 py-2 text-xs font-semibold text-[#05100D] hover:bg-emerald-300 disabled:opacity-40 cursor-pointer`}
          >
            <Plus className="h-3.5 w-3.5" />
            Save
          </button>
        </form>

        {/* Approved Memories List */}
        <div className="mt-4 max-h-56 space-y-2 overflow-y-auto pr-1 vf-scroll">
          {items.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/10 px-4 py-6 text-center text-xs text-slate-400">
              No saved memories yet. VaaniFlow never stores personal facts without explicit approval.
            </div>
          ) : (
            items.map((item) => (
              <div
                key={item.id}
                className="flex items-start justify-between gap-2 rounded-xl bg-white/[0.04] px-3 py-2.5 ring-1 ring-white/[0.06]"
              >
                <div className="min-w-0">
                  <span className="inline-block rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-emerald-200">
                    {item.category}
                  </span>
                  <p className="mt-1 text-xs text-slate-100 break-words">
                    {item.content}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onDeleteMemory(item.id)}
                  aria-label="Delete memory item"
                  className={`${vfHoverClass("icon")} rounded-lg p-1.5 text-slate-400 hover:bg-amber-500/15 hover:text-amber-200 cursor-pointer`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>

        {/* Footer Wipe Control */}
        {items.length > 0 && (
          <div className="mt-4 flex items-center justify-between border-t border-white/[0.08] pt-3 text-xs">
            {confirmClear ? (
              <div className="flex w-full items-center justify-between gap-2">
                <span className="text-amber-200">Erase all approved memories?</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className={`${vfHoverClass("chip")} rounded-lg bg-white/10 px-2.5 py-1 text-slate-200 hover:bg-white/15 cursor-pointer`}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClearAll();
                      setConfirmClear(false);
                    }}
                    className={`${vfHoverClass("chip")} rounded-lg bg-amber-500 px-2.5 py-1 font-semibold text-[#060908] hover:bg-amber-400 cursor-pointer`}
                  >
                    Wipe All
                  </button>
                </div>
              </div>
            ) : (
              <>
                <span className="text-[11px] text-slate-400">
                  {items.length} approved {items.length === 1 ? "item" : "items"}
                </span>
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className={`${vfHoverClass("chip")} inline-flex items-center gap-1 rounded-lg bg-amber-500/12 px-2.5 py-1 text-amber-200 ring-1 ring-amber-400/25 hover:bg-amber-500/20 cursor-pointer`}
                >
                  <Trash2 className="h-3 w-3" />
                  Clear All Memory
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
