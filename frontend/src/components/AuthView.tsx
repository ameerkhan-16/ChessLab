import React, { useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  Cpu,
  Crown,
  KeyRound,
  Mail,
  Phone,
  Server,
  ShieldCheck,
  Sparkles,
  WifiOff,
} from "lucide-react";
import { apiRequest } from "../lib/api";
import {
  getDefaultOfflineUser,
  getLocalPinHash,
  getServerUrl,
  isCapacitorNative,
  setServerUrl,
  verifyLocalPinAsync,
} from "../lib/offlineStorage";
import { getStoredGeminiApiKey } from "../lib/geminiClient";
import { useAppStore } from "../store/useAppStore";

type AuthMode = "local" | "login" | "register" | "verify" | "forgot";

export const AuthView: React.FC = () => {
  const {
    login,
    register,
    verifyAccount,
    enterOfflineMode,
    pendingVerification,
    clearPendingVerification,
    pushToast,
  } = useAppStore();
  const [serverInput, setServerInput] = useState(() => getServerUrl());
  const [showServerConfig, setShowServerConfig] = useState(false);

  const [mode, setMode] = useState<AuthMode>(() =>
    pendingVerification ? "verify" : isCapacitorNative() ? "local" : "local"
  );
  const [localUsername, setLocalUsername] = useState(() => getDefaultOfflineUser().username || "Player");
  const [localPin, setLocalPinInput] = useState("");
  const [localGeminiKey, setLocalGeminiKey] = useState(() => getStoredGeminiApiKey());
  const hasExistingLocalPin = Boolean(getLocalPinHash());
  const [contactType, setContactType] = useState<"email" | "phone">("email");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  // Verification & reset state
  const [verifyContact, setVerifyContact] = useState(pendingVerification?.contact || "");
  const [verifyCode, setVerifyCode] = useState("");
  const [devVerifyCode, setDevVerifyCode] = useState<string | null>(
    pendingVerification?.devCode || null
  );

  // Forgot password state
  const [resetStep, setResetStep] = useState<"request" | "confirm">("request");
  const [resetContact, setResetContact] = useState("");
  const [resetCode, setResetCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newConfirmPassword, setNewConfirmPassword] = useState("");
  const [devResetCode, setDevResetCode] = useState<string | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);
    setSubmitting(true);
    try {
      if (mode === "local") {
        if (hasExistingLocalPin && !(await verifyLocalPinAsync(localPin))) {
          setError("Incorrect local PIN/password for this device profile.");
          setSubmitting(false);
          return;
        }
        await enterOfflineMode({
          username: localUsername.trim() || "Player",
          pin: hasExistingLocalPin ? undefined : localPin,
          skipPinUpdate: hasExistingLocalPin,
          geminiApiKey: localGeminiKey,
        });
      } else if (mode === "login") {
        await login(username || email || phone, password);
      } else if (mode === "register") {
        if (password !== confirmPassword) {
          setError("Passwords do not match.");
          setSubmitting(false);
          return;
        }
        const res = await register({
          email: contactType === "email" ? email.trim() : undefined,
          phone: contactType === "phone" ? phone.trim() : undefined,
          username: username.trim(),
          password,
          confirm_password: confirmPassword,
        });
        if (res.verificationRequired) {
          setVerifyContact(res.contact);
          setDevVerifyCode(res.devVerificationCode || null);
          setVerifyCode("");
          setMode("verify");
        }
      } else if (mode === "verify") {
        await verifyAccount(verifyContact, verifyCode.trim());
      } else if (mode === "forgot") {
        if (resetStep === "request") {
          const res = await apiRequest<{
            sent: boolean;
            dev_reset_code?: string | null;
            message: string;
          }>("/api/auth/forgot-password", {
            method: "POST",
            body: JSON.stringify({ contact_or_username: resetContact.trim() }),
          });
          setDevResetCode(res.dev_reset_code || null);
          setInfoMsg(res.message);
          setResetStep("confirm");
        } else {
          if (newPassword !== newConfirmPassword) {
            setError("New passwords do not match.");
            setSubmitting(false);
            return;
          }
          await apiRequest("/api/auth/reset-password", {
            method: "POST",
            body: JSON.stringify({
              contact_or_username: resetContact.trim(),
              code: resetCode.trim(),
              new_password: newPassword,
              confirm_password: newConfirmPassword,
            }),
          });
          pushToast("Password updated! Please sign in.", "success");
          setMode("login");
          setUsername(resetContact.trim());
          setPassword("");
          setResetStep("request");
          setDevResetCode(null);
        }
      }
    } catch (err: any) {
      const rawMsg = String(err?.message || "");
      const status = err?.status;
      if (
        mode !== "local" &&
        (status === 500 ||
          status === 502 ||
          status === 503 ||
          status === 504 ||
          /failed to fetch|networkerror|request failed \(500\)/i.test(rawMsg))
      ) {
        setError("Can't reach the ChessLab server. Check the server URL or tap Continue Offline.");
      } else {
        setError(rawMsg || "Authentication failed");
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendVerification = async () => {
    setError(null);
    try {
      const res = await apiRequest<{ dev_verification_code?: string | null }>(
        "/api/auth/resend-verification",
        {
          method: "POST",
          body: JSON.stringify({ contact_or_username: verifyContact }),
        }
      );
      setDevVerifyCode(res.dev_verification_code || null);
      setInfoMsg("A fresh 6-digit verification code has been generated.");
    } catch (err: any) {
      setError(err?.message || "Could not resend code");
    }
  };

  return (
    <div className="min-h-[100dvh] cl-app-shell bg-slate-950 text-slate-100 flex items-center justify-center p-3 sm:p-4">
      <div className="w-full max-w-5xl grid md:grid-cols-2 gap-4 md:gap-8 items-center">
        {/* Left brand showcase — compact on phones so Local Profile + Guest fit without scrolling */}
        <div className="space-y-2 md:space-y-5 p-1 sm:p-4">
          <div className="inline-flex items-center gap-2 px-2.5 py-0.5 md:py-1 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 text-[11px] md:text-xs font-medium">
            <Crown className="w-3.5 h-3.5" />
            ChessLab • Offline-First Chess Workspace
          </div>
          <h1 className="text-lg sm:text-2xl md:text-[28px] font-semibold tracking-tight text-white leading-snug">
            Analyze, play &amp; train — 100% offline-ready.
          </h1>
          <p className="hidden md:block text-slate-400 text-sm leading-relaxed">
            Combine full-depth Stockfish Game Review, offline Coach explanations, multi-engine WASM
            analysis, interactive Opening Learner, Bots, and Personal AI Coaching in one workspace.
          </p>
          <div className="hidden md:grid grid-cols-2 gap-2.5 pt-1">
            <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
              <Cpu className="w-4 h-4 text-emerald-400 mb-1.5" />
              <div className="font-semibold text-xs text-white">Multi-Engine WASM</div>
              <div className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                Stockfish 19 &amp; Fairy-Stockfish NNUE with unlocked search depth up to 60.
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
              <Sparkles className="w-4 h-4 text-amber-400 mb-1.5" />
              <div className="font-semibold text-xs text-white">Offline Coach + AI Learner</div>
              <div className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">
                Instant move coaching checked against the real board plus optional Gemini AI.
              </div>
            </div>
          </div>
          <div className="hidden sm:flex items-center gap-2 text-xs text-slate-500">
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
            <span>Up to 10,000-game bulk import • 100% local &amp; offline-first</span>
          </div>
        </div>

        {/* Right auth card */}
        <div className="bg-slate-900 border border-slate-800 rounded-lg p-4 sm:p-6">
          {(mode === "local" || mode === "login" || mode === "register") && (
            <div className="cl-tab-group mb-5">
              <button
                type="button"
                onClick={() => {
                  setMode("local");
                  setError(null);
                  setInfoMsg(null);
                }}
                className={`flex-1 h-8 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  mode === "local"
                    ? "bg-emerald-600 text-white"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Local Profile
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("login");
                  setUsername("");
                  setEmail("");
                  setPhone("");
                  setPassword("");
                  setConfirmPassword("");
                  setError(null);
                  setInfoMsg(null);
                }}
                className={`flex-1 h-8 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  mode === "login"
                    ? "bg-emerald-600 text-white"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("register");
                  setUsername("");
                  setEmail("");
                  setPhone("");
                  setPassword("");
                  setConfirmPassword("");
                  setError(null);
                  setInfoMsg(null);
                }}
                className={`flex-1 h-8 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  mode === "register"
                    ? "bg-emerald-600 text-white"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                Server Account
              </button>
            </div>
          )}

          {mode === "verify" && (
            <div className="mb-5 space-y-2">
              <div className="flex items-center gap-2 text-emerald-400 font-semibold text-base">
                <CheckCircle2 className="w-5 h-5" />
                Verify Your Account
              </div>
              <p className="text-xs text-slate-400">
                Enter the 6-digit verification code for{" "}
                <strong className="text-slate-200">{verifyContact}</strong>.
              </p>
              {devVerifyCode && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs">
                  <strong>Local Dev Notice:</strong> SMTP/SMS is not configured — your verification
                  code is <span className="font-mono font-bold text-sm">{devVerifyCode}</span>{" "}
                  (also logged to backend console).
                </div>
              )}
            </div>
          )}

          {mode === "forgot" && (
            <div className="mb-5 space-y-2">
              <button
                type="button"
                onClick={() => {
                  setMode("login");
                  setResetStep("request");
                  setError(null);
                  setInfoMsg(null);
                }}
                className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Sign In
              </button>
              <div className="flex items-center gap-2 text-sky-400 font-semibold text-base">
                <KeyRound className="w-5 h-5" />
                Reset Password
              </div>
              {devResetCode && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs">
                  <strong>Local Dev Notice:</strong> Reset code is{" "}
                  <span className="font-mono font-bold text-sm">{devResetCode}</span> (expires in
                  15 min).
                </div>
              )}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === "local" && (
              <>
                <div className="p-3 rounded-lg bg-emerald-500/8 border border-emerald-500/25 text-[11px] text-emerald-200 flex items-start gap-2 leading-relaxed">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>
                    All games, puzzles, stats, and settings are stored locally on your device — no
                    cloud account or internet required.
                  </span>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Profile Username
                  </label>
                  <input
                    type="text"
                    value={localUsername}
                    onChange={(e) => setLocalUsername(e.target.value)}
                    placeholder="e.g. Player"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    {hasExistingLocalPin ? "Local PIN / Password" : "Optional PIN / Password (local only)"}
                  </label>
                  <input
                    type="password"
                    value={localPin}
                    onChange={(e) => setLocalPinInput(e.target.value)}
                    placeholder={hasExistingLocalPin ? "Enter your saved local PIN" : "Leave blank for no PIN"}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-medium text-slate-300">
                      Gemini API Key <span className="text-slate-500">(optional)</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setLocalGeminiKey("");
                        enterOfflineMode({
                          username: localUsername.trim() || "Player",
                          pin: hasExistingLocalPin ? undefined : localPin,
                          skipPinUpdate: hasExistingLocalPin,
                        });
                      }}
                      className="text-[11px] text-emerald-400 hover:underline cursor-pointer"
                    >
                      Skip for now
                    </button>
                  </div>
                  <input
                    type="password"
                    value={localGeminiKey}
                    onChange={(e) => setLocalGeminiKey(e.target.value)}
                    placeholder="AIza... (stored only on this device)"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono focus:outline-none focus:border-emerald-500"
                  />
                  <div className="text-[10px] text-slate-500 mt-1">
                    Enables AI Q&amp;A coaching. You can add, update, test, or clear it anytime in Settings → API Key.
                  </div>
                </div>
              </>
            )}

            {mode === "register" && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Sign up using
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setContactType("email")}
                      className={`py-2 px-3 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
                        contactType === "email"
                          ? "bg-emerald-600/20 border-emerald-500 text-emerald-300"
                          : "bg-slate-950 border-slate-800 text-slate-400"
                      }`}
                    >
                      <Mail className="w-3.5 h-3.5" />
                      Email Address
                    </button>
                    <button
                      type="button"
                      onClick={() => setContactType("phone")}
                      className={`py-2 px-3 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
                        contactType === "phone"
                          ? "bg-emerald-600/20 border-emerald-500 text-emerald-300"
                          : "bg-slate-950 border-slate-800 text-slate-400"
                      }`}
                    >
                      <Phone className="w-3.5 h-3.5" />
                      Phone Number
                    </button>
                  </div>
                </div>

                {contactType === "email" ? (
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Email Address
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Phone Number
                    </label>
                    <input
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+91 9876543210"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                )}
              </>
            )}

            {(mode === "login" || mode === "register") && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    {mode === "login" ? "Username, Email, or Phone" : "Username"}
                  </label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={
                      mode === "login" ? "username, email, or +phone" : "choose a username"
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-medium text-slate-300">Password</label>
                    {mode === "login" && (
                      <button
                        type="button"
                        onClick={() => {
                          setMode("forgot");
                          setResetStep("request");
                          setError(null);
                          setInfoMsg(null);
                        }}
                        className="text-[11px] text-emerald-400 hover:underline cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm focus:outline-none focus:border-emerald-500"
                  />
                </div>

                {mode === "register" && (
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
                      Confirm Password
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter your password"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm focus:outline-none focus:border-emerald-500"
                    />
                    {confirmPassword && confirmPassword !== password && (
                      <div className="text-[11px] text-rose-400 mt-1">Passwords do not match.</div>
                    )}
                  </div>
                )}
              </>
            )}

            {mode === "verify" && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    6-Digit Verification Code
                  </label>
                  <input
                    type="text"
                    required
                    value={verifyCode}
                    onChange={(e) => setVerifyCode(e.target.value)}
                    placeholder="Enter 6-digit code"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono tracking-widest focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div className="flex items-center justify-between text-xs">
                  <button
                    type="button"
                    onClick={handleResendVerification}
                    className="text-emerald-400 hover:underline cursor-pointer"
                  >
                    Resend code
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      clearPendingVerification();
                      setMode("login");
                    }}
                    className="text-slate-400 hover:text-white cursor-pointer"
                  >
                    Back to Sign In
                  </button>
                </div>
              </>
            )}

            {mode === "forgot" && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Email, Phone, or Username
                  </label>
                  <input
                    type="text"
                    required
                    disabled={resetStep === "confirm"}
                    value={resetContact}
                    onChange={(e) => setResetContact(e.target.value)}
                    placeholder="you@example.com, +phone, or username"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm focus:outline-none focus:border-emerald-500 disabled:opacity-60"
                  />
                </div>
                {resetStep === "confirm" && (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Reset Code
                      </label>
                      <input
                        type="text"
                        required
                        value={resetCode}
                        onChange={(e) => setResetCode(e.target.value)}
                        placeholder="6-digit code"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm font-mono tracking-widest focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        New Password
                      </label>
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-300 mb-1.5">
                        Confirm New Password
                      </label>
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={newConfirmPassword}
                        onChange={(e) => setNewConfirmPassword(e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                  </>
                )}
              </>
            )}

            {infoMsg && (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs">
                {infoMsg}
              </div>
            )}

            {error && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 font-semibold text-sm text-white transition cursor-pointer"
            >
              {submitting
                ? "Please wait..."
                : mode === "local"
                ? "Enter ChessLab (Local)"
                : mode === "login"
                ? "Sign In to ChessLab"
                : mode === "register"
                ? "Create Account & Verify"
                : mode === "verify"
                ? "Verify & Enter ChessLab"
                : resetStep === "request"
                ? "Send Reset Code"
                : "Reset Password"}
            </button>
            {mode === "local" && (
              <button
                type="button"
                onClick={() =>
                  enterOfflineMode({
                    username: localUsername.trim() || "Guest",
                    skipPinUpdate: true,
                  })
                }
                className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 transition cursor-pointer"
              >
                Skip / Continue as Guest
              </button>
            )}
          </form>

          <div className="mt-4 pt-4 border-t border-slate-800 space-y-2.5">
            <button
              type="button"
              onClick={() => enterOfflineMode()}
              className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <WifiOff className="w-3.5 h-3.5" />
              Continue Offline (Standalone Local Mode)
            </button>
            <button
              type="button"
              onClick={() => setShowServerConfig((v) => !v)}
              className="w-full text-[11px] text-slate-400 hover:text-slate-200 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Server className="w-3 h-3" />
              {showServerConfig ? "Hide Backend Server URL" : "Connect to Custom / LAN Server URL"}
            </button>
            {showServerConfig && (
              <div className="flex gap-1.5">
                <input
                  type="url"
                  value={serverInput}
                  onChange={(e) => setServerInput(e.target.value)}
                  placeholder="http://192.168.1.50:8000"
                  className="flex-1 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs focus:outline-none focus:border-sky-500"
                />
                <button
                  type="button"
                  onClick={() => {
                    setServerUrl(serverInput);
                    pushToast(
                      serverInput.trim() ? `Server set to ${serverInput.trim()}` : "Cleared custom server URL",
                      "info"
                    );
                  }}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium cursor-pointer"
                >
                  Save
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
