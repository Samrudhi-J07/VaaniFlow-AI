import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Crown,
  MessageSquare,
  Save,
  Server,
  ShieldAlert,
  Sliders,
  Users,
  X,
} from "lucide-react";
import type {
  AdminLimitsConfig,
  AdminOverviewResponse,
  UserProfile,
} from "../types/chat";
import {
  adminUpdateLimits,
  adminUpdateUserPlan,
  fetchAdminOverview,
} from "../services/api";

interface AdminDashboardModalProps {
  open: boolean;
  currentUser: UserProfile | null;
  onClose: () => void;
}

export const AdminDashboardModal: React.FC<AdminDashboardModalProps> = ({
  open,
  currentUser,
  onClose,
}) => {
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [limitsDraft, setLimitsDraft] = useState<AdminLimitsConfig | null>(null);
  const [loading, setLoading] = useState(false);
  const [savingLimits, setSavingLimits] = useState(false);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const isCreator = Boolean(
    currentUser && (currentUser.is_creator || currentUser.role === "creator")
  );

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchAdminOverview();
      setOverview(data);
      setLimitsDraft(data.limits);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load Creator Admin Dashboard."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open || !isCreator) return;
    setSuccessMsg(null);
    void loadOverview();
  }, [open, isCreator, loadOverview]);

  useEffect(() => {
    if (!open) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [open, onClose]);

  if (!open || !isCreator) return null;

  const handlePlanChange = async (
    targetUserId: string,
    nextPlan: "free" | "pro" | "ultra"
  ) => {
    setBusyUserId(targetUserId);
    setError(null);
    setSuccessMsg(null);
    try {
      const updated = await adminUpdateUserPlan(targetUserId, nextPlan);
      setOverview(updated);
      setSuccessMsg(`Updated user plan to ${nextPlan.toUpperCase()}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update user plan.");
    } finally {
      setBusyUserId(null);
    }
  };

  const handleSaveLimits = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!limitsDraft) return;
    setSavingLimits(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const updated = await adminUpdateLimits(limitsDraft);
      setOverview(updated);
      setLimitsDraft(updated.limits);
      setSuccessMsg("Platform usage limits saved and active immediately.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save platform limits.");
    } finally {
      setSavingLimits(false);
    }
  };

  const updateLimitField = (field: keyof AdminLimitsConfig, raw: string) => {
    const val = Math.max(0, Number.parseInt(raw || "0", 10) || 0);
    setLimitsDraft((prev) => (prev ? { ...prev, [field]: val } : prev));
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="VaaniFlow Creator Admin Dashboard"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-6 backdrop-blur-xl overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative my-auto w-full max-w-5xl rounded-3xl border border-emerald-300/25 bg-[#040B07]/96 shadow-[0_30px_90px_rgba(0,0,0,0.92),0_0_65px_rgba(16,185,129,0.18)] overflow-hidden text-slate-100">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-300/15 bg-gradient-to-r from-[#0A2215]/70 via-[#051009]/80 to-[#040B07] px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-300/45 bg-emerald-500/20 shadow-[0_0_24px_rgba(16,185,129,0.4)]">
              <Crown className="h-5 w-5 text-emerald-300" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-white">Creator Admin Console</h2>
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300/45 bg-emerald-500/20 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-emerald-200">
                  <Crown className="h-3 w-3 text-emerald-300" />
                  CREATOR • FREE FOREVER
                </span>
              </div>
              <p className="text-[11.5px] text-emerald-200/75">
                Owner RBAC console — manage users, tiers, quotas, and runtime diagnostics
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Admin Dashboard"
            className="vf-hover flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:text-white transition cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="max-h-[80vh] overflow-y-auto px-6 py-6 space-y-6">
          {error && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-400/35 bg-rose-950/45 px-4 py-2.5 text-xs text-rose-200">
              <ShieldAlert className="h-4 w-4 shrink-0 text-rose-300" />
              {error}
            </div>
          )}
          {successMsg && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-400/35 bg-emerald-950/50 px-4 py-2.5 text-xs text-emerald-200">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-300" />
              {successMsg}
            </div>
          )}

          {loading && !overview ? (
            <div className="py-12 text-center text-sm text-emerald-200/75">
              Loading platform metrics...
            </div>
          ) : overview ? (
            <>
              {/* Metrics Row */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div className="rounded-2xl border border-emerald-300/20 bg-[#07130C]/85 p-4">
                  <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-emerald-300/80">
                    <Users className="h-3.5 w-3.5" /> Registered Users
                  </div>
                  <div className="mt-2 text-2xl font-extrabold text-white">
                    {overview.total_users}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-400">
                    Pro: {overview.plan_counts.pro ?? 0} · Ultra: {overview.plan_counts.ultra ?? 0}
                  </div>
                </div>

                <div className="rounded-2xl border border-emerald-300/20 bg-[#07130C]/85 p-4">
                  <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-emerald-300/80">
                    <MessageSquare className="h-3.5 w-3.5" /> Conversations
                  </div>
                  <div className="mt-2 text-2xl font-extrabold text-white">
                    {overview.total_conversations}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-400">
                    {overview.total_messages} messages persisted
                  </div>
                </div>

                <div className="rounded-2xl border border-emerald-300/20 bg-[#07130C]/85 p-4">
                  <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-emerald-300/80">
                    <Activity className="h-3.5 w-3.5" /> Active AI Providers
                  </div>
                  <div className="mt-2 text-xs font-medium text-emerald-100 space-y-0.5">
                    <div>LLM: {overview.providers.llm}</div>
                    <div>STT: {overview.providers.stt}</div>
                    <div>Image: {overview.providers.image ?? "auto"}</div>
                  </div>
                </div>

                <div className="rounded-2xl border border-emerald-300/20 bg-[#07130C]/85 p-4">
                  <div className="flex items-center gap-2 text-[11px] uppercase tracking-wider text-emerald-300/80">
                    <Server className="h-3.5 w-3.5" /> Billing Gateway
                  </div>
                  <div className="mt-2 text-sm font-bold text-white">
                    {overview.razorpay_configured ? "Razorpay Live" : "Razorpay Unconfigured"}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-400">
                    Creator account exempt from billing
                  </div>
                </div>
              </div>

              {/* Manage Usage Limits */}
              {limitsDraft && (
                <form
                  onSubmit={handleSaveLimits}
                  className="rounded-2xl border border-emerald-300/20 bg-[#06110B]/85 p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-200/10 pb-3">
                    <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-200">
                      <Sliders className="h-4 w-4 text-emerald-400" />
                      Platform Usage Limits &amp; Quotas
                    </div>
                    <button
                      type="submit"
                      disabled={savingLimits}
                      className="vf-hover inline-flex items-center gap-1.5 rounded-lg bg-[#108A4E] hover:bg-[#14A15C] disabled:opacity-60 px-3.5 py-1.5 text-xs font-semibold text-white transition cursor-pointer"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {savingLimits ? "Saving..." : "Save Limits"}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-xs">
                    {(
                      [
                        ["guest_max_turns", "Guest Turns"],
                        ["free_daily_chat_limit", "Free Chat/Day"],
                        ["free_daily_image_limit", "Free Img/Day"],
                        ["pro_daily_chat_limit", "Pro Chat/Day"],
                        ["pro_daily_image_limit", "Pro Img/Day"],
                        ["ultra_daily_chat_limit", "Ultra Chat/Day"],
                        ["ultra_daily_image_limit", "Ultra Img/Day"],
                      ] as const
                    ).map(([field, label]) => (
                      <label key={field} className="block space-y-1">
                        <span className="text-[11px] text-slate-300">{label}</span>
                        <input
                          type="number"
                          min={0}
                          value={limitsDraft[field]}
                          onChange={(e) => updateLimitField(field, e.target.value)}
                          className="w-full rounded-lg border border-emerald-300/25 bg-black/50 px-2.5 py-1.5 text-xs text-white focus:border-emerald-400 outline-none"
                        />
                      </label>
                    ))}
                  </div>
                </form>
              )}

              {/* Manage Users & Plans */}
              <div className="rounded-2xl border border-emerald-200/15 bg-[#060E09]/90 overflow-hidden">
                <div className="flex items-center justify-between border-b border-emerald-200/10 px-5 py-3.5 text-xs font-semibold text-white">
                  <span className="inline-flex items-center gap-2">
                    <Users className="h-4 w-4 text-emerald-300" />
                    Users &amp; Tier Management ({overview.users.length})
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-white/[0.03] text-[11px] uppercase tracking-wider text-slate-400">
                      <tr>
                        <th className="px-4 py-2.5">User</th>
                        <th className="px-4 py-2.5">Role</th>
                        <th className="px-4 py-2.5">Today Usage</th>
                        <th className="px-4 py-2.5">Plan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5 text-slate-200">
                      {overview.users.map((u) => (
                        <tr key={u.id} className="hover:bg-white/[0.02]">
                          <td className="px-4 py-3">
                            <div className="font-semibold text-white">{u.name}</div>
                            <div className="text-[11px] text-slate-400">{u.email}</div>
                          </td>
                          <td className="px-4 py-3">
                            {u.role === "creator" ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300/45 bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-200">
                                <Crown className="h-3 w-3 text-emerald-300" />
                                CREATOR
                              </span>
                            ) : (
                              <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-slate-300">
                                User
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono text-[11px] text-slate-300">
                            {u.chat_turns_today} chats · {u.image_gens_today} imgs
                          </td>
                          <td className="px-4 py-3">
                            {u.role === "creator" ? (
                              <span className="text-[11px] font-semibold text-emerald-300">
                                Creator • Free Forever
                              </span>
                            ) : (
                              <select
                                aria-label={`Plan for ${u.email}`}
                                disabled={busyUserId === u.id}
                                value={u.plan}
                                onChange={(e) =>
                                  void handlePlanChange(
                                    u.id,
                                    e.target.value as "free" | "pro" | "ultra"
                                  )
                                }
                                className="rounded-lg border border-emerald-300/25 bg-[#0A160F] px-2.5 py-1 text-xs text-white outline-none focus:border-emerald-400"
                              >
                                <option value="free">Free</option>
                                <option value="pro">Pro</option>
                                <option value="ultra">Ultra</option>
                              </select>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
