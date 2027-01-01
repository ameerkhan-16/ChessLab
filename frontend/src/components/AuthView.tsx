import React, { useState } from "react";
import {
  Cpu,
  Crown,
  ShieldCheck,
  Sparkles,
  WifiOff,
} from "lucide-react";
import {
  getDefaultOfflineUser,
  getLocalPinHash,
  verifyLocalPinAsync,
} from "../lib/offlineStorage";
import { getStoredGeminiApiKey } from "../lib/geminiClient";
import { useAppStore } from "../store/useAppStore";

export const AuthView: React.FC = () => {
  const { enterOfflineMode } = useAppStore();

  const [localUsername, setLocalUsername] = useState(() => getDefaultOfflineUser().username || "Player");
  const [localPin, setLocalPinInput] = useState("");
  const [localGeminiKey, setLocalGeminiKey] = useState(() => getStoredGeminiApiKey());
  const hasExistingLocalPin = Boolean(getLocalPinHash());

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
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
    } catch (err: any) {
      setError(String(err?.message || "Could not open local profile"));
    } finally {
      setSubmitting(false);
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
          <div className="mb-4">
            <h2 className="text-base font-semibold text-white">Local Profile</h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              100% on-device — zero server accounts or cloud tracking.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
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
              {submitting ? "Please wait..." : "Enter ChessLab (Local)"}
            </button>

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
          </form>

          <div className="mt-4 pt-4 border-t border-slate-800">
            <button
              type="button"
              onClick={() => enterOfflineMode()}
              className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <WifiOff className="w-3.5 h-3.5" />
              Continue Offline (Standalone Local Mode)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
