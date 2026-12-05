import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Crown,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Wand2,
} from "lucide-react";
import type {
  AuthConfigResponse,
  AuthResponse,
  HumanChallengeResponse,
} from "../types/chat";
import {
  confirmPasswordReset,
  fetchAuthConfig,
  fetchHealth,
  fetchHumanChallenge,
  loginUser,
  loginWithGoogle,
  registerUser,
  requestPasswordReset,
} from "../services/api";

type AuthMode = "signup" | "signin" | "forgot";

interface AuthGatewayPageProps {
  initialMode?: AuthMode;
  notice?: string | null;
  onAuthSuccess: (auth: AuthResponse) => void;
  onContinueAsGuest: () => void;
  onOpenPlans: () => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (cfg: {
            client_id: string;
            callback: (resp: { credential?: string }) => void;
          }) => void;
          prompt: () => void;
          renderButton: (el: HTMLElement, options: Record<string, unknown>) => void;
        };
      };
    };
  }
}

export const AuthGatewayPage: React.FC<AuthGatewayPageProps> = ({
  initialMode = "signup",
  notice = null,
  onAuthSuccess,
  onContinueAsGuest,
  onOpenPlans,
}) => {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [repeatPassword, setRepeatPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  // Forgot / reset password
  const [resetStage, setResetStage] = useState<"request" | "confirm">("request");
  const [resetCode, setResetCode] = useState("");
  const [devResetHint, setDevResetHint] = useState<string | null>(null);

  // Optional human verification
  const [humanCheckEnabled, setHumanCheckEnabled] = useState(false);
  const [challenge, setChallenge] = useState<HumanChallengeResponse | null>(null);
  const [challengeAnswer, setChallengeAnswer] = useState("");
  const [loadingChallenge, setLoadingChallenge] = useState(false);

  // Config & Google GIS state
  const [authConfig, setAuthConfig] = useState<AuthConfigResponse>({
    google_enabled: false,
    google_client_id: "",
    guest_max_turns: 5,
  });

  // Request feedback
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(notice);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    setInfoMessage(notice);
  }, [notice]);

  useEffect(() => {
    let active = true;
    // Wake backend proactively (helps Render free tier cold start on first visit)
    void fetchHealth().catch(() => undefined);
    fetchAuthConfig()
      .then((cfg) => {
        if (!active) return;
        setAuthConfig(cfg);
      })
      .catch(() => {
        // Non-blocking fallback defaults
      });
    return () => {
      active = false;
    };
  }, []);

  // Load Google Identity Services script only if backend has GOOGLE_CLIENT_ID configured
  useEffect(() => {
    if (!authConfig.google_enabled || !authConfig.google_client_id) return;
    if (document.getElementById("vaani-google-gsi")) return;

    const script = document.createElement("script");
    script.id = "vaani-google-gsi";
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.onload = () => {
      window.google?.accounts?.id?.initialize({
        client_id: authConfig.google_client_id,
        callback: async (resp) => {
          if (!resp.credential) return;
          setSubmitting(true);
          setError(null);
          try {
            const auth = await loginWithGoogle({
              credential: resp.credential,
              challengeId: humanCheckEnabled ? challenge?.challenge_id : undefined,
              challengeToken: humanCheckEnabled ? challenge?.challenge_token : undefined,
              challengeAnswer: humanCheckEnabled ? challengeAnswer : undefined,
            });
            onAuthSuccess(auth);
          } catch (err) {
            setError(err instanceof Error ? err.message : "Google sign-in failed.");
          } finally {
            setSubmitting(false);
          }
        },
      });
    };
    document.head.appendChild(script);
  }, [
    authConfig.google_enabled,
    authConfig.google_client_id,
    humanCheckEnabled,
    challenge?.challenge_token,
    challengeAnswer,
    onAuthSuccess,
  ]);

  const loadNewChallenge = async () => {
    setLoadingChallenge(true);
    try {
      const next = await fetchHumanChallenge();
      setChallenge(next);
      setChallengeAnswer("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load verification check.");
    } finally {
      setLoadingChallenge(false);
    }
  };

  const handleToggleHumanCheck = async (checked: boolean) => {
    setHumanCheckEnabled(checked);
    setError(null);
    if (checked) {
      await loadNewChallenge();
    } else {
      setChallenge(null);
      setChallengeAnswer("");
    }
  };

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setError(null);
    setInfoMessage(null);
    setResetStage("request");
    setDevResetHint(null);
  };

  const handleGoogleCircleClick = () => {
    setError(null);
    if (!authConfig.google_enabled || !authConfig.google_client_id) {
      setInfoMessage(
        "Google Sign-In requires GOOGLE_CLIENT_ID in backend/.env. Use Email/Password or Guest Mode meanwhile."
      );
      return;
    }
    if (humanCheckEnabled && (!challenge || !challengeAnswer.trim())) {
      setError("Complete the optional human verification answer first.");
      return;
    }
    if (window.google?.accounts?.id) {
      window.google.accounts.id.prompt();
    } else {
      setInfoMessage("Google Sign-In script is still loading. Try again in a moment.");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);

    if (mode !== "forgot" && humanCheckEnabled) {
      if (!challenge?.challenge_token || !challengeAnswer.trim()) {
        setError("Please answer the human verification check or uncheck it.");
        return;
      }
    }

    if (mode === "signup") {
      if (name.trim().length < 2) {
        setError("Please enter your name (at least 2 characters).");
        return;
      }
      if (!email.includes("@")) {
        setError("Please enter a valid email address.");
        return;
      }
      if (password.length < 6) {
        setError("Password must be at least 6 characters.");
        return;
      }
      if (password !== repeatPassword) {
        setError("Passwords do not match.");
        return;
      }
      setSubmitting(true);
      try {
        const auth = await registerUser({
          name: name.trim(),
          email: email.trim(),
          password,
          challengeId: humanCheckEnabled ? challenge?.challenge_id : undefined,
          challengeToken: humanCheckEnabled ? challenge?.challenge_token : undefined,
          challengeAnswer: humanCheckEnabled ? challengeAnswer.trim() : undefined,
        });
        onAuthSuccess(auth);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not create account.");
        if (humanCheckEnabled) void loadNewChallenge();
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (mode === "signin") {
      if (!email.includes("@") || !password) {
        setError("Enter both your email and password.");
        return;
      }
      setSubmitting(true);
      try {
        const auth = await loginUser({
          email: email.trim(),
          password,
          challengeId: humanCheckEnabled ? challenge?.challenge_id : undefined,
          challengeToken: humanCheckEnabled ? challenge?.challenge_token : undefined,
          challengeAnswer: humanCheckEnabled ? challengeAnswer.trim() : undefined,
        });
        onAuthSuccess(auth);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Sign in failed.");
        if (humanCheckEnabled) void loadNewChallenge();
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Forgot / Reset password
    if (resetStage === "request") {
      if (!email.includes("@")) {
        setError("Enter the email linked to your account.");
        return;
      }
      setSubmitting(true);
      try {
        const res = await requestPasswordReset(email.trim());
        setInfoMessage(res.message);
        if (res.dev_reset_code) {
          setDevResetHint(res.dev_reset_code);
          setResetCode(res.dev_reset_code);
        }
        setResetStage("confirm");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not request password reset.");
      } finally {
        setSubmitting(false);
      }
    } else {
      if (resetCode.trim().length < 6 || password.length < 6) {
        setError("Enter the 6-digit reset code and a new password (min 6 chars).");
        return;
      }
      setSubmitting(true);
      try {
        const res = await confirmPasswordReset({
          email: email.trim(),
          code: resetCode.trim(),
          newPassword: password,
        });
        setMode("signin");
        setPassword("");
        setRepeatPassword("");
        setResetCode("");
        setDevResetHint(null);
        setInfoMessage(res.message);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Invalid or expired reset code.");
      } finally {
        setSubmitting(false);
      }
    }
  };

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden overflow-y-auto bg-[#030705] text-slate-100 flex items-center justify-center p-4 sm:p-6 md:p-10">
      {/* Photorealistic full-bleed emerald Monstera leaf backdrop matching reference design */}
      <img
        src="/images/botanical-leaves-bg.jpg"
        alt=""
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 h-full w-full object-cover object-center brightness-[0.84] contrast-[1.08] saturate-[1.08] select-none"
      />
      {/* Deep emerald vignette framing edges without obscuring the leaves */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0"
        style={{
          background:
            "radial-gradient(circle at 50% 45%, rgba(4, 24, 14, 0.14) 0%, rgba(2, 12, 7, 0.58) 72%, rgba(1, 7, 4, 0.84) 100%)",
        }}
      />

      {/* Main Split Glass Card floating above crisp emerald Monstera leaves */}
      <div className="relative z-10 w-full max-w-[940px] overflow-hidden rounded-2xl border border-emerald-200/20 bg-transparent shadow-[0_32px_90px_rgba(0,0,0,0.88),0_0_55px_rgba(16,185,129,0.16)] grid grid-cols-1 md:grid-cols-12">
        {/* LEFT PANE — Frosted Blurred Emerald Leaf Glass Hero ("Let's Get Started") */}
        <div className="relative md:col-span-6 p-7 sm:p-10 md:p-11 flex flex-col justify-between overflow-hidden border-b md:border-b-0 md:border-r border-emerald-200/15 backdrop-blur-md bg-[#05180D]/42">
          {/* Layered frosted emerald botanical gradient letting blurred leaves shine through */}
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                "linear-gradient(145deg, rgba(16, 128, 72, 0.24) 0%, rgba(6, 30, 17, 0.50) 54%, rgba(3, 12, 7, 0.72) 100%)",
            }}
          />
          <div
            className="pointer-events-none absolute -top-24 -left-24 h-72 w-72 rounded-full blur-3xl opacity-50"
            style={{
              background: "radial-gradient(circle, rgba(52,211,153,0.45), transparent 70%)",
            }}
          />

          {/* Top brand header */}
          <div className="relative z-10 flex items-center justify-between gap-3">
            <div className="inline-flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-full border border-emerald-300/30 bg-emerald-500/20 shadow-[0_0_16px_rgba(16,185,129,0.45)]">
                <span className="h-3 w-3 rounded-full bg-gradient-to-tr from-emerald-400 to-teal-200" />
              </span>
              <div className="leading-tight">
                <span className="block text-sm font-semibold tracking-wide text-white">
                  VaaniFlow AI
                </span>
                <span className="block text-[10px] uppercase tracking-[0.18em] text-emerald-300/75">
                  Voice · Vision · Insights
                </span>
              </div>
            </div>
            <span className="rounded-full border border-emerald-300/20 bg-emerald-950/50 px-2.5 py-0.5 text-[10px] font-medium text-emerald-200/90">
              Multilingual
            </span>
          </div>

          {/* Center-left Headline + Value Copy + Recommended Guest CTA */}
          <div className="relative z-10 my-8 md:my-10 space-y-4">
            <h1 className="text-3xl sm:text-[2.35rem] font-extrabold tracking-tight text-white leading-[1.12]">
              Let&apos;s Get Started
            </h1>
            <p className="text-xs sm:text-[13.5px] leading-relaxed text-emerald-50/75 max-w-[36ch]">
              Speak or type naturally across English, Hindi, and Marathi with live
              voice synthesis, visual understanding, AI image studio, and saved personal context.
            </p>

            {/* Recommended Guest Mode Card */}
            <div className="vf-hover mt-5 rounded-xl border border-emerald-300/20 bg-emerald-950/35 p-4 backdrop-blur-md">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5 text-emerald-300" />
                    <span className="text-xs font-semibold text-white">
                      Guest Mode
                    </span>
                    <span className="rounded-full bg-emerald-500/25 border border-emerald-400/30 px-2 py-0.5 text-[10px] font-medium text-emerald-200">
                      Recommended
                    </span>
                  </div>
                  <p className="mt-1 text-[11.5px] text-emerald-100/70">
                    Try VaaniFlow instantly with up to {authConfig.guest_max_turns} live
                    turns — no sign-up required.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onContinueAsGuest}
                className="vf-hover mt-3 w-full inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-300/30 bg-white/10 hover:bg-emerald-500/25 px-3.5 py-2 text-xs font-semibold text-white transition"
              >
                <UserCheck className="h-3.5 w-3.5 text-emerald-300" />
                Try VaaniFlow as Guest
              </button>
            </div>
          </div>

          {/* Bottom concise tier perks */}
          <div className="relative z-10 space-y-2 border-t border-emerald-200/10 pt-4 text-[11px] text-emerald-100/75">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
              <span>
                <strong className="text-white">Signed-in:</strong> Saved history, personal memory &amp; AI image generation
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Crown className="h-3.5 w-3.5 text-amber-300 shrink-0" />
              <span>
                <strong className="text-white">Premium later:</strong> Higher speed, priority voice &amp; studio limits
              </span>
            </div>
          </div>
        </div>

        {/* RIGHT PANE — Obsidian Form + Vertical "OR" Divider + Circular Rail */}
        <div className="relative md:col-span-6 backdrop-blur-md bg-[#040906]/86 p-7 sm:p-10 md:p-11 flex items-center">
          <div className="w-full flex items-center gap-5 sm:gap-7">
            {/* Main Auth Form */}
            <div className="flex-1 min-w-0">
              <div className="mb-6 flex items-baseline justify-between gap-2">
                <h2 className="text-2xl font-bold tracking-tight text-white">
                  {mode === "signup"
                    ? "Sign up"
                    : mode === "signin"
                      ? "Sign in"
                      : "Reset password"}
                </h2>
                {mode !== "forgot" && (
                  <button
                    type="button"
                    onClick={onOpenPlans}
                    className="vf-hover inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-950/50 hover:border-emerald-300/50 px-2.5 py-1 text-[11px] font-medium text-emerald-200 transition cursor-pointer"
                  >
                    <Crown className="h-3 w-3 text-amber-300" />
                    Plans
                  </button>
                )}
              </div>

              {error && (
                <div className="mb-4 rounded-lg border border-rose-400/35 bg-rose-950/45 px-3 py-2 text-xs text-rose-200">
                  {error}
                </div>
              )}
              {infoMessage && (
                <div className="mb-4 rounded-lg border border-emerald-400/35 bg-emerald-950/45 px-3 py-2 text-xs text-emerald-200">
                  {infoMessage}
                  {devResetHint && (
                    <div className="mt-1 font-mono text-[11px] text-emerald-300">
                      Local Dev Reset Code: <strong>{devResetHint}</strong>
                    </div>
                  )}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                {mode === "signup" && (
                  <div>
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Your name"
                      autoComplete="name"
                      required
                      className="w-full bg-transparent border-b border-emerald-200/20 focus:border-emerald-400 py-2 text-[13px] text-white placeholder:text-slate-400/65 outline-none transition"
                    />
                  </div>
                )}

                <div>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Your Email"
                    autoComplete="email"
                    required
                    className="w-full bg-transparent border-b border-emerald-200/20 focus:border-emerald-400 py-2 text-[13px] text-white placeholder:text-slate-400/65 outline-none transition"
                  />
                </div>

                {mode !== "forgot" && (
                  <div className="relative">
                    <input
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={mode === "signup" ? "Create Password" : "Password"}
                      autoComplete={mode === "signup" ? "new-password" : "current-password"}
                      required
                      className="w-full bg-transparent border-b border-emerald-200/20 focus:border-emerald-400 py-2 pr-8 text-[13px] text-white placeholder:text-slate-400/65 outline-none transition"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      className="absolute right-0 top-2 text-slate-400 hover:text-emerald-300 transition"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                )}

                {mode === "signup" && (
                  <div>
                    <input
                      type={showPassword ? "text" : "password"}
                      value={repeatPassword}
                      onChange={(e) => setRepeatPassword(e.target.value)}
                      placeholder="Repeat password"
                      autoComplete="new-password"
                      required
                      className="w-full bg-transparent border-b border-emerald-200/20 focus:border-emerald-400 py-2 text-[13px] text-white placeholder:text-slate-400/65 outline-none transition"
                    />
                  </div>
                )}

                {mode === "forgot" && resetStage === "confirm" && (
                  <>
                    <div>
                      <input
                        type="text"
                        value={resetCode}
                        onChange={(e) => setResetCode(e.target.value)}
                        placeholder="6-digit verification code"
                        required
                        className="w-full bg-transparent border-b border-emerald-200/20 focus:border-emerald-400 py-2 text-[13px] text-white placeholder:text-slate-400/65 outline-none transition font-mono tracking-widest"
                      />
                    </div>
                    <div>
                      <input
                        type={showPassword ? "text" : "password"}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="New password"
                        autoComplete="new-password"
                        required
                        className="w-full bg-transparent border-b border-emerald-200/20 focus:border-emerald-400 py-2 text-[13px] text-white placeholder:text-slate-400/65 outline-none transition"
                      />
                    </div>
                  </>
                )}

                {mode === "signin" && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => switchMode("forgot")}
                      className="text-[11px] font-medium text-emerald-400/90 hover:text-emerald-300 transition"
                    >
                      Forgot password?
                    </button>
                  </div>
                )}

                {/* Optional Human Check ("Verify you're human") */}
                {mode !== "forgot" && (
                  <div className="pt-1">
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none text-[11.5px] text-slate-300/85 hover:text-white transition">
                      <input
                        type="checkbox"
                        checked={humanCheckEnabled}
                        onChange={(e) => void handleToggleHumanCheck(e.target.checked)}
                        className="h-3.5 w-3.5 accent-emerald-500 rounded"
                      />
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                      <span>Verify you&apos;re human (optional check)</span>
                    </label>

                    {humanCheckEnabled && (
                      <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-emerald-400/25 bg-emerald-950/35 px-3 py-2">
                        <span className="text-[11.5px] text-emerald-200 font-medium whitespace-nowrap">
                          {loadingChallenge
                            ? "Loading..."
                            : challenge?.question ?? "Human check"}
                        </span>
                        <input
                          type="text"
                          value={challengeAnswer}
                          onChange={(e) => setChallengeAnswer(e.target.value)}
                          placeholder="Answer"
                          className="w-16 bg-transparent border-b border-emerald-300/35 focus:border-emerald-400 px-1 py-0.5 text-xs text-white text-center outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => void loadNewChallenge()}
                          aria-label="New human check question"
                          className="ml-auto text-emerald-300/75 hover:text-emerald-200 transition"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Primary Rich Emerald Action Button */}
                <button
                  type="submit"
                  disabled={submitting}
                  className="vf-hover mt-2 w-full rounded-sm bg-[#108A4E] hover:bg-[#14A15C] disabled:opacity-60 py-2.5 text-xs sm:text-[13px] font-semibold tracking-wide text-white shadow-[0_8px_24px_rgba(16,138,78,0.35)] transition cursor-pointer"
                >
                  {submitting
                    ? "Please wait..."
                    : mode === "signup"
                      ? "Sign up"
                      : mode === "signin"
                        ? "Sign in"
                        : resetStage === "request"
                          ? "Send reset code"
                          : "Update password"}
                </button>
              </form>

              {/* Mode switch links */}
              <div className="mt-5 text-center text-[11.5px] text-slate-300/80">
                {mode === "signup" ? (
                  <>
                    Already a Member?{" "}
                    <button
                      type="button"
                      onClick={() => switchMode("signin")}
                      className="font-semibold text-emerald-400 hover:text-emerald-300 transition ml-1"
                    >
                      Sign in here
                    </button>
                  </>
                ) : mode === "signin" ? (
                  <>
                    New to VaaniFlow?{" "}
                    <button
                      type="button"
                      onClick={() => switchMode("signup")}
                      className="font-semibold text-emerald-400 hover:text-emerald-300 transition ml-1"
                    >
                      Create account
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => switchMode("signin")}
                    className="inline-flex items-center gap-1 font-semibold text-emerald-400 hover:text-emerald-300 transition"
                  >
                    <KeyRound className="h-3 w-3" />
                    Back to Sign in
                  </button>
                )}
              </div>

              {/* Mobile quick actions */}
              <div className="mt-4 flex sm:hidden items-center justify-center gap-3 pt-3 border-t border-emerald-200/10">
                <button
                  type="button"
                  onClick={handleGoogleCircleClick}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white text-slate-900 px-3 py-1.5 text-[11px] font-semibold"
                >
                  <span className="font-bold">G</span> Google
                </button>
                <button
                  type="button"
                  onClick={onContinueAsGuest}
                  className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/35 bg-emerald-950/60 px-3 py-1.5 text-[11px] font-semibold text-emerald-200"
                >
                  Guest Mode
                </button>
              </div>
            </div>

            {/* Vertical "OR" Divider + Circular Action Rail (matching reference photo) */}
            <div className="hidden sm:flex items-center gap-5 shrink-0 self-stretch">
              <div className="flex flex-col items-center justify-center h-full py-4">
                <div className="w-px flex-1 bg-gradient-to-b from-transparent via-emerald-200/25 to-emerald-200/20" />
                <span className="my-3 text-[10px] font-medium tracking-widest text-slate-400/75 uppercase">
                  OR
                </span>
                <div className="w-px flex-1 bg-gradient-to-t from-transparent via-emerald-200/25 to-emerald-200/20" />
              </div>

              <div className="flex flex-col items-center justify-center gap-3.5">
                {/* Google Sign-In Circle */}
                <button
                  type="button"
                  onClick={handleGoogleCircleClick}
                  title="Continue with Google"
                  aria-label="Continue with Google"
                  className="vf-hover h-9 w-9 rounded-full bg-white text-[#0B120E] hover:scale-105 shadow-[0_4px_14px_rgba(0,0,0,0.45)] flex items-center justify-center transition cursor-pointer"
                >
                  <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
                    <path
                      fill="#0B120E"
                      d="M12.24 10.285V14.4h6.806c-.275 1.765-2.056 5.174-6.806 5.174-4.095 0-7.439-3.389-7.439-7.574s3.345-7.574 7.439-7.574c2.33 0 3.891.989 4.785 1.849l3.254-3.138C18.189 1.186 15.479 0 12.24 0c-6.635 0-12 5.365-12 12s5.365 12 12 12c6.926 0 11.52-4.869 11.52-11.726 0-.788-.085-1.39-.189-1.989H12.24z"
                    />
                  </svg>
                </button>

                {/* Guest Mode Circle */}
                <button
                  type="button"
                  onClick={onContinueAsGuest}
                  title="Continue as Guest (No Sign-in)"
                  aria-label="Continue as Guest"
                  className="vf-hover h-9 w-9 rounded-full bg-white text-[#0B120E] hover:scale-105 shadow-[0_4px_14px_rgba(0,0,0,0.45)] flex items-center justify-center transition cursor-pointer"
                >
                  <Wand2 className="h-4 w-4" />
                </button>

                {/* Plans & Pricing Circle */}
                <button
                  type="button"
                  onClick={onOpenPlans}
                  title="View Free, Pro & Ultra Plans & Pricing"
                  aria-label="Open Plans and Pricing"
                  className="vf-hover h-9 w-9 rounded-full bg-white text-[#0B120E] hover:scale-105 shadow-[0_4px_14px_rgba(0,0,0,0.45)] flex items-center justify-center transition cursor-pointer"
                >
                  <Crown className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
