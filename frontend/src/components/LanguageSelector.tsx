import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Globe } from "lucide-react";
import type { PreferredLanguage } from "../types/chat";
import { vfHoverClass } from "../utils/interactiveHover";

interface LanguageSelectorProps {
  value: PreferredLanguage;
  onChange: (lang: PreferredLanguage) => void;
  disabled?: boolean;
}

const OPTIONS: Array<{ code: PreferredLanguage; label: string; sub: string }> = [
  { code: "auto", label: "Auto", sub: "Detect EN / MR / HI" },
  { code: "mr", label: "मराठी", sub: "Marathi" },
  { code: "hi", label: "हिन्दी", sub: "Hindi" },
  { code: "en", label: "English", sub: "English" },
];

export function LanguageSelector({ value, onChange, disabled }: LanguageSelectorProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const current = OPTIONS.find((o) => o.code === value) ?? OPTIONS[0];

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Preferred response language: ${current.label}`}
        onClick={() => setOpen((v) => !v)}
        className={`${vfHoverClass("chip")} inline-flex items-center gap-2 rounded-full bg-[#0D1A17]/75 px-4 py-2 text-[13px] font-medium text-[#F4F7F5] ring-1 ring-[#F4F7F5]/14 backdrop-blur-xl hover:ring-emerald-400/40 cursor-pointer disabled:opacity-50 shadow-[0_8px_24px_rgba(0,0,0,0.35)]`}
      >
        <Globe className="h-4 w-4 text-emerald-300" />
        <span>{current.label}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 text-slate-400 transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Select response language"
          className="vf-hover-panel absolute left-1/2 mt-2 w-52 -translate-x-1/2 rounded-2xl border border-white/10 bg-[#0A1512]/95 p-2 shadow-2xl backdrop-blur-2xl z-50"
        >
          {OPTIONS.map((opt) => {
            const active = opt.code === value;
            return (
              <button
                key={opt.code}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => {
                  onChange(opt.code);
                  setOpen(false);
                }}
                className={`${vfHoverClass("nav")} flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left text-[13px] cursor-pointer ${
                  active
                    ? "bg-emerald-500/18 text-emerald-200 font-medium"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                <div>
                  <div className="leading-none">{opt.label}</div>
                  <div className="mt-1 text-[11px] text-slate-400">{opt.sub}</div>
                </div>
                {active && <Check className="h-4 w-4 text-emerald-300" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
