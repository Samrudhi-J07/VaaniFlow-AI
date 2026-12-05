import React, { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  CreditCard,
  Crown,
  LogIn,
  LogOut,
  Shield,
  Sparkles,
  User,
} from "lucide-react";
import type { GuestStatusResponse, UserProfile } from "../types/chat";

interface AccountMenuProps {
  user: UserProfile | null;
  isGuest: boolean;
  guestStatus: GuestStatusResponse | null;
  onOpenAuthGateway: (mode?: "signin" | "signup") => void;
  onOpenPlans: () => void;
  onOpenAdmin: () => void;
  onSignOut: () => Promise<void>;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "VF";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export const AccountMenu: React.FC<AccountMenuProps> = ({
  user,
  isGuest,
  guestStatus,
  onOpenAuthGateway,
  onOpenPlans,
  onOpenAdmin,
  onSignOut,
}) => {
  const [open, setOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onOutside);
    return () => window.removeEventListener("mousedown", onOutside);
  }, []);

  if (!user && !isGuest) {
    return (
      <button
        type="button"
        onClick={() => onOpenAuthGateway("signin")}
        className="vf-hover inline-flex items-center gap-1.5 rounded-full border border-emerald-300/25 bg-emerald-950/55 px-3 py-1.5 text-xs font-medium text-emerald-100 hover:border-emerald-300/45 transition cursor-pointer"
      >
        <LogIn className="h-3.5 w-3.5 text-emerald-300" />
        Sign In
      </button>
    );
  }

  if (isGuest && !user) {
    const remaining = guestStatus?.remaining_turns ?? 5;
    const maxTurns = guestStatus?.max_turns ?? 5;
    return (
      <div ref={containerRef} className="relative">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="vf-hover inline-flex items-center gap-2 rounded-full border border-amber-300/30 bg-[#0A1410]/80 px-2.5 py-1 text-xs text-emerald-100 hover:border-emerald-300/45 transition cursor-pointer"
          title="Guest session status & account options"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-amber-400/20 border border-amber-300/35 text-amber-200">
            <User className="h-3.5 w-3.5" />
          </span>
          <span className="hidden sm:inline font-medium">
            Guest · {remaining}/{maxTurns} left
          </span>
          <ChevronDown className="h-3 w-3 text-slate-400" />
        </button>

        {open && (
          <div className="absolute right-0 mt-2 w-72 rounded-2xl border border-emerald-300/20 bg-[#070E0A]/95 p-4 shadow-[0_18px_50px_rgba(0,0,0,0.75)] backdrop-blur-xl z-50">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white">Guest Preview</span>
              <span className="rounded-full border border-amber-300/30 bg-amber-400/15 px-2 py-0.5 text-[10px] font-medium text-amber-200">
                {remaining} of {maxTurns} turns left
              </span>
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-slate-300/80">
              Sign in for saved history, personal memory, and daily AI image generation — or view Pro &amp; Ultra plans.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenAuthGateway("signin");
                }}
                className="vf-hover rounded-lg bg-[#108A4E] hover:bg-[#14A15C] px-3 py-1.5 text-xs font-semibold text-white transition cursor-pointer"
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenAuthGateway("signup");
                }}
                className="vf-hover rounded-lg border border-emerald-300/25 bg-white/5 hover:bg-white/10 px-3 py-1.5 text-xs font-semibold text-emerald-100 transition cursor-pointer"
              >
                Sign Up
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenPlans();
              }}
              className="vf-hover mt-2 w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-400/25 bg-emerald-950/50 px-3 py-1.5 text-[11px] font-medium text-emerald-200 transition cursor-pointer"
            >
              <Crown className="h-3 w-3 text-amber-300" />
              View Plans &amp; Pricing
            </button>
          </div>
        )}
      </div>
    );
  }

  if (!user) return null;

  const isCreator = Boolean(user.is_creator || user.role === "creator");
  const isPro = user.plan === "pro";
  const isUltra = user.plan === "ultra";

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`vf-hover inline-flex items-center gap-2 rounded-full pl-1 pr-2.5 py-1 text-xs text-slate-100 transition cursor-pointer ${
          isCreator
            ? "border border-emerald-300/50 bg-[#0A2014]/90 shadow-[0_0_20px_rgba(16,185,129,0.28)]"
            : "border border-emerald-300/25 bg-[#09130E]/85 hover:border-emerald-300/50"
        }`}
        aria-label="Account profile menu"
      >
        {user.avatar_url && !avatarFailed ? (
          <img
            src={user.avatar_url}
            alt={user.name}
            onError={() => setAvatarFailed(true)}
            className="h-6 w-6 rounded-full object-cover border border-emerald-300/35"
          />
        ) : (
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-gradient-to-br from-emerald-500 to-teal-700 text-[10px] font-bold text-white border border-emerald-200/30">
            {getInitials(user.name)}
          </span>
        )}
        <span className="hidden md:inline max-w-[110px] truncate font-medium">
          {user.name}
        </span>
        {isCreator ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/25 border border-emerald-300/45 px-2 py-0.5 text-[9.5px] font-bold text-emerald-200 tracking-wider">
            <Crown className="h-2.5 w-2.5 text-emerald-300" />
            CREATOR
          </span>
        ) : (isPro || isUltra) && (
          <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500/20 border border-emerald-300/35 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-200 uppercase">
            <Crown className="h-2.5 w-2.5 text-amber-300" />
            {user.plan}
          </span>
        )}
        <ChevronDown className="h-3 w-3 text-slate-400" />
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-76 rounded-2xl border border-emerald-300/20 bg-[#070E0A]/95 p-4 shadow-[0_18px_50px_rgba(0,0,0,0.75)] backdrop-blur-xl z-50 space-y-3">
          <div className="flex items-center gap-3">
            {user.avatar_url && !avatarFailed ? (
              <img
                src={user.avatar_url}
                alt={user.name}
                onError={() => setAvatarFailed(true)}
                className="h-10 w-10 rounded-full object-cover border border-emerald-300/35"
              />
            ) : (
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-emerald-500 to-teal-700 text-xs font-bold text-white border border-emerald-200/30">
                {getInitials(user.name)}
              </span>
            )}
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white truncate">
                {user.name}
              </div>
              <div className="text-[11px] text-slate-400 truncate">{user.email}</div>
            </div>
          </div>

          {isCreator ? (
            <div className="rounded-xl border border-emerald-300/40 bg-gradient-to-br from-emerald-900/45 to-emerald-950/60 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold tracking-wider text-emerald-200">
                  <Crown className="h-3.5 w-3.5 text-emerald-300" />
                  CREATOR • FREE FOREVER
                </span>
              </div>
              <p className="text-[11px] text-emerald-100/80">
                All Pro &amp; Ultra features unlocked permanently with zero billing charges.
              </p>
              <div className="grid grid-cols-1 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenAdmin();
                  }}
                  className="vf-hover w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#108A4E] hover:bg-[#14A15C] px-3 py-1.5 text-[11px] font-semibold text-white shadow transition cursor-pointer"
                >
                  <Shield className="h-3.5 w-3.5" />
                  Admin Dashboard
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenPlans();
                  }}
                  className="vf-hover w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-300/25 bg-white/5 hover:bg-emerald-500/20 px-3 py-1.5 text-[11px] font-semibold text-emerald-100 transition cursor-pointer"
                >
                  <Crown className="h-3.5 w-3.5 text-emerald-300" />
                  Creator Edition Overview
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-emerald-300/15 bg-emerald-950/35 p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-300">Current Tier</span>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 border border-emerald-400/30 px-2 py-0.5 font-semibold text-emerald-200 capitalize">
                  {isPro || isUltra ? (
                    <Crown className="h-3 w-3 text-amber-300" />
                  ) : (
                    <Sparkles className="h-3 w-3" />
                  )}
                  {user.plan} Plan
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenPlans();
                }}
                className="vf-hover w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-300/25 bg-white/5 hover:bg-emerald-500/20 px-3 py-1.5 text-[11px] font-semibold text-emerald-100 transition cursor-pointer"
              >
                <CreditCard className="h-3.5 w-3.5 text-emerald-300" />
                Plans, Usage &amp; Billing
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={async () => {
              setOpen(false);
              await onSignOut();
            }}
            className="vf-hover w-full inline-flex items-center justify-center gap-2 rounded-lg border border-rose-400/25 bg-rose-950/30 hover:bg-rose-900/40 px-3 py-2 text-xs font-semibold text-rose-200 transition cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      )}
    </div>
  );
};
