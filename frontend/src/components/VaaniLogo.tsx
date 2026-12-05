export function VaaniLogo({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-3 select-none">
      <div className="relative flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400/20 via-[#0B231D] to-[#050A09] ring-1 ring-emerald-400/30 shadow-[0_0_24px_rgba(16,185,129,0.22)]">
        <svg viewBox="0 0 28 28" fill="none" aria-hidden="true" className="h-5.5 w-5.5">
          <rect x="4" y="12" width="2.2" height="4" rx="1.1" fill="#6EE7B7" />
          <rect x="8.5" y="8" width="2.2" height="12" rx="1.1" fill="#34D399" />
          <rect x="13" y="4.5" width="2.4" height="19" rx="1.2" fill="#F4F7F5" />
          <rect x="17.8" y="8" width="2.2" height="12" rx="1.1" fill="#34D399" />
          <rect x="22" y="11" width="2.2" height="6" rx="1.1" fill="#E8DCC0" />
        </svg>
      </div>
      {!compact && (
        <div className="flex flex-col">
          <span className="text-base sm:text-lg font-semibold tracking-tight text-[#F4F7F5] leading-none">
            Vaani<span className="text-[#5EEAD4]">Flow</span>
          </span>
          <span className="mt-1 text-[10px] font-medium tracking-[0.14em] text-slate-400">
            Talk · Explore · Create
          </span>
        </div>
      )}
    </div>
  );
}
