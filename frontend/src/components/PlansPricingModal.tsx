import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  CreditCard,
  Crown,
  IndianRupee,
  Lock,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import type {
  BillingCycle,
  PlanCatalogItem,
  PlansCatalogResponse,
  SubscriptionOverviewResponse,
  UserPlan,
  UserProfile,
} from "../types/chat";
import {
  cancelUserSubscription,
  createCheckoutOrder,
  downgradeUserToFree,
  fetchPlansCatalog,
  fetchSubscriptionOverview,
  reportCheckoutFailure,
  resumeUserSubscription,
  verifyCheckoutPayment,
} from "../services/api";

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (event: string, cb: (resp: unknown) => void) => void;
    };
  }
}

interface PlansPricingModalProps {
  open: boolean;
  currentUser: UserProfile | null;
  onClose: () => void;
  onContinueFree: () => void;
  onRequireSignInForCheckout: (preferredPlan: "pro" | "ultra", cycle: BillingCycle) => void;
  onUserPlanSynced: (plan: UserPlan) => void;
  onOpenAdmin?: () => void;
}

type ModalTab = "plans" | "billing";

function loadRazorpayScript(): Promise<boolean> {
  if (typeof window !== "undefined" && window.Razorpay) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const existing = document.getElementById("razorpay-checkout-js");
    if (existing) {
      resolve(Boolean(window.Razorpay));
      return;
    }
    const script = document.createElement("script");
    script.id = "razorpay-checkout-js";
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

function formatDateShort(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export const PlansPricingModal: React.FC<PlansPricingModalProps> = ({
  open,
  currentUser,
  onClose,
  onContinueFree,
  onRequireSignInForCheckout,
  onUserPlanSynced,
  onOpenAdmin,
}) => {
  const [tab, setTab] = useState<ModalTab>("plans");
  const [billingCycle, setBillingCycle] = useState<BillingCycle>("monthly");
  const [catalog, setCatalog] = useState<PlansCatalogResponse | null>(null);
  const [subscription, setSubscription] = useState<SubscriptionOverviewResponse | null>(null);
  const [loading, setLoading] = useState(false);

  // Selected checkout confirmation target
  const [checkoutTarget, setCheckoutTarget] = useState<"pro" | "ultra" | null>(null);
  const [processingPayment, setProcessingPayment] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setFeedbackError(null);
    try {
      const cat = await fetchPlansCatalog();
      setCatalog(cat);
      if (currentUser) {
        const sub = await fetchSubscriptionOverview();
        setSubscription(sub);
        onUserPlanSynced(sub.plan);
      } else {
        setSubscription(null);
      }
    } catch (err) {
      setFeedbackError(
        err instanceof Error ? err.message : "Could not load pricing catalog."
      );
    } finally {
      setLoading(false);
    }
  }, [currentUser, onUserPlanSynced]);

  useEffect(() => {
    if (!open) return;
    setCheckoutTarget(null);
    setFeedbackError(null);
    setFeedbackSuccess(null);
    setTab("plans");
    void loadData();
  }, [open, loadData]);

  useEffect(() => {
    if (!open) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [open, onClose]);

  if (!open) return null;

  const isCreator = Boolean(
    currentUser?.is_creator ||
      currentUser?.role === "creator" ||
      subscription?.is_creator ||
      subscription?.role === "creator"
  );
  const activePlan: UserPlan = isCreator
    ? "creator"
    : subscription?.plan ?? currentUser?.plan ?? "free";

  const handleSelectPlanButton = async (planId: UserPlan) => {
    setFeedbackError(null);
    setFeedbackSuccess(null);
    if (isCreator || planId === "creator") {
      return;
    }
    if (planId === "free") {
      if (currentUser && activePlan !== "free") {
        setActionBusy(true);
        try {
          const updated = await downgradeUserToFree();
          setSubscription(updated);
          onUserPlanSynced(updated.plan);
          setFeedbackSuccess("Switched back to VaaniFlow Free plan cleanly.");
        } catch (err) {
          setFeedbackError(err instanceof Error ? err.message : "Could not switch plan.");
        } finally {
          setActionBusy(false);
        }
        return;
      }
      onContinueFree();
      onClose();
      return;
    }
    setCheckoutTarget(planId);
  };

  const handleProceedRazorpayCheckout = async () => {
    if (!checkoutTarget) return;
    setFeedbackError(null);
    setFeedbackSuccess(null);

    if (!currentUser) {
      onRequireSignInForCheckout(checkoutTarget, billingCycle);
      onClose();
      return;
    }

    setProcessingPayment(true);
    try {
      const order = await createCheckoutOrder({
        plan: checkoutTarget,
        billingCycle,
      });

      const loaded = await loadRazorpayScript();
      if (!loaded || !window.Razorpay) {
        setFeedbackError(
          "Could not load Razorpay Checkout SDK from checkout.razorpay.com. Check your internet connection or CSP."
        );
        setProcessingPayment(false);
        return;
      }

      const rzp = new window.Razorpay({
        key: order.razorpay_key_id,
        amount: order.amount_paise,
        currency: order.currency,
        name: "VaaniFlow AI",
        description: `VaaniFlow ${order.plan.toUpperCase()} (${order.billing_cycle})`,
        order_id: order.order_id,
        prefill: {
          name: order.user_name,
          email: order.user_email,
        },
        theme: {
          color: "#108A4E",
        },
        modal: {
          ondismiss: () => {
            setProcessingPayment(false);
            setFeedbackError("Payment cancelled before completion. No charge was verified.");
            void reportCheckoutFailure({
              razorpayOrderId: order.order_id,
              status: "cancelled",
              reason: "Checkout window dismissed by user",
            })
              .then(() => loadData())
              .catch(() => {});
          },
        },
        handler: async (response: {
          razorpay_order_id?: string;
          razorpay_payment_id?: string;
          razorpay_signature?: string;
        }) => {
          try {
            const verified = await verifyCheckoutPayment({
              razorpayOrderId: response.razorpay_order_id || order.order_id,
              razorpayPaymentId: response.razorpay_payment_id || "",
              razorpaySignature: response.razorpay_signature || "",
            });
            setSubscription(verified);
            onUserPlanSynced(verified.plan);
            setCheckoutTarget(null);
            setTab("billing");
            setFeedbackSuccess(
              `Payment verified! VaaniFlow ${verified.plan.toUpperCase()} (${verified.membership_type === "prepaid_fixed" ? "fixed-duration prepaid membership" : "active"}) is now active.`
            );
          } catch (err) {
            setFeedbackError(
              err instanceof Error
                ? err.message
                : "Server-side payment verification failed. Access was not unlocked."
            );
          } finally {
            setProcessingPayment(false);
          }
        },
      });

      rzp.on("payment.failed", (failureResp: unknown) => {
        const errPayload = (failureResp as { error?: { description?: string; reason?: string } })?.error;
        const reasonText =
          errPayload?.description ||
          errPayload?.reason ||
          "Payment failed inside Razorpay Checkout.";
        setProcessingPayment(false);
        setFeedbackError(`Payment failed: ${reasonText} Plan access was not changed.`);
        void reportCheckoutFailure({
          razorpayOrderId: order.order_id,
          status: "failed",
          reason: reasonText,
        })
          .then(() => loadData())
          .catch(() => {});
      });

      rzp.open();
    } catch (err) {
      setProcessingPayment(false);
      setFeedbackError(
        err instanceof Error
          ? err.message
          : "Unable to initiate Razorpay checkout order."
      );
    }
  };

  const handleCancelRenewal = async (immediate: boolean) => {
    setActionBusy(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);
    try {
      const updated = await cancelUserSubscription(immediate);
      setSubscription(updated);
      onUserPlanSynced(updated.plan);
      setFeedbackSuccess(
        immediate
          ? "Subscription canceled and returned to Free tier."
          : "Auto-renewal canceled cleanly. Your plan remains active until period end."
      );
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : "Could not cancel renewal.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleResumeRenewal = async () => {
    setActionBusy(true);
    setFeedbackError(null);
    setFeedbackSuccess(null);
    try {
      const updated = await resumeUserSubscription();
      setSubscription(updated);
      onUserPlanSynced(updated.plan);
      setFeedbackSuccess("Auto-renewal resumed cleanly.");
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : "Could not resume renewal.");
    } finally {
      setActionBusy(false);
    }
  };

  const plans: PlanCatalogItem[] = catalog?.plans ?? [];
  const selectedPlanObj = plans.find((p) => p.id === checkoutTarget) ?? null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="VaaniFlow Plans and Pricing"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/78 p-3 sm:p-6 backdrop-blur-xl overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="relative my-auto w-full max-w-5xl rounded-3xl border border-emerald-300/20 bg-[#050C08]/95 shadow-[0_30px_90px_rgba(0,0,0,0.9),0_0_60px_rgba(16,185,129,0.16)] overflow-hidden text-slate-100">
        {/* Ambient emerald top highlight */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 h-48 w-[75%] rounded-full blur-3xl opacity-35"
          style={{
            background: "radial-gradient(circle, rgba(16,185,129,0.55), transparent 70%)",
          }}
        />

        {/* Modal Header */}
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-3 border-b border-emerald-200/12 px-5 sm:px-8 py-4 sm:py-5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-emerald-400/35 bg-emerald-500/15 shadow-[0_0_20px_rgba(16,185,129,0.28)]">
              <Crown className="h-4.5 w-4.5 text-emerald-300" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-bold tracking-tight text-white">
                VaaniFlow Plans &amp; Pricing
              </h2>
              <p className="text-[11.5px] text-emerald-200/75">
                Transparent INR pricing · Server-verified India checkout via Razorpay
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {currentUser && (
              <div className="inline-flex rounded-full border border-emerald-200/15 bg-black/40 p-1 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setCheckoutTarget(null);
                    setTab("plans");
                  }}
                  className={`rounded-full px-3 py-1 font-medium transition cursor-pointer ${
                    tab === "plans"
                      ? "bg-[#108A4E] text-white shadow"
                      : "text-slate-300 hover:text-white"
                  }`}
                >
                  Plans
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCheckoutTarget(null);
                    setTab("billing");
                  }}
                  className={`rounded-full px-3 py-1 font-medium transition cursor-pointer ${
                    tab === "billing"
                      ? "bg-[#108A4E] text-white shadow"
                      : "text-slate-300 hover:text-white"
                  }`}
                >
                  Subscription &amp; Billing
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Plans and Pricing"
              className="vf-hover flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:text-white transition cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="relative z-10 max-h-[82vh] overflow-y-auto px-5 sm:px-8 py-6 space-y-6">
          {feedbackError && (
            <div className="flex items-start gap-2.5 rounded-xl border border-rose-400/35 bg-rose-950/45 px-4 py-3 text-xs text-rose-200">
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-300 mt-0.5" />
              <div className="leading-relaxed">{feedbackError}</div>
            </div>
          )}
          {feedbackSuccess && (
            <div className="flex items-start gap-2.5 rounded-xl border border-emerald-400/35 bg-emerald-950/50 px-4 py-3 text-xs text-emerald-200">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-300 mt-0.5" />
              <div className="leading-relaxed">{feedbackSuccess}</div>
            </div>
          )}

          {loading && !catalog ? (
            <div className="py-12 text-center text-sm text-emerald-200/75">
              Loading plans and verification status...
            </div>
          ) : checkoutTarget && selectedPlanObj && !isCreator ? (
            /* CHECKOUT CONFIRMATION FLOW */
            <div className="max-w-2xl mx-auto space-y-5">
              <button
                type="button"
                onClick={() => {
                  setCheckoutTarget(null);
                  setFeedbackError(null);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300 hover:text-emerald-200 transition cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back to all plans
              </button>

              <div className="rounded-2xl border border-emerald-300/25 bg-gradient-to-br from-[#0B1C13]/90 to-[#050C08]/95 p-6 space-y-5 shadow-[0_20px_50px_rgba(0,0,0,0.6)]">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-200/10 pb-4">
                  <div>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                      <CreditCard className="h-3 w-3" />
                      Order Confirmation
                    </span>
                    <h3 className="mt-2 text-xl font-bold text-white">
                      VaaniFlow {selectedPlanObj.name} —{" "}
                      {billingCycle === "yearly" ? "Yearly Billing" : "Monthly Billing"}
                    </h3>
                    <p className="text-xs text-slate-300/80 mt-0.5">
                      {selectedPlanObj.tagline}
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="flex items-center justify-end text-2xl font-extrabold text-white">
                      <IndianRupee className="h-5 w-5 text-emerald-300" />
                      {billingCycle === "yearly"
                        ? selectedPlanObj.yearly_price_inr
                        : selectedPlanObj.monthly_price_inr}
                    </div>
                    <span className="text-[11px] text-emerald-300/80">
                      {billingCycle === "yearly"
                        ? `Prepaid 365-day pass (Save ${selectedPlanObj.yearly_discount_percent}%)`
                        : "Prepaid 30-day fixed pass · No auto-debit"}
                    </span>
                  </div>
                </div>

                {/* Billing cycle quick switch inside checkout */}
                <div className="flex items-center justify-between rounded-xl border border-white/10 bg-black/35 px-4 py-2.5 text-xs">
                  <span className="text-slate-300">Billing Cycle</span>
                  <div className="inline-flex gap-1.5">
                    {(["monthly", "yearly"] as const).map((cycle) => (
                      <button
                        key={cycle}
                        type="button"
                        onClick={() => setBillingCycle(cycle)}
                        className={`rounded-lg px-2.5 py-1 font-medium transition cursor-pointer ${
                          billingCycle === cycle
                            ? "bg-[#108A4E] text-white"
                            : "bg-white/5 text-slate-300 hover:bg-white/10"
                        }`}
                      >
                        {cycle === "monthly" ? "Monthly" : "Yearly (-20%)"}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Included benefits summary */}
                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-emerald-100/85">
                  {selectedPlanObj.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2">
                      <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>

                {/* India Gateway Status / Honest Missing-Credentials Callout */}
                {!catalog?.razorpay_configured && (
                  <div className="rounded-xl border border-amber-300/30 bg-amber-950/25 p-4 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-amber-200">
                      <Lock className="h-4 w-4 text-amber-300" />
                      Razorpay Gateway Credentials Required on Backend
                    </div>
                    <p className="text-[11.5px] leading-relaxed text-amber-100/80">
                      This server does not have live payment credentials configured yet, so paid plans cannot be unlocked without verified payment:
                    </p>
                    <ul className="space-y-1 text-[11px] text-amber-100/75 list-disc pl-4">
                      {catalog?.integration_requirements.map((req) => (
                        <li key={req}>{req}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2">
                  <div className="flex items-center gap-2 text-[11px] text-slate-400">
                    <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0" />
                    <span>
                      UPI, RuPay/Visa/Mastercard &amp; NetBanking verified via server HMAC-SHA256
                    </span>
                  </div>

                  {currentUser ? (
                    <button
                      type="button"
                      disabled={processingPayment}
                      onClick={() => void handleProceedRazorpayCheckout()}
                      className="vf-hover inline-flex items-center justify-center gap-2 rounded-xl bg-[#108A4E] hover:bg-[#14A15C] disabled:opacity-60 px-5 py-2.5 text-xs font-semibold text-white shadow-[0_8px_24px_rgba(16,138,78,0.35)] transition cursor-pointer whitespace-nowrap"
                    >
                      <Zap className="h-3.5 w-3.5" />
                      {processingPayment
                        ? "Preparing Order..."
                        : catalog?.razorpay_configured
                          ? `Pay ₹${
                              billingCycle === "yearly"
                                ? selectedPlanObj.yearly_price_inr
                                : selectedPlanObj.monthly_price_inr
                            } with Razorpay`
                          : "Attempt Checkout (Check Server Setup)"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        onRequireSignInForCheckout(checkoutTarget, billingCycle);
                        onClose();
                      }}
                      className="vf-hover inline-flex items-center justify-center gap-2 rounded-xl bg-[#108A4E] hover:bg-[#14A15C] px-5 py-2.5 text-xs font-semibold text-white shadow-[0_8px_24px_rgba(16,138,78,0.35)] transition cursor-pointer whitespace-nowrap"
                    >
                      Sign In / Create Account to Checkout
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : tab === "billing" && currentUser ? (
            /* SUBSCRIPTION STATUS, DAILY QUOTAS & BILLING HISTORY */
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Active Subscription Card */}
                <div className="rounded-2xl border border-emerald-300/20 bg-[#07130C]/80 p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wider text-emerald-300/80">
                      Subscription Status
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold uppercase ${
                        subscription?.status === "active"
                          ? "bg-emerald-500/20 text-emerald-200 border border-emerald-400/30"
                          : subscription?.status === "expired" || subscription?.status === "halted"
                            ? "bg-rose-500/20 text-rose-200 border border-rose-400/30"
                            : "bg-amber-400/20 text-amber-200 border border-amber-300/30"
                      }`}
                    >
                      {subscription?.cancel_at_period_end
                        ? "Cancels at Period End"
                        : subscription?.status ?? "active"}
                    </span>
                  </div>

                  <div className="flex items-baseline justify-between">
                    <div className="text-2xl font-bold text-white capitalize">
                      {isCreator ? "CREATOR • FREE FOREVER" : `${activePlan} Plan`}
                    </div>
                    <div className="text-xs text-slate-400 capitalize">
                      {isCreator
                        ? "Lifetime"
                        : subscription?.membership_type === "prepaid_fixed"
                          ? `${subscription?.billing_cycle ?? "monthly"} · Fixed Prepaid`
                          : `${subscription?.billing_cycle ?? "monthly"} cycle`}
                    </div>
                  </div>

                  <div className="text-xs text-slate-300/80 space-y-1">
                    {isCreator ? (
                      <>
                        <div className="text-emerald-200 font-medium">
                          ₹0 — Lifetime · All Pro &amp; Ultra features unlocked
                        </div>
                        <div className="text-slate-400">
                          Platform owner privileges verified on server.
                        </div>
                      </>
                    ) : (
                      <>
                        <div>
                          Period start: {formatDateShort(subscription?.current_period_start)}
                        </div>
                        <div>
                          Valid until / Expiry: {formatDateShort(subscription?.current_period_end)}
                        </div>
                        {subscription?.membership_type === "prepaid_fixed" && (
                          <div className="text-[11px] text-emerald-300/80">
                            Fixed-duration prepaid membership ({subscription.billing_cycle === "yearly" ? "365 days" : "30 days"}). Automatically reverts to Free on expiry unless renewed.
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  {isCreator ? (
                    <div className="flex flex-wrap gap-2 pt-2">
                      {onOpenAdmin && (
                        <button
                          type="button"
                          onClick={onOpenAdmin}
                          className="vf-hover inline-flex items-center gap-1.5 rounded-lg bg-[#108A4E] hover:bg-[#14A15C] px-3.5 py-1.5 text-xs font-semibold text-white transition cursor-pointer"
                        >
                          <Crown className="h-3.5 w-3.5" />
                          Open Admin Dashboard
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-wrap gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => setTab("plans")}
                        className="vf-hover rounded-lg bg-[#108A4E] hover:bg-[#14A15C] px-3.5 py-1.5 text-xs font-semibold text-white transition cursor-pointer"
                      >
                        {activePlan === "free" ? "Upgrade Plan" : "Change Plan"}
                      </button>

                      {activePlan !== "free" && !subscription?.cancel_at_period_end && (
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => void handleCancelRenewal(false)}
                          className="rounded-lg border border-rose-400/30 bg-rose-950/30 hover:bg-rose-900/40 px-3 py-1.5 text-xs font-medium text-rose-200 transition cursor-pointer"
                        >
                          Cancel Renewal
                        </button>
                      )}

                      {activePlan !== "free" && subscription?.cancel_at_period_end && (
                        <button
                          type="button"
                          disabled={actionBusy}
                          onClick={() => void handleResumeRenewal()}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/35 bg-emerald-950/40 px-3 py-1.5 text-xs font-medium text-emerald-200 transition cursor-pointer"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Resume Renewal
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Live Daily Quota Meters */}
                <div className="rounded-2xl border border-emerald-300/20 bg-[#07130C]/80 p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wider text-emerald-300/80">
                      Daily Usage Quotas ({subscription?.usage.usage_date ?? "Today"})
                    </span>
                  </div>

                  {/* Chat usage */}
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-200">AI Chat &amp; Voice Turns</span>
                      <span className="font-mono text-emerald-300">
                        {subscription?.usage.chat_turns_used ?? 0} /{" "}
                        {isCreator ? "Unlimited" : (subscription?.usage.chat_turns_limit ?? 15)}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-300 transition-all"
                        style={{
                          width: `${
                            isCreator
                              ? 100
                              : Math.min(
                                  100,
                                  Math.round(
                                    ((subscription?.usage.chat_turns_used ?? 0) /
                                      Math.max(1, subscription?.usage.chat_turns_limit ?? 15)) *
                                      100
                                  )
                                )
                          }%`,
                        }}
                      />
                    </div>
                  </div>

                  {/* Image gen usage */}
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-200">AI Image Generations</span>
                      <span className="font-mono text-emerald-300">
                        {subscription?.usage.image_gens_used ?? 0} /{" "}
                        {isCreator ? "Unlimited" : (subscription?.usage.image_gens_limit ?? 3)}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-300 transition-all"
                        style={{
                          width: `${
                            isCreator
                              ? 100
                              : Math.min(
                                  100,
                                  Math.round(
                                    ((subscription?.usage.image_gens_used ?? 0) /
                                      Math.max(1, subscription?.usage.image_gens_limit ?? 3)) *
                                      100
                                  )
                                )
                          }%`,
                        }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Billing History Table */}
              <div className="rounded-2xl border border-emerald-200/12 bg-[#060E09]/85 overflow-hidden">
                <div className="flex items-center gap-2 border-b border-emerald-200/10 px-5 py-3.5 text-xs font-semibold text-white">
                  <Receipt className="h-4 w-4 text-emerald-300" />
                  Billing &amp; Invoice History
                </div>
                {!subscription?.billing_history?.length ? (
                  <div className="px-5 py-8 text-center text-xs text-slate-400">
                    No billing transactions yet. Verified Razorpay invoices appear here automatically.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-white/[0.03] text-[11px] uppercase tracking-wider text-slate-400">
                        <tr>
                          <th className="px-4 py-2.5">Date</th>
                          <th className="px-4 py-2.5">Plan</th>
                          <th className="px-4 py-2.5">Amount</th>
                          <th className="px-4 py-2.5">Order ID</th>
                          <th className="px-4 py-2.5">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5 text-slate-200">
                        {subscription.billing_history.map((item) => (
                          <tr key={item.id}>
                            <td className="px-4 py-2.5">{formatDateShort(item.created_at)}</td>
                            <td className="px-4 py-2.5 capitalize">
                              {item.plan} ({item.billing_cycle})
                            </td>
                            <td className="px-4 py-2.5 font-mono">₹{item.amount_inr}</td>
                            <td className="px-4 py-2.5 font-mono text-[11px] text-slate-400">
                              {item.razorpay_order_id}
                            </td>
                            <td className="px-4 py-2.5">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                  item.status === "paid"
                                    ? "bg-emerald-500/20 text-emerald-200"
                                    : item.status === "failed"
                                      ? "bg-rose-500/20 text-rose-200"
                                      : item.status === "cancelled"
                                        ? "bg-slate-500/25 text-slate-300"
                                        : "bg-amber-500/20 text-amber-200"
                                }`}
                                title={item.failure_reason ?? undefined}
                              >
                                {item.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* PLANS GRID + MONTHLY/YEARLY TOGGLE + FEATURE COMPARISON TABLE */
            <>
              {isCreator ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-300/45 bg-gradient-to-r from-emerald-900/50 via-[#0A2114]/80 to-[#06120B]/90 px-5 py-4 shadow-[0_0_30px_rgba(16,185,129,0.2)]">
                  <div className="flex items-center gap-3">
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-emerald-300/40 bg-emerald-500/20">
                      <Crown className="h-5 w-5 text-emerald-300" />
                    </span>
                    <div>
                      <div className="text-xs font-bold tracking-wider text-emerald-200">
                        CREATOR • FREE FOREVER
                      </div>
                      <p className="text-[11.5px] text-emerald-100/80">
                        All Pro &amp; Ultra capabilities are permanently unlocked with zero subscription charges.
                      </p>
                    </div>
                  </div>
                  {onOpenAdmin && (
                    <button
                      type="button"
                      onClick={onOpenAdmin}
                      className="vf-hover rounded-xl bg-[#108A4E] hover:bg-[#14A15C] px-4 py-2 text-xs font-semibold text-white shadow transition cursor-pointer"
                    >
                      Open Admin Dashboard
                    </button>
                  )}
                </div>
              ) : (
                /* Billing Cycle Toggle (hidden for Creator) */
                <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
                  <div className="text-xs text-slate-300">
                    Choose the capacity that matches your daily voice, search, and AI image workflow.
                  </div>
                  <div className="inline-flex items-center gap-1 rounded-full border border-emerald-300/25 bg-[#08150D]/90 p-1">
                    <button
                      type="button"
                      onClick={() => setBillingCycle("monthly")}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                        billingCycle === "monthly"
                          ? "bg-[#108A4E] text-white shadow"
                          : "text-slate-300 hover:text-white"
                      }`}
                    >
                      Monthly
                    </button>
                    <button
                      type="button"
                      onClick={() => setBillingCycle("yearly")}
                      className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                        billingCycle === "yearly"
                          ? "bg-[#108A4E] text-white shadow"
                          : "text-slate-300 hover:text-white"
                      }`}
                    >
                      Yearly
                      <span className="rounded-full bg-emerald-200/20 border border-emerald-200/35 px-1.5 py-0.5 text-[10px] text-emerald-200">
                        Save 20%
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {/* Three Standard Tier Cards (Free, Pro, Ultra) */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
                {plans
                  .filter((p) => !p.is_creator_edition && p.id !== "creator")
                  .map((plan) => {
                    const isCurrent = Boolean(!isCreator && currentUser && activePlan === plan.id);
                    const displayPrice =
                      plan.monthly_price_inr === 0
                        ? 0
                        : billingCycle === "yearly"
                          ? Math.round(plan.yearly_price_inr / 12)
                          : plan.monthly_price_inr;

                    return (
                      <div
                        key={plan.id}
                        className={`vf-hover relative flex flex-col justify-between rounded-2xl p-6 transition-all duration-300 ${
                          plan.recommended
                            ? "border border-emerald-300/45 bg-gradient-to-b from-[#0E2819]/90 via-[#08160E]/92 to-[#050C08]/96 shadow-[0_20px_50px_rgba(16,185,129,0.22)] md:-translate-y-1"
                            : "border border-emerald-200/15 bg-[#07110B]/80 hover:border-emerald-300/35"
                        }`}
                      >
                        {plan.recommended && (
                          <div className="absolute -top-3 right-5 inline-flex items-center gap-1 rounded-full border border-emerald-200/40 bg-[#108A4E] px-3 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white shadow-lg">
                            <Sparkles className="h-3 w-3" />
                            Recommended
                          </div>
                        )}

                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="text-lg font-bold text-white">{plan.name}</h3>
                            {isCurrent && (
                              <span className="rounded-full border border-emerald-300/35 bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-200">
                                Current
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-[12px] text-slate-300/75 min-h-[34px]">
                            {plan.tagline}
                          </p>

                          <div className="mt-4 flex items-baseline gap-1">
                            <span className="text-3xl font-extrabold text-white">
                              ₹{displayPrice}
                            </span>
                            <span className="text-xs text-slate-400">/month</span>
                          </div>
                          {plan.monthly_price_inr > 0 && billingCycle === "yearly" ? (
                            <div className="mt-1 text-[11px] text-emerald-300/90 font-medium">
                              ₹{plan.yearly_price_inr} billed annually (save ₹
                              {plan.monthly_price_inr * 12 - plan.yearly_price_inr})
                            </div>
                          ) : (
                            <div className="mt-1 text-[11px] text-slate-400/80">
                              {plan.id === "free" ? "No card required" : "Billed monthly in INR"}
                            </div>
                          )}

                          <ul className="mt-5 space-y-2.5 text-xs text-slate-200/90">
                            {plan.features.map((feat) => (
                              <li key={feat} className="flex items-start gap-2">
                                <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400 mt-0.5" />
                                <span>{feat}</span>
                              </li>
                            ))}
                          </ul>
                        </div>

                        {!isCreator && (
                          <button
                            type="button"
                            disabled={actionBusy || (isCurrent && plan.id !== "free")}
                            onClick={() => void handleSelectPlanButton(plan.id)}
                            className={`vf-hover mt-6 w-full rounded-xl py-2.5 text-xs font-semibold transition cursor-pointer disabled:opacity-55 ${
                              plan.recommended
                                ? "bg-[#108A4E] hover:bg-[#14A15C] text-white shadow-[0_8px_22px_rgba(16,138,78,0.4)]"
                                : plan.id === "ultra"
                                  ? "border border-emerald-300/35 bg-emerald-950/60 hover:bg-emerald-900/60 text-emerald-100"
                                  : "border border-white/15 bg-white/5 hover:bg-white/10 text-slate-100"
                            }`}
                          >
                            {isCurrent && plan.id !== "free" ? "Current Plan" : plan.cta_label}
                          </button>
                        )}
                      </div>
                    );
                  })}
              </div>

              {/* Special Creator Edition Card */}
              <div className="vf-hover relative rounded-2xl border border-emerald-300/40 bg-gradient-to-r from-[#0C2718]/90 via-[#07160E]/92 to-[#040A06]/96 p-5 sm:p-6 shadow-[0_18px_45px_rgba(16,185,129,0.16)]">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300/45 bg-emerald-500/20 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-emerald-200">
                        <Crown className="h-3.5 w-3.5 text-emerald-300" />
                        Creator Edition
                      </span>
                      <span className="text-xs font-semibold text-emerald-300">
                        All Features Unlocked
                      </span>
                    </div>
                    <div className="text-xl font-extrabold text-white">
                      ₹0 — Lifetime
                    </div>
                    <p className="text-xs text-slate-300/85">
                      Reserved for the platform owner · Unlimited Pro &amp; Ultra AI capabilities, platform limit controls &amp; Admin Dashboard.
                    </p>
                  </div>

                  <div className="shrink-0">
                    {isCreator ? (
                      <span className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300/45 bg-[#108A4E]/35 px-4 py-2 text-xs font-bold text-emerald-100">
                        <CheckCircle2 className="h-4 w-4 text-emerald-300" />
                        CREATOR • FREE FOREVER
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200/20 bg-black/45 px-4 py-2 text-xs font-medium text-slate-300">
                        <Lock className="h-3.5 w-3.5 text-emerald-400" />
                        Reserved for Owner
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Feature Comparison Table */}
              <div className="rounded-2xl border border-emerald-200/14 bg-[#060E09]/85 overflow-hidden">
                <div className="border-b border-emerald-200/10 px-5 py-3.5 text-xs font-semibold uppercase tracking-wider text-emerald-200/90">
                  Feature Comparison
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-white/[0.03] text-[11px] uppercase tracking-wider text-slate-400">
                      <tr>
                        <th className="px-5 py-3">Capability</th>
                        <th className="px-4 py-3">Free</th>
                        <th className="px-4 py-3 text-emerald-300">Pro</th>
                        <th className="px-4 py-3 text-teal-200">Ultra</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {(catalog?.comparison ?? []).map((row) => (
                        <tr key={row.feature} className="hover:bg-white/[0.02] transition">
                          <td className="px-5 py-3 font-medium text-white">
                            {row.feature}
                          </td>
                          <td className="px-4 py-3 text-slate-300">{row.free}</td>
                          <td className="px-4 py-3 text-emerald-200 font-medium">
                            {row.pro}
                          </td>
                          <td className="px-4 py-3 text-teal-100 font-medium">
                            {row.ultra}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
